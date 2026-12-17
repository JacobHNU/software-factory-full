import fs from "node:fs";
import path from "node:path";
import type { DesignBrief, DesignTarget } from "./types.ts";
import { splitFrontmatter, yamlStrings, type Yaml } from "./yaml.ts";

export interface DesignContract {
  path: string;
  kind: "openapi" | "json-schema" | "sql" | "other";
  exists: boolean;
}

export interface DesignPack {
  slug: string;
  dir: string;
  specPath: string;
  target: DesignTarget;
  title: string;
  summary: string;
  rules: string[];
  acceptance: { id: string; text: string }[];
  api: string | null;
  schema: string | null;
  sql: string[];
  images: string[];
  prismRegion: string | null;
  goldenExamples: string[];
  contracts: DesignContract[];
  missing: string[];
}

const IMAGE_RE = /\.(png|jpe?g|webp|gif)$/i;

function asTarget(value: Yaml | undefined): DesignTarget {
  if (value === "backend" || value === "web" || value === "wpf") return value;
  return "unknown";
}

function asOptionalString(value: Yaml | undefined): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function repoRelative(repo: string, abs: string): string {
  return path.relative(repo, abs).replace(/\\/g, "/");
}

function resolveRef(repo: string, packDir: string, rel: string): { abs: string; repoRel: string; exists: boolean } {
  const cleaned = rel.replace(/\\/g, "/").replace(/^\.\//, "");
  const fromPack = path.resolve(packDir, cleaned);
  if (fs.existsSync(fromPack)) return { abs: fromPack, repoRel: repoRelative(repo, fromPack), exists: true };
  const fromRepo = path.resolve(repo, cleaned);
  if (fs.existsSync(fromRepo)) return { abs: fromRepo, repoRel: repoRelative(repo, fromRepo), exists: true };
  const preferred = cleaned.startsWith("docs/") ? fromRepo : fromPack;
  return { abs: preferred, repoRel: repoRelative(repo, preferred), exists: false };
}

function walkFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(abs, out);
    else if (entry.isFile()) out.push(abs);
  }
  return out;
}

function contractKind(file: string, text: string): DesignContract["kind"] {
  if (file.endsWith(".sql")) return "sql";
  if (/^\s*openapi\s*:/m.test(text) || /"openapi"\s*:/.test(text)) return "openapi";
  if (/\$schema|"type"\s*:/.test(text) && file.endsWith(".json")) return "json-schema";
  if (file.endsWith(".json")) return "json-schema";
  return "other";
}

function sectionsOf(body: string): { heading: string; text: string }[] {
  const chunks = body.split(/\n(?=##\s+)/);
  const sections: { heading: string; text: string }[] = [];
  for (const chunk of chunks) {
    const lines = chunk.split(/\r?\n/);
    const first = lines[0] ?? "";
    if (!first.startsWith("## ")) continue;
    sections.push({ heading: first.replace(/^##\s+/, "").trim(), text: lines.slice(1).join("\n").trim() });
  }
  return sections;
}

function headingMatches(heading: string, pattern: RegExp): boolean {
  return pattern.test(heading);
}

function bullets(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.match(/^\s*[-*]\s+(.+)$/)?.[1]?.trim() ?? "")
    .filter(Boolean);
}

function acceptanceItems(text: string): { id: string; text: string }[] {
  const items: { id: string; text: string }[] = [];
  let generated = 0;
  for (const line of text.split(/\r?\n/)) {
    const raw = line.match(/^\s*[-*]\s+(.+)$/)?.[1]?.trim();
    if (!raw) continue;
    const labeled = raw.match(/^(?:\[)?([A-Za-z][A-Za-z0-9_-]*)(?:\])?\s*[:：.]\s+(.+)$/);
    if (labeled && /\d/.test(labeled[1]!)) {
      items.push({ id: labeled[1]!, text: labeled[2]!.trim() });
      continue;
    }
    generated += 1;
    items.push({ id: `AC-${generated}`, text: raw });
  }
  return items;
}

function clip(text: string, max = 360): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  return `${flat.slice(0, max - 1)}…`;
}

export function parseDesignPack(repo: string, slug: string, specPath: string): DesignPack {
  const raw = fs.readFileSync(specPath, "utf8");
  const { data, body } = splitFrontmatter(raw);
  const packDir = path.dirname(specPath);
  const sections = sectionsOf(body);
  const title = body.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? slug;
  const goal = sections.filter((section) => headingMatches(section.heading, /业务目标|范围|business|scope/i));
  const rulesSection = sections.filter((section) => headingMatches(section.heading, /规则|边界|rules|edge/i));
  const acceptanceSection = sections.filter((section) => headingMatches(section.heading, /验收|acceptance/i));
  const summary = clip(goal.map((section) => section.text).join(" ") || body);
  const rules = rulesSection.flatMap((section) => bullets(section.text)).slice(0, 12);
  const acceptance = acceptanceSection.flatMap((section) => acceptanceItems(section.text));
  const apiRef = asOptionalString(data.api);
  const schemaRef = asOptionalString(data.schema);
  const imageRefs = yamlStrings(data.images);
  const sqlRefs = yamlStrings(data.sql);
  const goldenExamples = yamlStrings(data.golden_examples);
  const prismRegion = asOptionalString(data.prism_region);
  const referenced = new Map<string, DesignContract>();
  const remember = (rel: string, fallback: DesignContract["kind"]): void => {
    const resolved = resolveRef(repo, packDir, rel);
    let kind = fallback;
    if (resolved.exists && fallback === "other") {
      kind = contractKind(resolved.abs, fs.readFileSync(resolved.abs, "utf8"));
    }
    referenced.set(resolved.repoRel, { path: resolved.repoRel, kind, exists: resolved.exists });
  };
  if (apiRef) remember(apiRef, "openapi");
  if (schemaRef) remember(schemaRef, "json-schema");
  for (const sql of sqlRefs) remember(sql, "sql");
  for (const file of walkFiles(packDir)) {
    const rel = repoRelative(repo, file);
    if (rel === repoRelative(repo, specPath)) continue;
    if (IMAGE_RE.test(file)) continue;
    if (/\.(ya?ml|json|sql)$/i.test(file)) {
      const text = fs.readFileSync(file, "utf8");
      referenced.set(rel, { path: rel, kind: contractKind(file, text), exists: true });
    }
  }
  const imageSet = new Set<string>();
  for (const image of imageRefs) imageSet.add(resolveRef(repo, packDir, image).repoRel);
  for (const file of walkFiles(packDir)) {
    if (IMAGE_RE.test(file)) imageSet.add(repoRelative(repo, file));
  }
  const images = [...imageSet];
  const missing = [
    ...[...referenced.values()].filter((item) => !item.exists).map((item) => item.path),
    ...images.filter((image) => !fs.existsSync(path.join(repo, image))),
  ];
  return {
    slug,
    dir: repoRelative(repo, packDir),
    specPath: repoRelative(repo, specPath),
    target: asTarget(data.target),
    title,
    summary,
    rules,
    acceptance,
    api: apiRef ? resolveRef(repo, packDir, apiRef).repoRel : null,
    schema: schemaRef ? resolveRef(repo, packDir, schemaRef).repoRel : null,
    sql: sqlRefs.map((rel) => resolveRef(repo, packDir, rel).repoRel),
    images,
    prismRegion,
    goldenExamples,
    contracts: [...referenced.values()],
    missing,
  };
}

export function loadDesignPacks(repo: string): DesignPack[] {
  const root = path.join(repo, "docs", "designs");
  if (!fs.existsSync(root)) return [];
  const packs: DesignPack[] = [];
  for (const name of fs.readdirSync(root).sort()) {
    const spec = path.join(root, name, "spec.md");
    if (fs.existsSync(spec)) packs.push(parseDesignPack(repo, name, spec));
  }
  return packs;
}

export function toDesignBrief(pack: DesignPack): DesignBrief {
  return {
    slug: pack.slug,
    target: pack.target,
    summary: pack.summary,
    acceptance: pack.acceptance.map((item) => ({ ...item })),
    images: [...pack.images],
    contracts: pack.contracts.map((item) => item.path),
    prismRegion: pack.prismRegion,
  };
}

function slugFromRef(ref: string): string | null {
  const cleaned = ref.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/$/, "");
  const fromDocs = cleaned.match(/(?:^|\/)docs\/designs\/([^/]+)/);
  if (fromDocs) return fromDocs[1]!;
  if (cleaned.endsWith("/spec.md")) return path.posix.basename(path.posix.dirname(cleaned));
  if (!cleaned.includes("/")) return cleaned;
  return null;
}

export function designRefsFromText(input: { body?: string; designPack?: string | null; designDocs?: readonly string[] }): string[] {
  const refs: string[] = [];
  const push = (value: string | null | undefined): void => {
    const text = value?.trim();
    if (!text || refs.includes(text)) return;
    refs.push(text);
  };
  push(input.designPack);
  for (const doc of input.designDocs ?? []) push(doc);
  for (const match of (input.body ?? "").matchAll(/^(?:design(?:pack|docs)?|设计(?:包|文档)?)\s*[:：]\s*(\S+)/gim)) {
    push(match[1]);
  }
  return refs;
}

export function designsForRefs(repo: string, refs: readonly string[]): DesignPack[] {
  const packs = loadDesignPacks(repo);
  const chosen: DesignPack[] = [];
  for (const ref of refs) {
    const slug = slugFromRef(ref);
    const found = packs.find((pack) => pack.slug === slug || pack.specPath === ref.replace(/\\/g, "/") || pack.dir === ref.replace(/\\/g, "/"));
    if (found && !chosen.some((pack) => pack.slug === found.slug)) chosen.push(found);
  }
  return chosen;
}

export function designsForTicket(repo: string, ticket: { body?: string; designPack?: string | null; designDocs?: readonly string[] }): DesignBrief[] {
  return designsForRefs(repo, designRefsFromText(ticket)).map(toDesignBrief);
}

export function designContextBlock(packs: readonly DesignPack[]): string {
  if (!packs.length) return "";
  return packs
    .map((pack) => {
      const acceptance = pack.acceptance.map((item) => `- ${item.id}: ${item.text}`).join("\n") || "- （没有写成条目）";
      const images = pack.images.join(", ") || "（无）";
      const contracts = pack.contracts.map((item) => `${item.path}${item.exists ? "" : "（缺失）"}`).join(", ") || "（无）";
      const rules = pack.rules.slice(0, 6).map((rule) => `- ${rule}`).join("\n");
      return [
        `# Design pack: ${pack.slug} (${pack.target})`,
        pack.title,
        pack.summary,
        rules ? `规则：\n${rules}` : "",
        `验收：\n${acceptance}`,
        `图片：${images}`,
        `契约：${contracts}`,
        pack.prismRegion ? `Prism 区域：${pack.prismRegion}` : "",
        pack.goldenExamples.length ? `Golden example：${pack.goldenExamples.join(", ")}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n\n");
}

export function uncoveredDesignItems(
  designs: readonly { slug: string; acceptance: readonly { id: string; text: string }[] }[],
  acceptance: readonly { id: string; text: string }[],
): string[] {
  const problems: string[] = [];
  for (const design of designs) {
    for (const item of design.acceptance) {
      const hit = acceptance.some((check) => check.id === item.id || check.text.includes(item.text));
      if (!hit) problems.push(`${design.slug} ${item.id}: ${item.text}`);
    }
  }
  return problems;
}

export function designProblems(packs: readonly DesignPack[]): string[] {
  const problems: string[] = [];
  for (const pack of packs) {
    if (!pack.acceptance.length) problems.push(`${pack.slug}: 没有可验证的验收条目`);
    if (pack.target === "unknown") problems.push(`${pack.slug}: target 必须是 backend、web 或 wpf`);
    for (const missing of pack.missing) problems.push(`${pack.slug}: 缺少 ${missing}`);
  }
  return problems;
}
