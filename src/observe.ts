import fs from "node:fs";
import path from "node:path";
import { runnerDir } from "./config.ts";
import { isEnvironmentName, noteEnvironmentProbe, probeHttp, releaseView, setProbeFault, type EnvironmentName, type HealthProbe } from "./release.ts";
import { ensureDir, readJson, writeJson } from "./util.ts";

export const FAULT_KINDS = ["http-500", "cents-precision", "csv-format", "memory", "timeout"] as const;
export type FaultKind = (typeof FAULT_KINDS)[number];

export interface LogEvent {
  id: string;
  at: string;
  environment: EnvironmentName;
  level: "info" | "warn" | "error";
  message: string;
  fields: Record<string, string | number>;
}

export interface Alert {
  id: string;
  at: string;
  environment: EnvironmentName;
  kind: FaultKind | "health";
  severity: "critical" | "warning";
  title: string;
  detail: string;
  status: "open" | "linked";
  logIds: string[];
  analysisId: string | null;
  ticketId: string | null;
}

interface ObserveState {
  logs: LogEvent[];
  alerts: Alert[];
}

export interface EnvMetric {
  environment: EnvironmentName;
  healthy: boolean;
  sha: string | null;
  ticketId: string | null;
  latencyMs: number | null;
  errorRate: number;
  sampleSize: number;
  openAlerts: number;
  url: string | null;
}

export interface ObserveView {
  metrics: EnvMetric[];
  logs: LogEvent[];
  alerts: Alert[];
}

function nid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function statePath(repo: string): string {
  return path.join(runnerDir(repo), "observability", "state.json");
}

function loadState(repo: string): ObserveState {
  const file = statePath(repo);
  if (!fs.existsSync(file)) return { logs: [], alerts: [] };
  const parsed = readJson<ObserveState>(file);
  return { logs: parsed.logs ?? [], alerts: parsed.alerts ?? [] };
}

function saveState(repo: string, state: ObserveState): void {
  ensureDir(path.dirname(statePath(repo)));
  writeJson(statePath(repo), { logs: state.logs.slice(-200), alerts: state.alerts.slice(-100) });
}

export function isFaultKind(value: string): value is FaultKind {
  return (FAULT_KINDS as readonly string[]).includes(value);
}

function appendLog(state: ObserveState, event: Omit<LogEvent, "id" | "at"> & { at?: string }): LogEvent {
  const log: LogEvent = { id: nid("log"), at: event.at ?? new Date().toISOString(), environment: event.environment, level: event.level, message: event.message, fields: event.fields };
  state.logs.push(log);
  return log;
}

const FAULT_TEXT: Record<FaultKind, { title: string; level: LogEvent["level"]; severity: Alert["severity"]; lines: string[] }> = {
  "http-500": {
    title: "HTTP 500 错误飙升",
    level: "error",
    severity: "critical",
    lines: ["GET /export 500", "GET /balances 500", "upstream status=500 count=42"],
  },
  "cents-precision": {
    title: "分钱精度异常",
    level: "error",
    severity: "critical",
    lines: ["splitCents(1000, 3) => [333, 333, 333]", "sum 999, expected 1000", "lost 1 cent"],
  },
  "csv-format": {
    title: "CSV 导出格式错误",
    level: "error",
    severity: "warning",
    lines: ["csv export wrote raw cents 300", "expected two decimals, saw ,300", "header-only tests stayed green"],
  },
  memory: {
    title: "内存告警",
    level: "warn",
    severity: "warning",
    lines: ["heap used 92%", "rss grew 180MB after the last release", "gc pause 400ms"],
  },
  timeout: {
    title: "探活超时",
    level: "error",
    severity: "critical",
    lines: ["health probe exceeded 800ms", "handler still running", "timeout waiting for /health"],
  },
};

export function injectFault(repo: string, environment: EnvironmentName, kind: FaultKind): Alert {
  const spec = FAULT_TEXT[kind];
  const state = loadState(repo);
  const logs = spec.lines.map((message) => appendLog(state, { environment, level: spec.level, message, fields: { kind } }));
  const alert: Alert = {
    id: nid("alert"),
    at: new Date().toISOString(),
    environment,
    kind,
    severity: spec.severity,
    title: spec.title,
    detail: logs.map((log) => log.message).join("；"),
    status: "open",
    logIds: logs.map((log) => log.id),
    analysisId: null,
    ticketId: null,
  };
  state.alerts.push(alert);
  saveState(repo, state);
  if (kind === "http-500") setProbeFault(repo, environment, { statusCode: 500, delayMs: 0 });
  if (kind === "timeout") setProbeFault(repo, environment, { statusCode: 200, delayMs: 2500 });
  return alert;
}

export function getAlert(repo: string, id: string): Alert {
  const alert = loadState(repo).alerts.find((item) => item.id === id);
  if (!alert) throw new Error(`没有告警 ${id}`);
  return alert;
}

export function linkAlert(repo: string, id: string, patch: { analysisId?: string; ticketId?: string }): Alert {
  const state = loadState(repo);
  const alert = state.alerts.find((item) => item.id === id);
  if (!alert) throw new Error(`没有告警 ${id}`);
  if (patch.analysisId) alert.analysisId = patch.analysisId;
  if (patch.ticketId) alert.ticketId = patch.ticketId;
  if (alert.analysisId || alert.ticketId) alert.status = "linked";
  saveState(repo, state);
  return alert;
}

export function logsForAlert(repo: string, alert: Alert): LogEvent[] {
  const wanted = new Set(alert.logIds);
  return loadState(repo).logs.filter((log) => wanted.has(log.id));
}

export async function probeEnvironments(repo: string): Promise<ObserveView> {
  const releases = releaseView(repo);
  const state = loadState(repo);
  for (const env of releases.environments) {
    if (!env.url || !isEnvironmentName(env.name)) {
      appendLog(state, { environment: env.name, level: "info", message: "环境还没有活跃探活地址", fields: {} });
      continue;
    }
    const probe: HealthProbe = await probeHttp(env.url, 800);
    appendLog(state, {
      environment: env.name,
      level: probe.ok ? "info" : "error",
      message: probe.ok ? `探活通过 ${probe.latencyMs}ms` : `探活失败 ${probe.detail}`,
      fields: { latencyMs: probe.latencyMs, status: probe.statusCode ?? 0 },
    });
    noteEnvironmentProbe(repo, env.name, probe);
  }
  saveState(repo, state);
  return observeView(repo);
}

export function observeView(repo: string): ObserveView {
  const state = loadState(repo);
  const releases = releaseView(repo);
  const metrics: EnvMetric[] = releases.environments.map((env) => {
    const sample = state.logs.filter((log) => log.environment === env.name).slice(-30);
    const errors = sample.filter((log) => log.level === "error").length;
    const latency = [...sample].reverse().find((log) => typeof log.fields.latencyMs === "number")?.fields.latencyMs;
    const active = releases.releases.find((item) => item.id === env.activeReleaseId);
    const released = active?.health?.latencyMs;
    return {
      environment: env.name,
      healthy: Boolean(env.activeReleaseId) && env.healthy,
      sha: env.sha,
      ticketId: env.ticketId,
      latencyMs: typeof latency === "number" ? latency : typeof released === "number" ? released : null,
      errorRate: sample.length ? errors / sample.length : 0,
      sampleSize: sample.length,
      openAlerts: state.alerts.filter((alert) => alert.environment === env.name && alert.status === "open").length,
      url: env.url,
    };
  });
  return { metrics, logs: [...state.logs].reverse().slice(0, 40), alerts: [...state.alerts].reverse() };
}
