import fs from "node:fs";
import path from "node:path";
import { loadEffectiveRoutes } from "./context.ts";
import { designProblems, designsForTicket, loadDesignPacks, type DesignPack } from "./design.ts";
import { detectLanguages, type DetectedLanguage } from "./languages.ts";
import { appendCustomLesson, importLessons, lessonEntries, lessonsPath } from "./memory.ts";
import { packageRoot } from "./root.ts";
import { loadEngineeringReview, type EngineeringReview } from "./guardrails/review.ts";
import { listSkillDocuments, type SkillDocument } from "./skills.ts";
import { loadTicket } from "./store.ts";

export interface StandardsSkill {
  name: string;
  title: string;
  description: string;
  group: "language" | "ui" | "domain" | "stage" | "engineering";
  languages: string[];
  globs: string[];
  recommendedGates: string[];
  origin: "repo" | "factory";
}

export interface StandardsSnapshot {
  routes: { glob: string; skill: string | null; protected: boolean; source: string }[];
  skills: StandardsSkill[];
  lessons: { heading: string; body: string }[];
  designs: DesignPack[];
  detected: { id: string; flavor: "sdk" | "netfx" | null; framework: string | null; evidence: string[] }[];
  lessonsFile: string;
  engineeringReview: EngineeringReview;
}

const STAGE = new Set(["triage", "plan", "build", "verify", "pr", "comment"]);

function groupOf(doc: SkillDocument): StandardsSkill["group"] {
  if (doc.name === "engineering-guardrails" || doc.name === "security-and-reliability") return "engineering";
  if (doc.name.startsWith("lang-")) return "language";
  if (doc.name.startsWith("ui-")) return "ui";
  if (STAGE.has(doc.name)) return "stage";
  return "domain";
}

function titleOf(doc: SkillDocument): string {
  return doc.body.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? doc.name;
}

export function standardsSnapshot(repo: string, factoryRoot = packageRoot()): StandardsSnapshot {
  const seen = new Set<string>();
  const skills: StandardsSkill[] = [];
  for (const doc of listSkillDocuments(repo, factoryRoot)) {
    const key = `${doc.origin}:${doc.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    skills.push({
      name: doc.name,
      title: titleOf(doc),
      description: doc.description || titleOf(doc),
      group: groupOf(doc),
      languages: doc.languages,
      globs: doc.globs,
      recommendedGates: doc.recommendedGates,
      origin: doc.origin,
    });
  }
  const detected: DetectedLanguage[] = detectLanguages(repo);
  return {
    routes: loadEffectiveRoutes(repo, factoryRoot).map((route) => ({
      glob: route.glob,
      skill: route.skill,
      protected: Boolean(route.protected),
      source: route.source ?? "builtin",
    })),
    skills,
    lessons: lessonEntries(fs.existsSync(lessonsPath(repo)) ? fs.readFileSync(lessonsPath(repo), "utf8") : ""),
    designs: loadDesignPacks(repo),
    detected: detected.map((item) => ({
      id: item.id,
      flavor: item.flavor ?? null,
      framework: item.framework ?? null,
      evidence: item.evidence,
    })),
    lessonsFile: path.relative(repo, lessonsPath(repo)).replace(/\\/g, "/"),
    engineeringReview: loadEngineeringReview(factoryRoot),
  };
}

export function addLesson(repo: string, heading: string, body: string): { added: boolean; heading: string } {
  const safe = heading.replace(/[\r\n]/g, " ").trim();
  if (!safe) throw new Error("教训标题不能为空");
  if (safe.length > 120) throw new Error("教训标题过长");
  const text = body.trim();
  if (!text) throw new Error("教训正文不能为空");
  if (text.length > 4000) throw new Error("教训正文过长");
  return { added: appendCustomLesson(repo, safe, text), heading: safe };
}

export function importLessonMarkdown(repo: string, markdown: string): { added: string[]; skipped: string[] } {
  if (!markdown.trim()) throw new Error("没有可导入的教训");
  const result = importLessons(repo, markdown);
  if (!result.added.length && !result.skipped.length) throw new Error("Markdown 里没有 ## 标题");
  return result;
}

export interface DesignCheck {
  ok: boolean;
  problems: string[];
  packs: { slug: string; target: string; acceptance: { id: string; text: string }[]; missing: string[] }[];
}

export function designCheck(repo: string, ticketId?: string): DesignCheck {
  const all = loadDesignPacks(repo);
  let packs: DesignPack[] = all;
  if (ticketId) {
    const ticket = loadTicket(repo, ticketId);
    const wanted = designsForTicket(repo, ticket);
    packs = all.filter((pack) => wanted.some((item) => item.slug === pack.slug));
  }
  const problems = designProblems(packs);
  if (ticketId) {
    const ticket = loadTicket(repo, ticketId);
    const wanted = designsForTicket(repo, ticket);
    if (!wanted.length) problems.push(`${ticketId}: 没有引用设计包`);
    for (const design of wanted) {
      if (!all.some((pack) => pack.slug === design.slug)) problems.push(`${ticketId}: 找不到设计包 ${design.slug}`);
    }
    if (ticket.plan) {
      for (const design of wanted) {
        for (const item of design.acceptance) {
          const hit = ticket.plan.acceptance.some((check) => check.id === item.id || check.text.includes(item.text));
          if (!hit) problems.push(`${ticketId}: 计划未覆盖 ${design.slug} ${item.id}`);
        }
      }
    }
  }
  return {
    ok: problems.length === 0,
    problems,
    packs: packs.map((pack) => ({
      slug: pack.slug,
      target: pack.target,
      acceptance: pack.acceptance,
      missing: pack.missing,
    })),
  };
}
