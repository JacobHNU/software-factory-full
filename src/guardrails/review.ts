import fs from "node:fs";
import path from "node:path";
import { packageRoot } from "../root.ts";

export const REVIEW_STAGES = ["plan", "critic", "build", "verify", "pr"] as const;
export const REVIEW_SEVERITIES = ["blocker", "warn"] as const;
export const REVIEW_ENFORCEMENT = ["static", "test", "human-review"] as const;

export type ReviewStage = (typeof REVIEW_STAGES)[number];
export type ReviewSeverity = (typeof REVIEW_SEVERITIES)[number];
export type ReviewEnforcement = (typeof REVIEW_ENFORCEMENT)[number];

export interface EngineeringDimension {
  id: string;
  index: number;
  title: string;
}

export interface EngineeringCheckItem {
  id: string;
  category: string;
  stage: ReviewStage;
  severity: ReviewSeverity;
  enforceable: ReviewEnforcement;
  term: string;
  criteria: string;
}

export interface EngineeringReview {
  version: number;
  title: string;
  dimensions: EngineeringDimension[];
  items: EngineeringCheckItem[];
}

const STAGE_SET = new Set<string>(REVIEW_STAGES);
const SEVERITY_SET = new Set<string>(REVIEW_SEVERITIES);
const ENFORCE_SET = new Set<string>(REVIEW_ENFORCEMENT);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseEngineeringReview(raw: unknown): EngineeringReview {
  if (!isRecord(raw)) throw new Error("工程评审清单必须是对象");
  if (raw.version !== 1) throw new Error("工程评审清单 version 必须是 1");
  if (typeof raw.title !== "string" || !raw.title.trim()) throw new Error("工程评审清单缺少 title");
  if (!Array.isArray(raw.dimensions) || raw.dimensions.length !== 12) throw new Error("工程评审清单必须有 12 个维度");
  if (!Array.isArray(raw.items) || raw.items.length !== 120) throw new Error("工程评审清单必须有 120 条");

  const dimensions: EngineeringDimension[] = [];
  const seenDim = new Set<string>();
  for (const entry of raw.dimensions) {
    if (!isRecord(entry)) throw new Error("维度必须是对象");
    const id = entry.id;
    const index = entry.index;
    const title = entry.title;
    if (typeof id !== "string" || !/^[a-z0-9-]+$/.test(id)) throw new Error(`维度 id 不合法: ${String(id)}`);
    if (typeof index !== "number" || index < 1 || index > 12) throw new Error(`维度序号不合法: ${id}`);
    if (typeof title !== "string" || !title.trim()) throw new Error(`维度缺少标题: ${id}`);
    if (seenDim.has(id)) throw new Error(`维度重复: ${id}`);
    seenDim.add(id);
    dimensions.push({ id, index, title: title.trim() });
  }
  const indexes = new Set(dimensions.map((item) => item.index));
  if (indexes.size !== 12) throw new Error("维度序号必须是 1 到 12");

  const items: EngineeringCheckItem[] = [];
  const seen = new Set<string>();
  const counts = new Map<string, number>();
  for (const entry of raw.items) {
    if (!isRecord(entry)) throw new Error("评审条目必须是对象");
    const id = entry.id;
    const category = entry.category;
    const stage = entry.stage;
    const severity = entry.severity;
    const enforceable = entry.enforceable;
    const term = entry.term;
    const criteria = entry.criteria;
    if (typeof id !== "string" || !/^[a-z0-9-]+$/.test(id)) throw new Error(`条目 id 不合法: ${String(id)}`);
    if (seen.has(id)) throw new Error(`条目重复: ${id}`);
    seen.add(id);
    if (typeof category !== "string" || !seenDim.has(category)) throw new Error(`${id} 的 category 不在 12 个维度里`);
    if (typeof stage !== "string" || !STAGE_SET.has(stage)) throw new Error(`${id} 的 stage 不合法`);
    if (typeof severity !== "string" || !SEVERITY_SET.has(severity)) throw new Error(`${id} 的 severity 不合法`);
    if (typeof enforceable !== "string" || !ENFORCE_SET.has(enforceable)) throw new Error(`${id} 的 enforceable 不合法`);
    if (typeof term !== "string" || !term.trim()) throw new Error(`${id} 缺少 term`);
    if (typeof criteria !== "string" || criteria.trim().length < 8) throw new Error(`${id} 的核对标准过短`);
    items.push({
      id,
      category,
      stage: stage as ReviewStage,
      severity: severity as ReviewSeverity,
      enforceable: enforceable as ReviewEnforcement,
      term: term.trim(),
      criteria: criteria.trim(),
    });
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  for (const dimension of dimensions) {
    if ((counts.get(dimension.id) ?? 0) !== 10) throw new Error(`${dimension.id} 必须正好 10 条`);
  }
  return { version: 1, title: raw.title.trim(), dimensions, items };
}

export function loadEngineeringReview(factoryRoot = packageRoot()): EngineeringReview {
  const file = path.join(factoryRoot, "template", "checklists", "engineering-review.json");
  return parseEngineeringReview(JSON.parse(fs.readFileSync(file, "utf8")) as unknown);
}
