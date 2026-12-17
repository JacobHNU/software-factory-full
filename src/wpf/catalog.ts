import fs from "node:fs";
import path from "node:path";

export interface UnionResEntry {
  key: string;
  type: string;
  targetType: string | null;
  source: string;
}

export interface UnionResCatalog {
  version: 1;
  generatedAt: string;
  entries: UnionResEntry[];
}

const SKIP = new Set(["bin", "obj", "node_modules", ".git", ".factory-runner", "dist", "out"]);

function walkXaml(dir: string, rel: string, files: string[]): void {
  if (files.length > 4000 || !fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || SKIP.has(entry.name)) continue;
    const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walkXaml(abs, nextRel, files);
    else if (entry.isFile() && entry.name.endsWith(".xaml")) files.push(nextRel.replace(/\\/g, "/"));
  }
}

export function isResourceDictionaryPath(rel: string, text: string): boolean {
  const norm = rel.replace(/\\/g, "/");
  if (/(^|\/)(UnionRes|Themes|Resources)\//.test(norm)) return true;
  return /<ResourceDictionary\b/.test(text);
}

function localName(tag: string): string {
  const name = tag.includes(":") ? tag.slice(tag.lastIndexOf(":") + 1) : tag;
  return name.trim();
}

function attributes(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([:\w.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  for (const match of source.matchAll(re)) {
    attrs[match[1]!] = match[3] ?? match[4] ?? "";
  }
  return attrs;
}

function startTags(text: string): { name: string; attrs: string; line: number }[] {
  const tags: { name: string; attrs: string; line: number }[] = [];
  let i = 0;
  let line = 1;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "\n") {
      line++;
      i++;
      continue;
    }
    if (ch !== "<") {
      i++;
      continue;
    }
    const next = text[i + 1];
    if (next === "/" || next === "!" || next === "?") {
      i++;
      continue;
    }
    const startLine = line;
    let j = i + 1;
    let quote: '"' | "'" | null = null;
    while (j < text.length) {
      const cur = text[j]!;
      if (cur === "\n") line++;
      if (quote) {
        if (cur === quote) quote = null;
      } else if (cur === '"' || cur === "'") quote = cur;
      else if (cur === ">") break;
      j++;
    }
    const raw = text.slice(i + 1, j);
    const name = raw.match(/^([:\w.-]+)/)?.[1] ?? "";
    if (name) tags.push({ name, attrs: raw.slice(name.length), line: startLine });
    i = j + 1;
  }
  return tags;
}

export function extractUnionResCatalog(repo: string, now = new Date().toISOString()): UnionResCatalog {
  const files: string[] = [];
  walkXaml(repo, "", files);
  const entries: UnionResEntry[] = [];
  const seen = new Set<string>();
  for (const rel of files.sort()) {
    const text = fs.readFileSync(path.join(repo, rel), "utf8");
    if (!isResourceDictionaryPath(rel, text)) continue;
    for (const tag of startTags(text)) {
      const attrs = attributes(tag.attrs);
      const key = attrs["x:Key"];
      if (!key) continue;
      const id = `${rel}\0${key}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const target = attrs.TargetType || attrs.DataType || null;
      entries.push({
        key,
        type: localName(tag.name),
        targetType: target ? target.replace(/^\{x:Type\s+/, "").replace(/\}$/, "").trim() : null,
        source: rel,
      });
    }
  }
  entries.sort((a, b) => a.source.localeCompare(b.source) || a.key.localeCompare(b.key));
  return { version: 1, generatedAt: now, entries };
}

export function readCatalog(file: string): UnionResCatalog {
  const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as UnionResCatalog;
  return {
    version: 1,
    generatedAt: parsed.generatedAt ?? "",
    entries: Array.isArray(parsed.entries) ? parsed.entries : [],
  };
}

export function resolveCatalog(repo: string, catalogPath?: string): UnionResCatalog {
  if (catalogPath) {
    const abs = path.resolve(catalogPath);
    if (!fs.existsSync(abs)) throw new Error(`catalog not found: ${abs}`);
    return readCatalog(abs);
  }
  const candidates = [
    path.join(repo, "unionres-catalog.json"),
    path.join(repo, ".factory-runner", "unionres-catalog.json"),
  ];
  for (const file of candidates) {
    if (fs.existsSync(file)) return readCatalog(file);
  }
  return extractUnionResCatalog(repo);
}
