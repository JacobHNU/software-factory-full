import fs from "node:fs";
import path from "node:path";
import { ALWAYS_PROTECTED, protectionHit } from "./charter.ts";
import { loadRunner, runnerDir } from "./config.ts";
import { git } from "./exec.ts";
import type { Ticket } from "./types.ts";
import { ensureDir, readJson, writeJson } from "./util.ts";

export interface DiffFile {
  path: string;
  additions: number;
  deletions: number;
}

export interface DependencyChange {
  name: string;
  from: string | null;
  to: string | null;
}

export interface BuildArtifact {
  id: string;
  ticketId: string;
  branch: string | null;
  head: string;
  worktree: string | null;
  port: number | null;
  createdAt: string;
  diffStat: string;
  files: DiffFile[];
  packageJsonChanged: boolean;
  lockfilesChanged: string[];
  dependencies: DependencyChange[];
  security: {
    protectedPathHits: { path: string; pattern: string }[];
    checks: { kind: string; name: string; command: string; exitCode: number; ok: boolean; required: boolean }[];
    requiredFailed: number;
    clean: boolean;
    reason: string;
  };
}

const LOCKFILES = new Set(["bun.lock", "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml"]);

function assertId(id: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(id)) throw new Error("编号不合法");
  return id;
}

export function artifactPath(repo: string, ticketId: string): string {
  return path.join(runnerDir(repo), "artifacts", `${assertId(ticketId)}.json`);
}

export function verificationAllowsRelease(ticket: Ticket): { ok: boolean; reason: string } {
  const gates = ticket.verified.filter((item) => item.kind === "gate" && item.required);
  if (!gates.length) return { ok: false, reason: "没有必选门禁记录" };
  const redGate = gates.find((item) => item.exitCode !== 0);
  if (redGate) return { ok: false, reason: `门禁 ${redGate.name} 退出码 ${redGate.exitCode}` };
  for (const check of ticket.plan?.acceptance ?? []) {
    const found = ticket.verified.find((item) => item.kind === "acceptance" && item.name === check.id);
    if (!found) return { ok: false, reason: `缺少验收 ${check.id}` };
    const expected = check.expectExit ?? 0;
    if (found.exitCode !== expected || !found.ok) return { ok: false, reason: `验收 ${check.id} 退出码 ${found.exitCode}` };
  }
  const holdout = ticket.verified.find((item) => item.kind === "holdout");
  if (holdout && holdout.exitCode !== 0) return { ok: false, reason: `保留测试退出码 ${holdout.exitCode}` };
  return { ok: true, reason: "必选门禁、验收和保留测试的退出码允许发布" };
}

function diffRange(cwd: string): string {
  const main = git(cwd, ["rev-parse", "--verify", "--quiet", "main"]);
  if (main.exitCode === 0) return "main...HEAD";
  return "HEAD~1..HEAD";
}

function showFile(cwd: string, rev: string, file: string): string | null {
  const result = git(cwd, ["show", `${rev}:${file}`]);
  if (result.exitCode !== 0) return null;
  return result.stdout;
}

function readDeps(manifest: string | null): Record<string, string> {
  if (!manifest) return {};
  try {
    const parsed = JSON.parse(manifest) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    return { ...(parsed.dependencies ?? {}), ...(parsed.devDependencies ?? {}) };
  } catch {
    return {};
  }
}

function dependencyChanges(cwd: string, range: string, files: DiffFile[]): { packageJsonChanged: boolean; lockfilesChanged: string[]; dependencies: DependencyChange[] } {
  const names = new Set(files.map((file) => file.path));
  const packageJsonChanged = names.has("package.json");
  const lockfilesChanged = [...names].filter((name) => LOCKFILES.has(name));
  if (!packageJsonChanged) return { packageJsonChanged, lockfilesChanged, dependencies: [] };
  const base = range.startsWith("main") ? "main" : "HEAD~1";
  const before = readDeps(showFile(cwd, base, "package.json"));
  const after = readDeps(showFile(cwd, "HEAD", "package.json"));
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const dependencies: DependencyChange[] = [];
  for (const name of [...keys].sort()) {
    if (before[name] === after[name]) continue;
    dependencies.push({ name, from: before[name] ?? null, to: after[name] ?? null });
  }
  return { packageJsonChanged, lockfilesChanged, dependencies };
}

export function recordBuildArtifact(repo: string, ticket: Ticket): BuildArtifact {
  const cwd = ticket.worktree ?? repo;
  const range = diffRange(cwd);
  const head = git(cwd, ["rev-parse", "HEAD"]);
  if (head.exitCode !== 0 || !head.stdout.trim()) throw new Error(head.stderr || "读不到 HEAD");
  const stat = git(cwd, ["diff", "--stat", range]);
  const numstat = git(cwd, ["diff", "--numstat", range]);
  const files: DiffFile[] = [];
  for (const line of numstat.stdout.split("\n")) {
    if (!line.trim()) continue;
    const [addText, delText, file] = line.split("\t");
    if (!file) continue;
    files.push({
      path: file,
      additions: Number(addText) || 0,
      deletions: Number(delText) || 0,
    });
  }
  let protectedPaths: string[] = [...ALWAYS_PROTECTED];
  try {
    protectedPaths = loadRunner(repo).protectedPaths;
  } catch {
    protectedPaths = [...ALWAYS_PROTECTED];
  }
  const protectedPathHits = files.flatMap((file) => {
    const pattern = protectionHit(file.path, protectedPaths);
    return pattern ? [{ path: file.path, pattern }] : [];
  });
  const gate = verificationAllowsRelease(ticket);
  const requiredFailed = ticket.verified.filter((item) => item.required && !item.ok).length;
  const deps = dependencyChanges(cwd, range, files);
  const artifact: BuildArtifact = {
    id: ticket.id,
    ticketId: ticket.id,
    branch: ticket.branch,
    head: head.stdout.trim(),
    worktree: ticket.worktree,
    port: ticket.port,
    createdAt: new Date().toISOString(),
    diffStat: (stat.stdout || numstat.stdout).trim().slice(0, 4000),
    files,
    ...deps,
    security: {
      protectedPathHits,
      checks: ticket.verified.map((item) => ({
        kind: item.kind,
        name: item.name,
        command: item.command,
        exitCode: item.exitCode,
        ok: item.ok,
        required: item.required,
      })),
      requiredFailed,
      clean: gate.ok && protectedPathHits.length === 0,
      reason: protectedPathHits.length ? `受保护路径：${protectedPathHits.map((hit) => hit.path).join("、")}` : gate.reason,
    },
  };
  const file = artifactPath(repo, ticket.id);
  ensureDir(path.dirname(file));
  writeJson(file, artifact);
  return artifact;
}

export function loadArtifact(repo: string, ticketId: string): BuildArtifact | null {
  const file = artifactPath(repo, ticketId);
  if (!fs.existsSync(file)) return null;
  return readJson<BuildArtifact>(file);
}

export function listArtifacts(repo: string): BuildArtifact[] {
  const dir = path.join(runnerDir(repo), "artifacts");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => readJson<BuildArtifact>(path.join(dir, name)))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
