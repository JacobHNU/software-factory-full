import fs from "node:fs";
import path from "node:path";
import { runnerDir } from "../config.ts";
import { ensureDir, readJson, writeJson } from "../util.ts";
import { postJsonSync } from "./http.ts";

export const OFFLINE_MODEL = "factory-offline-reasoner";

export interface LlmConfig {
  enabled: boolean;
  baseUrl: string;
  model: string;
  apiKey: string;
  temperature: number;
}

export interface LlmPublic {
  enabled: boolean;
  baseUrl: string;
  model: string;
  temperature: number;
  hasApiKey: boolean;
  keyHint: string;
  mode: "live" | "offline";
  modeLabel: string;
  configuredBy: "env" | "file" | "default";
}

export interface LlmTrace {
  id: string;
  at: string;
  role: string;
  model: string;
  mode: "live" | "offline";
  latencyMs: number;
  inputSummary: string;
  outputSummary: string;
  conclusion: string;
  status: "ok" | "error";
  error?: string;
}

export interface LlmSave {
  enabled?: boolean;
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  temperature?: number;
  clearKey?: boolean;
}

export interface Completion {
  ok: boolean;
  mode: "live" | "offline";
  model: string;
  latencyMs: number;
  json: Record<string, unknown>;
  error?: string;
}

const DEFAULTS: LlmConfig = {
  enabled: false,
  baseUrl: "https://api.openai.com/v1",
  model: "gpt-4o-mini",
  apiKey: "",
  temperature: 0.2,
};

function configPath(repo: string): string {
  return path.join(runnerDir(repo), "llm-config.json");
}

function tracePath(repo: string): string {
  return path.join(runnerDir(repo), "llm-traces.json");
}

function clampTemperature(value: number): number {
  if (!Number.isFinite(value)) return DEFAULTS.temperature;
  return Math.min(2, Math.max(0, value));
}

function cleanBase(url: string): string {
  const trimmed = url.trim().replace(/\/$/, "");
  if (!trimmed) return DEFAULTS.baseUrl;
  if (!/^https?:\/\//i.test(trimmed)) throw new Error("Base URL 必须以 http:// 或 https:// 开头");
  return trimmed;
}

function envFlag(name: string): boolean | undefined {
  const value = process.env[name];
  if (value === undefined || value === "") return undefined;
  return /^(1|true|yes|on)$/i.test(value);
}

export function isLive(config: LlmConfig): boolean {
  return config.enabled && config.apiKey.trim().length > 0;
}

export function modeLabel(config: LlmConfig): string {
  return isLive(config) ? `真实 LLM 模式（${config.model}）` : "离线演示模式";
}

function keyHint(apiKey: string): string {
  if (!apiKey.trim()) return "未配置";
  const tail = apiKey.trim().slice(-4);
  return `····${tail}`;
}

function redact(text: string, apiKey: string): string {
  let out = text;
  const secret = apiKey.trim();
  if (secret.length > 6) out = out.split(secret).join("••••");
  return out.replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "sk-••••").slice(0, 280);
}

function readFileConfig(repo: string): Partial<LlmConfig> | null {
  const file = configPath(repo);
  if (!fs.existsSync(file)) return null;
  const parsed = readJson<Partial<LlmConfig>>(file);
  return parsed && typeof parsed === "object" ? parsed : null;
}

export function loadLlmConfig(repo: string): LlmConfig {
  const file = readFileConfig(repo);
  const config: LlmConfig = { ...DEFAULTS, ...(file ?? {}) };
  if (process.env.FACTORY_LLM_BASE_URL) config.baseUrl = process.env.FACTORY_LLM_BASE_URL;
  if (process.env.FACTORY_LLM_MODEL) config.model = process.env.FACTORY_LLM_MODEL;
  if (process.env.FACTORY_LLM_API_KEY) config.apiKey = process.env.FACTORY_LLM_API_KEY;
  if (process.env.FACTORY_LLM_TEMPERATURE) config.temperature = Number(process.env.FACTORY_LLM_TEMPERATURE);
  const enabled = envFlag("FACTORY_LLM_ENABLED");
  if (enabled !== undefined) config.enabled = enabled;
  config.baseUrl = cleanBase(config.baseUrl || DEFAULTS.baseUrl);
  config.model = config.model?.trim() || DEFAULTS.model;
  config.apiKey = config.apiKey ?? "";
  config.temperature = clampTemperature(config.temperature);
  return config;
}

export function publicLlmConfig(repo: string): LlmPublic {
  const config = loadLlmConfig(repo);
  const file = readFileConfig(repo);
  const fromEnv = Boolean(process.env.FACTORY_LLM_API_KEY || process.env.FACTORY_LLM_BASE_URL || process.env.FACTORY_LLM_MODEL || envFlag("FACTORY_LLM_ENABLED") !== undefined);
  return {
    enabled: config.enabled,
    baseUrl: config.baseUrl,
    model: config.model,
    temperature: config.temperature,
    hasApiKey: config.apiKey.trim().length > 0,
    keyHint: keyHint(config.apiKey),
    mode: isLive(config) ? "live" : "offline",
    modeLabel: modeLabel(config),
    configuredBy: fromEnv ? "env" : file ? "file" : "default",
  };
}

function isMask(value: string): boolean {
  return /^[•*·.\s]+$/.test(value.trim());
}

export function saveLlmConfig(repo: string, patch: LlmSave): LlmPublic {
  const current = readFileConfig(repo) ?? {};
  const next: LlmConfig = {
    enabled: typeof patch.enabled === "boolean" ? patch.enabled : Boolean(current.enabled),
    baseUrl: patch.baseUrl !== undefined ? cleanBase(patch.baseUrl) : cleanBase(String(current.baseUrl ?? DEFAULTS.baseUrl)),
    model: (patch.model ?? current.model ?? DEFAULTS.model).trim() || DEFAULTS.model,
    apiKey: typeof current.apiKey === "string" ? current.apiKey : "",
    temperature: clampTemperature(patch.temperature ?? Number(current.temperature ?? DEFAULTS.temperature)),
  };
  if (patch.clearKey) next.apiKey = "";
  else if (typeof patch.apiKey === "string" && patch.apiKey.trim() && !isMask(patch.apiKey)) next.apiKey = patch.apiKey.trim();
  const file = configPath(repo);
  ensureDir(path.dirname(file));
  writeJson(file, next);
  fs.chmodSync(file, 0o600);
  return publicLlmConfig(repo);
}

function conclusionOf(json: Record<string, unknown>, raw: string): string {
  const summary = typeof json.summary === "string" ? json.summary : typeof json.rootCause === "string" ? json.rootCause : raw;
  return redact(summary, "").slice(0, 240);
}

function appendTrace(repo: string, trace: LlmTrace): void {
  const file = tracePath(repo);
  const existing = fs.existsSync(file) ? readJson<LlmTrace[]>(file) : [];
  const traces = Array.isArray(existing) ? existing : [];
  traces.push(trace);
  writeJson(file, traces.slice(-200));
}

export function listTraces(repo: string, limit = 30): LlmTrace[] {
  const file = tracePath(repo);
  if (!fs.existsSync(file)) return [];
  const traces = readJson<LlmTrace[]>(file);
  if (!Array.isArray(traces)) return [];
  return traces.slice(-limit).reverse();
}

function parseModelJson(raw: string): Record<string, unknown> {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(raw.slice(start, end + 1)) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      // fall through to a text summary
    }
  }
  return { summary: raw.slice(0, 800) };
}

function messageText(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || !choices.length) return "";
  const message = (choices[0] as { message?: { content?: unknown } }).message;
  const content = message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === "string") return part;
      if (part && typeof part === "object" && "text" in part && typeof part.text === "string") return part.text;
      return "";
    }).join("");
  }
  return "";
}

function chat(config: LlmConfig, system: string, user: string, timeoutMs: number): string {
  const result = postJsonSync(
    `${config.baseUrl.replace(/\/$/, "")}/chat/completions`,
    {
      model: config.model,
      temperature: config.temperature,
      max_tokens: 900,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user.slice(0, 12000) },
      ],
    },
    {
      "content-type": "application/json",
      authorization: `Bearer ${config.apiKey}`,
    },
    timeoutMs,
  );
  if (result.error && result.status === 0) throw new Error(redact(result.error, config.apiKey));
  if (result.status < 200 || result.status >= 300) {
    throw new Error(`模型接口 HTTP ${result.status} ${redact(result.text, config.apiKey).slice(0, 180)}`);
  }
  let payload: unknown;
  try {
    payload = JSON.parse(result.text) as unknown;
  } catch {
    throw new Error("模型接口没有返回 JSON");
  }
  const text = messageText(payload).trim();
  if (!text) throw new Error("模型没有返回内容");
  return text;
}

export function completeStructured(repo: string, role: string, system: string, user: string, fallback: () => Record<string, unknown>): Completion {
  const config = loadLlmConfig(repo);
  const started = Date.now();
  const inputSummary = redact(user, config.apiKey);
  if (!isLive(config)) {
    const json = fallback();
    const latencyMs = Date.now() - started;
    appendTrace(repo, {
      id: `trace-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      at: new Date().toISOString(),
      role,
      model: OFFLINE_MODEL,
      mode: "offline",
      latencyMs,
      inputSummary,
      outputSummary: conclusionOf(json, ""),
      conclusion: conclusionOf(json, ""),
      status: "ok",
    });
    return { ok: true, mode: "offline", model: OFFLINE_MODEL, latencyMs, json };
  }
  try {
    const raw = chat(config, system, user, 20000);
    const json = parseModelJson(raw);
    const latencyMs = Date.now() - started;
    const conclusion = conclusionOf(json, raw);
    appendTrace(repo, {
      id: `trace-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      at: new Date().toISOString(),
      role,
      model: config.model,
      mode: "live",
      latencyMs,
      inputSummary,
      outputSummary: conclusion,
      conclusion,
      status: "ok",
    });
    return { ok: true, mode: "live", model: config.model, latencyMs, json };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const json = fallback();
    const latencyMs = Date.now() - started;
    appendTrace(repo, {
      id: `trace-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      at: new Date().toISOString(),
      role,
      model: config.model,
      mode: "live",
      latencyMs,
      inputSummary,
      outputSummary: message.slice(0, 240),
      conclusion: `调用失败：${message}`.slice(0, 240),
      status: "error",
      error: message.slice(0, 240),
    });
    return { ok: false, mode: "offline", model: OFFLINE_MODEL, latencyMs, json, error: message };
  }
}

export async function testLlmConnection(repo: string, patch?: LlmSave): Promise<{ ok: boolean; mode: "live" | "offline"; model: string; modeLabel: string; latencyMs: number; message: string }> {
  const saved = loadLlmConfig(repo);
  const config: LlmConfig = { ...saved };
  if (patch?.enabled !== undefined) config.enabled = patch.enabled;
  if (patch?.baseUrl !== undefined) config.baseUrl = cleanBase(patch.baseUrl);
  if (patch?.model !== undefined && patch.model.trim()) config.model = patch.model.trim();
  if (patch?.temperature !== undefined) config.temperature = clampTemperature(patch.temperature);
  if (patch?.clearKey) config.apiKey = "";
  if (typeof patch?.apiKey === "string" && patch.apiKey.trim() && !isMask(patch.apiKey)) config.apiKey = patch.apiKey.trim();
  const label = modeLabel(config);
  if (!isLive(config)) {
    return { ok: true, mode: "offline", model: OFFLINE_MODEL, modeLabel: label, latencyMs: 0, message: "当前是离线演示模式，未发起网络请求。" };
  }
  const started = Date.now();
  try {
    const raw = chat(config, "回复一个 JSON 对象。", '{"ping":true}', 15000);
    return { ok: true, mode: "live", model: config.model, modeLabel: label, latencyMs: Date.now() - started, message: `已连通 ${config.model}。${raw.slice(0, 80)}` };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, mode: "live", model: config.model, modeLabel: label, latencyMs: Date.now() - started, message };
  }
}
