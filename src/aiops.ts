import fs from "node:fs";
import path from "node:path";
import { loadArtifact, type BuildArtifact } from "./artifacts.ts";
import { ALWAYS_PROTECTED, classifyChange } from "./charter.ts";
import { loadRunner, runnerDir } from "./config.ts";
import { offlineAdvice, offlinePostmortem, offlineRca } from "./llm/offline.ts";
import { completeStructured, OFFLINE_MODEL } from "./llm/provider.ts";
import { appendCustomLesson, readLessons } from "./memory.ts";
import { getAlert, linkAlert, logsForAlert, type Alert } from "./observe.ts";
import { activeSha, releaseView } from "./release.ts";
import { listTickets, loadTicket, putTicket } from "./store.ts";
import type { AiAdvice, Ticket, TicketType } from "./types.ts";
import { ensureDir, readJson, writeJson } from "./util.ts";

const CONSTRAINTS = [
  "受保护路径由 classifyChange 拒绝，模型建议不能覆盖",
  "门禁是否通过只由 judgeVerification 读取的退出码决定",
  "独立 Critic 仍单独检查可执行计划",
  "默认不自动合并；生产发布必须人工批准；验证拒绝超过上限仍停在 needs-human",
];

const SYSTEM = [
  "你是软件工厂的顾问，只负责理解、推理、归因、风险评估和建议。",
  "你不能宣布门禁通过，不能改写退出码，不能批准合并，不能批准生产发布，不能清零拒绝次数。",
  "若建议的文件落在受保护路径，必须在 files 里保留它们，由调用方拒绝。",
  "只输出一个 JSON 对象，字段包括 summary, impact, riskReason, changePlan, files, diagnosis, suggestions, reviewComments, regressions, rollbackAdvice, confidence。",
  "confidence 只能是 low、medium 或 high。changePlan、files、suggestions、reviewComments、regressions 是字符串数组。",
].join("");

export interface RcaReport {
  id: string;
  alertId: string;
  kind: string;
  environment: string;
  mode: "live" | "offline";
  model: string;
  at: string;
  summary: string;
  rootCause: string;
  confidence: "low" | "medium" | "high";
  impact: string;
  actions: string[];
  evidence: string[];
  suggestedPaths: string[];
  relatedSha: string | null;
  ticketId: string | null;
  constraints: string[];
  degraded: boolean;
}

export interface Postmortem {
  id: string;
  sourceKind: "alert" | "release" | "ticket";
  sourceId: string;
  mode: "live" | "offline";
  model: string;
  at: string;
  title: string;
  timeline: string[];
  cause: string;
  impact: string;
  prevention: string;
  lessonHeading: string;
  accepted: boolean;
  degraded: boolean;
}

function nid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function safeId(id: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(id)) throw new Error("编号不合法");
  return id;
}

function asStrings(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean).slice(0, 8);
  if (typeof value === "string" && value.trim()) return [value.trim()];
  return [];
}

function asConfidence(value: unknown): "low" | "medium" | "high" {
  return value === "low" || value === "high" || value === "medium" ? value : "medium";
}

function text(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function protectedPaths(repo: string): string[] {
  try {
    return loadRunner(repo).protectedPaths;
  } catch {
    return [...ALWAYS_PROTECTED];
  }
}

function dropProtected(repo: string, files: string[], type: TicketType): { files: string[]; blocked: boolean; reason: string } {
  const classification = classifyChange({
    paths: files,
    type,
    majorBump: false,
    lowConfidence: false,
    protectedPaths: protectedPaths(repo),
    autoApproveLowRisk: false,
  });
  if (classification.approval === "refused") {
    return { files: [], blocked: true, reason: classification.reason };
  }
  return { files, blocked: false, reason: "" };
}

function contextOf(ticket: Ticket, lessons: string, artifact: BuildArtifact | null): string {
  const checks = ticket.verified.map((item) => `${item.kind}:${item.name} exit=${item.exitCode} ok=${item.ok} ${(item.detail ?? "").replace(/\s+/g, " ").slice(0, 300)}`).join("\n");
  return [
    `工单 ${ticket.id} ${ticket.title}`,
    `类型 ${ticket.type} 状态 ${ticket.state} 风险 ${ticket.risk ?? "-"} 批准 ${ticket.approval ?? "-"}`,
    `拒绝次数 验证 ${ticket.verifyRejects} 批评 ${ticket.criticRejects}`,
    `路径 ${ticket.paths.join(", ") || "-"}`,
    `正文 ${ticket.body.slice(0, 1500)}`,
    `计划 ${ticket.plan?.summary ?? "还没有计划"}`,
    `门禁记录:\n${checks || "(无)"}`,
    `diff:\n${artifact?.diffStat || "(无)"}`,
    `教训:\n${lessons.slice(0, 2000) || "(无)"}`,
  ].join("\n");
}

export function adviseTicket(repo: string, ticket: Ticket, role: AiAdvice["role"]): AiAdvice {
  const lessons = readLessons(repo);
  const artifact = loadArtifact(repo, ticket.id);
  const result = completeStructured(repo, role, SYSTEM, `${role}\n${contextOf(ticket, lessons, artifact)}`, () => offlineAdvice(role, ticket, lessons, artifact));
  const json = result.json;
  const suggested = asStrings(json.files);
  const guarded = dropProtected(repo, suggested, ticket.type);
  const summary = text(json.summary, "没有形成结论");
  const advice: AiAdvice = {
    role,
    mode: result.ok ? result.mode : "offline",
    model: result.ok ? result.model : OFFLINE_MODEL,
    at: new Date().toISOString(),
    summary: result.error ? `模型调用失败（${result.error}）。以下是离线演示结论。${summary}` : summary,
    impact: text(json.impact, ""),
    riskReason: text(json.riskReason, ""),
    changePlan: guarded.blocked ? asStrings(json.changePlan) : asStrings(json.changePlan),
    files: guarded.blocked ? suggested : guarded.files,
    diagnosis: text(json.diagnosis, ""),
    suggestions: asStrings(json.suggestions),
    reviewComments: asStrings(json.reviewComments),
    regressions: asStrings(json.regressions),
    rollbackAdvice: text(json.rollbackAdvice, "回滚到上一个健康版本。生产发布仍要人工批准。"),
    confidence: asConfidence(json.confidence),
    blocked: guarded.blocked,
    blockReason: guarded.blocked ? `${guarded.reason}。该建议不会进入建造。` : "",
    constraints: CONSTRAINTS,
    degraded: Boolean(result.error),
  };
  ticket.ai ??= {};
  ticket.ai[role] = advice;
  ticket.notes.push(`ai ${role} ${advice.mode}${advice.blocked ? " blocked" : ""}: ${advice.summary.slice(0, 180)}`);
  return advice;
}

function aiopsDir(repo: string, kind: "analyses" | "postmortems"): string {
  return path.join(runnerDir(repo), "aiops", kind);
}

function writeRecord(repo: string, kind: "analyses" | "postmortems", id: string, value: unknown): void {
  const file = path.join(aiopsDir(repo, kind), `${safeId(id)}.json`);
  ensureDir(path.dirname(file));
  writeJson(file, value);
}

function readRecords<T>(repo: string, kind: "analyses" | "postmortems"): T[] {
  const dir = aiopsDir(repo, kind);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((name) => name.endsWith(".json")).map((name) => readJson<T>(path.join(dir, name)));
}

export function listAnalyses(repo: string): RcaReport[] {
  return readRecords<RcaReport>(repo, "analyses").sort((a, b) => b.at.localeCompare(a.at));
}

export function listPostmortems(repo: string): Postmortem[] {
  return readRecords<Postmortem>(repo, "postmortems").sort((a, b) => b.at.localeCompare(a.at));
}

export function loadAnalysis(repo: string, id: string): RcaReport {
  const file = path.join(aiopsDir(repo, "analyses"), `${safeId(id)}.json`);
  if (!fs.existsSync(file)) throw new Error(`没有根因分析 ${id}`);
  return readJson<RcaReport>(file);
}

function loadPostmortem(repo: string, id: string): Postmortem {
  const file = path.join(aiopsDir(repo, "postmortems"), `${safeId(id)}.json`);
  if (!fs.existsSync(file)) throw new Error(`没有复盘 ${id}`);
  return readJson<Postmortem>(file);
}

export function analyzeAlert(repo: string, alertId: string): RcaReport {
  const alert = getAlert(repo, alertId);
  const logs = logsForAlert(repo, alert).map((log) => log.message);
  const lessons = readLessons(repo);
  const sha = activeSha(repo, alert.environment);
  const user = [
    `告警 ${alert.id} ${alert.title}`,
    `环境 ${alert.environment} 种类 ${alert.kind}`,
    `详情 ${alert.detail}`,
    `日志 ${logs.join(" | ")}`,
    `最近发布 ${sha ?? "无"}`,
    `教训 ${lessons.slice(0, 1500)}`,
    "额外字段 rootCause, actions, evidence, suggestedPaths。",
  ].join("\n");
  const result = completeStructured(repo, "rca", SYSTEM, user, () => offlineRca({
    title: alert.title,
    detail: alert.detail,
    kind: alert.kind,
    environment: alert.environment,
    logs,
    releaseSha: sha,
    lessons,
  }));
  const guarded = dropProtected(repo, asStrings(result.json.suggestedPaths), "bug");
  const report: RcaReport = {
    id: nid("rca"),
    alertId: alert.id,
    kind: alert.kind,
    environment: alert.environment,
    mode: result.ok ? result.mode : "offline",
    model: result.ok ? result.model : OFFLINE_MODEL,
    at: new Date().toISOString(),
    summary: text(result.json.summary, alert.title),
    rootCause: text(result.json.rootCause, text(result.json.summary, alert.detail)),
    confidence: asConfidence(result.json.confidence),
    impact: text(result.json.impact, ""),
    actions: asStrings(result.json.actions),
    evidence: asStrings(result.json.evidence).concat(guarded.blocked ? [`建议路径被章程拒绝：${guarded.reason}`] : []),
    suggestedPaths: guarded.blocked ? [] : guarded.files,
    relatedSha: sha,
    ticketId: null,
    constraints: CONSTRAINTS,
    degraded: Boolean(result.error),
  };
  if (result.error) report.summary = `模型调用失败（${result.error}）。以下是离线演示结论。${report.summary}`;
  writeRecord(repo, "analyses", report.id, report);
  linkAlert(repo, alert.id, { analysisId: report.id });
  return report;
}

function nextOpsId(repo: string): string {
  const taken = new Set(listTickets(repo).map((ticket) => ticket.id));
  for (let index = 1; index < 1000; index += 1) {
    const id = `ops-${index}`;
    if (!taken.has(id)) return id;
  }
  throw new Error("工单编号用尽");
}

function ticketDraft(report: RcaReport): { title: string; body: string; paths: string[] } {
  if (report.kind === "cents-precision") {
    return {
      title: "分钱余数少 1 分",
      paths: ["src/money/cents.ts"],
      body: "splitCents loses a cent. 1000 cents among 3 people sum to 999.\n\n" + report.rootCause,
    };
  }
  if (report.kind === "csv-format") {
    return {
      title: "CSV 导出了原始分值",
      paths: ["src/csv.ts"],
      body: "CSV export prints raw cents instead of a decimal amount.\n\n" + report.rootCause,
    };
  }
  return {
    title: `修复：${report.summary.slice(0, 60)}`,
    paths: report.suggestedPaths,
    body: `${report.rootCause}\n\n建议：\n${report.actions.map((item) => `- ${item}`).join("\n")}`,
  };
}

export function createTicketFromAnalysis(repo: string, analysisId: string): { ticket: Ticket; created: boolean } {
  const report = loadAnalysis(repo, analysisId);
  if (report.ticketId) return { ticket: loadTicket(repo, report.ticketId), created: false };
  const draft = ticketDraft(report);
  const guarded = dropProtected(repo, draft.paths, "bug");
  const ticket = putTicket(repo, {
    id: nextOpsId(repo),
    title: draft.title,
    body: `${draft.body}\n\n本工单由人在根因分析页确认后生成，进入收件箱。工厂不会自动运行，也不会自动合并。`,
    type: "bug",
    state: "inbox",
    paths: guarded.files,
    labels: ["aiops", "from-alert"],
    notes: [`由人确认，从告警根因分析 ${report.id} 生成。`],
  });
  report.ticketId = ticket.id;
  writeRecord(repo, "analyses", report.id, report);
  linkAlert(repo, report.alertId, { ticketId: ticket.id });
  return { ticket, created: true };
}

function sourceDetail(repo: string, kind: Postmortem["sourceKind"], id: string): { title: string; detail: string; fault: string } {
  if (kind === "alert") {
    const alert: Alert = getAlert(repo, id);
    return { title: alert.title, detail: alert.detail, fault: alert.kind };
  }
  if (kind === "ticket") {
    const ticket = loadTicket(repo, id);
    return { title: ticket.title, detail: `${ticket.state} ${ticket.notes.slice(-3).join(" ")}`, fault: ticket.state === "needs-human" ? "needs-human" : ticket.type };
  }
  const release = releaseView(repo).releases.find((item) => item.id === id);
  if (!release) throw new Error(`没有发布单 ${id}`);
  return { title: `${release.environment} ${release.status}`, detail: `${release.note} ${release.sha}`, fault: release.status === "rolled-back" ? "rollback" : "release" };
}

export function writePostmortem(repo: string, sourceKind: Postmortem["sourceKind"], sourceId: string): Postmortem {
  const source = sourceDetail(repo, sourceKind, sourceId);
  const lessons = readLessons(repo);
  const user = `复盘 ${sourceKind} ${sourceId}\n${source.title}\n${source.detail}\n教训 ${lessons.slice(0, 800)}\n字段 title, timeline, cause, impact, prevention, lessonHeading。`;
  const result = completeStructured(repo, "postmortem", SYSTEM, user, () => offlinePostmortem({ title: source.title, detail: source.detail, kind: source.fault }));
  const prevention = text(result.json.prevention, "把门禁退出码和受保护路径继续交给确定性程序。");
  const report: Postmortem = {
    id: nid("pm"),
    sourceKind,
    sourceId,
    mode: result.ok ? result.mode : "offline",
    model: result.ok ? result.model : OFFLINE_MODEL,
    at: new Date().toISOString(),
    title: text(result.json.title, `复盘：${source.title}`),
    timeline: asStrings(result.json.timeline),
    cause: text(result.json.cause, source.detail),
    impact: text(result.json.impact, ""),
    prevention,
    lessonHeading: text(result.json.lessonHeading, `防范：${prevention.slice(0, 48)}`),
    accepted: false,
    degraded: Boolean(result.error),
  };
  writeRecord(repo, "postmortems", report.id, report);
  return report;
}

export function acceptPostmortemLesson(repo: string, postmortemId: string): { postmortem: Postmortem; appended: boolean } {
  const report = loadPostmortem(repo, postmortemId);
  if (report.accepted) return { postmortem: report, appended: false };
  const appended = appendCustomLesson(repo, report.lessonHeading, report.prevention);
  report.accepted = true;
  writeRecord(repo, "postmortems", report.id, report);
  return { postmortem: report, appended };
}
