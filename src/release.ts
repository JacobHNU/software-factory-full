import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { loadArtifact, verificationAllowsRelease, type BuildArtifact } from "./artifacts.ts";
import { runnerDir } from "./config.ts";
import { git } from "./exec.ts";
import { loadTicket } from "./store.ts";
import { ensureDir } from "./util.ts";

export type EnvironmentName = "staging" | "production";
export type ReleaseStatus = "ready" | "pending-approval" | "approved" | "deployed" | "failed" | "rolled-back" | "superseded";

export interface HealthProbe {
  ok: boolean;
  statusCode: number | null;
  latencyMs: number;
  url: string;
  detail: string;
  checkedAt: string;
}

export interface ReleaseRecord {
  id: string;
  ticketId: string;
  artifactId: string;
  environment: EnvironmentName;
  status: ReleaseStatus;
  sha: string;
  branch: string | null;
  worktree: string | null;
  port: number | null;
  createdAt: string;
  approvedAt: string | null;
  approvedBy: string | null;
  deployedAt: string | null;
  health: HealthProbe | null;
  note: string;
}

export interface EnvironmentRecord {
  name: EnvironmentName;
  activeReleaseId: string | null;
  deployedStack: string[];
  port: number | null;
  sha: string | null;
  ticketId: string | null;
  healthy: boolean;
  updatedAt: string;
}

export interface AuditEvent {
  at: string;
  action: string;
  environment: EnvironmentName | null;
  releaseId: string | null;
  actor: string;
  detail: string;
}

interface ReleaseState {
  releases: ReleaseRecord[];
  environments: Record<EnvironmentName, EnvironmentRecord>;
}

interface ProbePayload {
  statusCode: number;
  delayMs: number;
  environment: EnvironmentName;
  sha: string;
  ticketId: string;
  releaseId: string;
  branch: string | null;
}

interface LiveServer {
  server: http.Server;
  port: number;
  payload: ProbePayload;
}

const listeners = new Map<string, LiveServer>();
const pendingFaults = new Map<string, { statusCode: number; delayMs: number }>();

const AUTO_ACTOR = /^(auto|system|llm|bot|model)$/i;

export function isEnvironmentName(value: string): value is EnvironmentName {
  return value === "staging" || value === "production";
}

function listenerKey(repo: string, env: EnvironmentName): string {
  return `${path.resolve(repo)}::${env}`;
}

function nid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function emptyEnv(name: EnvironmentName): EnvironmentRecord {
  return {
    name,
    activeReleaseId: null,
    deployedStack: [],
    port: null,
    sha: null,
    ticketId: null,
    healthy: false,
    updatedAt: new Date().toISOString(),
  };
}

function releaseDir(repo: string): string {
  return path.join(runnerDir(repo), "releases");
}

function statePath(repo: string): string {
  return path.join(releaseDir(repo), "state.json");
}

function auditPath(repo: string): string {
  return path.join(releaseDir(repo), "audit.jsonl");
}

function loadState(repo: string): ReleaseState {
  const file = statePath(repo);
  if (!fs.existsSync(file)) {
    return { releases: [], environments: { staging: emptyEnv("staging"), production: emptyEnv("production") } };
  }
  const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as ReleaseState;
  parsed.environments ??= { staging: emptyEnv("staging"), production: emptyEnv("production") };
  parsed.environments.staging ??= emptyEnv("staging");
  parsed.environments.production ??= emptyEnv("production");
  parsed.releases ??= [];
  return parsed;
}

function saveState(repo: string, state: ReleaseState): void {
  ensureDir(releaseDir(repo));
  fs.writeFileSync(statePath(repo), JSON.stringify(state, null, 2) + "\n");
}

function audit(repo: string, event: AuditEvent): void {
  ensureDir(releaseDir(repo));
  fs.appendFileSync(auditPath(repo), JSON.stringify(event) + "\n");
}

export function listAudit(repo: string, limit = 40): AuditEvent[] {
  const file = auditPath(repo);
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .slice(-limit)
    .map((line) => JSON.parse(line) as AuditEvent)
    .reverse();
}

export function assertHumanApprover(name: string): string {
  const actor = name.trim();
  if (!actor || actor.length > 80 || AUTO_ACTOR.test(actor)) {
    throw new Error("生产发布必须填写具体的人工批准人，不能由模型或系统静默批准。");
  }
  return actor;
}

function assertCommit(cwd: string, sha: string): void {
  const result = git(cwd, ["cat-file", "-t", sha]);
  if (result.stdout.trim() !== "commit") throw new Error(`构建快照 ${sha.slice(0, 12)} 不在仓库里`);
}

function payloadFrom(release: ReleaseRecord, statusCode = 200, delayMs = 0): ProbePayload {
  return {
    statusCode,
    delayMs,
    environment: release.environment,
    sha: release.sha,
    ticketId: release.ticketId,
    releaseId: release.id,
    branch: release.branch,
  };
}

function applyFault(repo: string, env: EnvironmentName, payload: ProbePayload): ProbePayload {
  const fault = pendingFaults.get(listenerKey(repo, env));
  if (!fault) return payload;
  return { ...payload, statusCode: fault.statusCode, delayMs: fault.delayMs };
}

function startListener(repo: string, env: EnvironmentName, payload: ProbePayload): Promise<number> {
  const id = listenerKey(repo, env);
  const next = applyFault(repo, env, payload);
  const existing = listeners.get(id);
  if (existing) {
    existing.payload.statusCode = next.statusCode;
    existing.payload.delayMs = next.delayMs;
    existing.payload.sha = next.sha;
    existing.payload.ticketId = next.ticketId;
    existing.payload.releaseId = next.releaseId;
    existing.payload.branch = next.branch;
    existing.payload.environment = next.environment;
    return Promise.resolve(existing.port);
  }
  const server = http.createServer((req, res) => {
    const url = req.url ?? "/";
    if (!url.startsWith("/health") && url !== "/") {
      res.writeHead(404);
      res.end();
      return;
    }
    const live = listeners.get(id)?.payload ?? next;
    setTimeout(() => {
      if (res.writableEnded) return;
      const body = JSON.stringify({
        ok: live.statusCode === 200,
        environment: live.environment,
        sha: live.sha,
        ticketId: live.ticketId,
        releaseId: live.releaseId,
        branch: live.branch,
      });
      res.writeHead(live.statusCode, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(body);
    }, live.delayMs);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      listeners.set(id, { server, port, payload: next });
      resolve(port);
    });
  });
}

export function probeHttp(url: string, timeoutMs = 1500): Promise<HealthProbe> {
  return new Promise((resolve) => {
    const started = Date.now();
    let settled = false;
    const finish = (probe: HealthProbe): void => {
      if (settled) return;
      settled = true;
      resolve(probe);
    };
    const req = http.get(url, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const statusCode = res.statusCode ?? null;
        finish({
          ok: statusCode === 200,
          statusCode,
          latencyMs: Date.now() - started,
          url,
          detail: Buffer.concat(chunks).toString("utf8").slice(0, 400),
          checkedAt: new Date().toISOString(),
        });
      });
    });
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      finish({ ok: false, statusCode: null, latencyMs: Date.now() - started, url, detail: "探活超时", checkedAt: new Date().toISOString() });
    });
    req.on("error", (error) => {
      finish({ ok: false, statusCode: null, latencyMs: Date.now() - started, url, detail: error.message, checkedAt: new Date().toISOString() });
    });
  });
}

export function setProbeFault(repo: string, env: EnvironmentName, fault: { statusCode: number; delayMs: number } | null): void {
  const id = listenerKey(repo, env);
  if (fault) pendingFaults.set(id, fault);
  else pendingFaults.delete(id);
  const live = listeners.get(id);
  if (!live) return;
  live.payload.statusCode = fault?.statusCode ?? 200;
  live.payload.delayMs = fault?.delayMs ?? 0;
}

export function stopHealthServers(repo?: string): Promise<void> {
  const prefix = repo ? `${path.resolve(repo)}::` : "";
  const closing: Promise<void>[] = [];
  for (const [id, live] of listeners) {
    if (prefix && !id.startsWith(prefix)) continue;
    listeners.delete(id);
    if (prefix) pendingFaults.delete(id);
    closing.push(new Promise((resolve) => live.server.close(() => resolve())));
  }
  return Promise.all(closing).then(() => undefined);
}

function findRelease(state: ReleaseState, id: string): ReleaseRecord {
  const release = state.releases.find((item) => item.id === id);
  if (!release) throw new Error(`没有发布单 ${id}`);
  return release;
}

export function createRelease(repo: string, ticketId: string, environment: EnvironmentName): ReleaseRecord {
  const ticket = loadTicket(repo, ticketId);
  if (ticket.state !== "pr") throw new Error("只有评审中的工单才能创建发布单。");
  const artifact = loadArtifact(repo, ticketId);
  if (!artifact) throw new Error("还没有 CI 产物。工单通过验证进入评审后才会生成。");
  const gate = verificationAllowsRelease(ticket);
  if (!gate.ok) throw new Error(`退出码不允许发布：${gate.reason}`);
  if (!artifact.security.clean) throw new Error(`产物安全扫描未通过：${artifact.security.reason}`);
  assertCommit(artifact.worktree ?? repo, artifact.head);
  const release: ReleaseRecord = {
    id: nid("rel"),
    ticketId,
    artifactId: artifact.id,
    environment,
    status: environment === "production" ? "pending-approval" : "ready",
    sha: artifact.head,
    branch: artifact.branch,
    worktree: artifact.worktree,
    port: artifact.port,
    createdAt: new Date().toISOString(),
    approvedAt: null,
    approvedBy: null,
    deployedAt: null,
    health: null,
    note: environment === "production" ? "生产发布等待人工批准，尚未部署。" : "预发发布单已创建，可以部署。",
  };
  const state = loadState(repo);
  state.releases.push(release);
  saveState(repo, state);
  audit(repo, {
    at: release.createdAt,
    action: "create",
    environment,
    releaseId: release.id,
    actor: "human",
    detail: `${environment} 发布单来自工单 ${ticketId} @ ${artifact.head.slice(0, 8)}。不会合并到主分支。`,
  });
  return release;
}

export function approveRelease(repo: string, releaseId: string, approver: string): ReleaseRecord {
  const actor = assertHumanApprover(approver);
  const state = loadState(repo);
  const release = findRelease(state, releaseId);
  if (release.environment !== "production") throw new Error("预发不需要单独的生产批准。");
  if (release.status !== "pending-approval" && release.status !== "approved") {
    throw new Error(`当前状态 ${release.status} 不能批准。`);
  }
  release.status = "approved";
  release.approvedBy = actor;
  release.approvedAt = new Date().toISOString();
  release.note = `${actor} 已批准生产发布，尚未部署。`;
  saveState(repo, state);
  audit(repo, {
    at: release.approvedAt,
    action: "approve",
    environment: "production",
    releaseId: release.id,
    actor,
    detail: "人工批准生产发布。批准本身不会部署，也不会合并。",
  });
  return release;
}

async function pointAndProbe(repo: string, release: ReleaseRecord): Promise<{ port: number; probe: HealthProbe }> {
  setProbeFault(repo, release.environment, null);
  const port = await startListener(repo, release.environment, payloadFrom(release));
  const probe = await probeHttp(`http://127.0.0.1:${port}/health`, 1200);
  return { port, probe };
}

function activate(state: ReleaseState, env: EnvironmentRecord, release: ReleaseRecord, port: number, probe: HealthProbe): void {
  const previousId = env.deployedStack.at(-1);
  if (previousId && previousId !== release.id) {
    const previous = state.releases.find((item) => item.id === previousId);
    if (previous && previous.status === "deployed") previous.status = "superseded";
  }
  if (!env.deployedStack.includes(release.id)) env.deployedStack.push(release.id);
  env.activeReleaseId = release.id;
  env.port = port;
  env.sha = release.sha;
  env.ticketId = release.ticketId;
  env.healthy = probe.ok;
  env.updatedAt = probe.checkedAt;
  release.status = "deployed";
  release.deployedAt = probe.checkedAt;
  release.health = probe;
  release.note = `已部署到 ${release.environment}，探活 ${probe.ok ? "通过" : "失败"}，延迟 ${probe.latencyMs}ms。`;
}

export async function deployRelease(repo: string, releaseId: string): Promise<ReleaseRecord> {
  const state = loadState(repo);
  const release = findRelease(state, releaseId);
  if (release.environment === "production" && release.status !== "approved" && release.approvedBy === null) {
    throw new Error("生产发布必须先经过人工批准，不能直接部署。");
  }
  if (release.environment === "production" && !release.approvedBy) {
    throw new Error("生产发布必须先经过人工批准，不能直接部署。");
  }
  if (release.status === "pending-approval") throw new Error("生产发布还在等待人工批准。");
  if (release.status === "deployed" || release.status === "superseded" || release.status === "rolled-back") {
    throw new Error("这个发布单已经结束。请新建发布单再部署。");
  }
  const ticket = loadTicket(repo, release.ticketId);
  const gate = verificationAllowsRelease(ticket);
  if (!gate.ok) throw new Error(`退出码不允许部署：${gate.reason}`);
  const artifact: BuildArtifact | null = loadArtifact(repo, release.ticketId);
  if (!artifact?.security.clean) throw new Error("产物安全扫描未通过，拒绝部署。");
  assertCommit(release.worktree ?? repo, release.sha);
  const env = state.environments[release.environment];
  const previousPayload = listeners.get(listenerKey(repo, release.environment))?.payload;
  const pointed = await pointAndProbe(repo, release);
  if (!pointed.probe.ok) {
    if (previousPayload) await startListener(repo, release.environment, previousPayload);
    release.status = "failed";
    release.health = pointed.probe;
    release.note = `部署探活失败：${pointed.probe.detail}`;
    saveState(repo, state);
    audit(repo, {
      at: pointed.probe.checkedAt,
      action: "deploy-failed",
      environment: release.environment,
      releaseId: release.id,
      actor: "human",
      detail: release.note,
    });
    throw new Error(release.note);
  }
  activate(state, env, release, pointed.port, pointed.probe);
  saveState(repo, state);
  audit(repo, {
    at: pointed.probe.checkedAt,
    action: "deploy",
    environment: release.environment,
    releaseId: release.id,
    actor: release.approvedBy ?? "human",
    detail: `${release.environment} 活跃版本改为 ${release.sha.slice(0, 8)}（工单 ${release.ticketId}）。这不是合并。`,
  });
  return release;
}

export async function rollbackEnvironment(repo: string, environment: EnvironmentName): Promise<ReleaseRecord> {
  const state = loadState(repo);
  const env = state.environments[environment];
  if (env.deployedStack.length < 2) throw new Error("没有上一个健康版本可以回滚。");
  const currentId = env.deployedStack.at(-1)!;
  const targetId = env.deployedStack.at(-2)!;
  const current = findRelease(state, currentId);
  const target = findRelease(state, targetId);
  const previousPayload = listeners.get(listenerKey(repo, environment))?.payload;
  setProbeFault(repo, environment, null);
  const port = await startListener(repo, environment, payloadFrom(target));
  const probe = await probeHttp(`http://127.0.0.1:${port}/health`, 1200);
  if (!probe.ok) {
    if (previousPayload) await startListener(repo, environment, previousPayload);
    audit(repo, {
      at: probe.checkedAt,
      action: "rollback-failed",
      environment,
      releaseId: target.id,
      actor: "human",
      detail: `回滚探活失败：${probe.detail}`,
    });
    throw new Error(`回滚探活失败：${probe.detail}`);
  }
  env.deployedStack.pop();
  current.status = "rolled-back";
  current.note = `已从 ${environment} 回滚。`;
  env.activeReleaseId = target.id;
  env.port = port;
  env.sha = target.sha;
  env.ticketId = target.ticketId;
  env.healthy = true;
  env.updatedAt = probe.checkedAt;
  target.status = "deployed";
  target.health = probe;
  target.note = `回滚后重新成为 ${environment} 的活跃版本。`;
  saveState(repo, state);
  audit(repo, {
    at: probe.checkedAt,
    action: "rollback",
    environment,
    releaseId: target.id,
    actor: "human",
    detail: `${environment} 从 ${current.sha.slice(0, 8)} 回滚到 ${target.sha.slice(0, 8)}（发布单 ${target.id}）。`,
  });
  return target;
}

export function noteEnvironmentProbe(repo: string, environment: EnvironmentName, probe: HealthProbe): void {
  const state = loadState(repo);
  const env = state.environments[environment];
  env.healthy = probe.ok;
  env.updatedAt = probe.checkedAt;
  const active = state.releases.find((item) => item.id === env.activeReleaseId);
  if (active) active.health = probe;
  saveState(repo, state);
}

export interface EnvironmentView extends EnvironmentRecord {
  rollbackReleaseId: string | null;
  url: string | null;
}

export interface ReleaseView {
  environments: EnvironmentView[];
  releases: ReleaseRecord[];
  audit: AuditEvent[];
}

export function releaseView(repo: string): ReleaseView {
  const state = loadState(repo);
  const environments = (["staging", "production"] as const).map((name) => {
    const env = state.environments[name];
    const live = listeners.get(listenerKey(repo, name));
    const port = env.activeReleaseId ? (live?.port ?? env.port) : null;
    return {
      ...env,
      port,
      rollbackReleaseId: env.deployedStack.length >= 2 ? env.deployedStack.at(-2) ?? null : null,
      url: port ? `http://127.0.0.1:${port}/health` : null,
    };
  });
  return {
    environments,
    releases: [...state.releases].reverse(),
    audit: listAudit(repo),
  };
}

export async function resumeEnvironmentServers(repo: string): Promise<void> {
  const state = loadState(repo);
  let changed = false;
  for (const name of ["staging", "production"] as const) {
    const env = state.environments[name];
    if (!env.activeReleaseId) continue;
    const release = state.releases.find((item) => item.id === env.activeReleaseId);
    if (!release) continue;
    const port = await startListener(repo, name, payloadFrom(release));
    if (env.port !== port) {
      env.port = port;
      env.updatedAt = new Date().toISOString();
      changed = true;
    }
  }
  if (changed) saveState(repo, state);
}

export function activeSha(repo: string, environment: EnvironmentName): string | null {
  return loadState(repo).environments[environment].sha;
}
