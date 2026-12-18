import path from "node:path";

export function normalizeSlashes(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\.\//, "");
}

function matchOne(normalized: string, pat: string): boolean {
  if (pat.endsWith("/**") && !pat.slice(0, -3).includes("*")) {
    const prefix = pat.slice(0, -3);
    return normalized === prefix || normalized.startsWith(prefix + "/");
  }
  const rx =
    "^" +
    pat
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*/g, "\u0000")
      .replace(/\*/g, "[^/]*")
      .replace(/\u0000/g, ".*") +
    "$";
  return new RegExp(rx).test(normalized);
}

/** Match a repo-relative path against a glob. `**` crosses directories, including the root; `*` does not. */
export function globMatch(rel: string, pattern: string): boolean {
  const normalized = normalizeSlashes(rel);
  const pat = normalizeSlashes(pattern);
  if (matchOne(normalized, pat)) return true;
  if (pat.startsWith("**/")) return matchOne(normalized, pat.slice(3));
  return false;
}

/** Expand a single `{a,b}` group. Patterns without braces are returned unchanged. */
export function expandBraces(pattern: string): string[] {
  const match = /\{([^{}]+)\}/.exec(pattern);
  if (!match || match.index === undefined) return [pattern];
  const options = match[1]!.split(",").map((part) => part.trim()).filter(Boolean);
  const out: string[] = [];
  for (const option of options) {
    const next = pattern.slice(0, match.index) + option + pattern.slice(match.index + match[0].length);
    out.push(...expandBraces(next));
  }
  return out.length ? out : [pattern];
}

export function matchesAny(rel: string, globs: readonly string[]): string | null {
  for (const g of globs) {
    if (globMatch(rel, g)) return g;
  }
  return null;
}

export function toRepoRelative(projectDir: string, raw: string): { rel: string; escaped: boolean; abs: string } {
  let p = raw.trim();
  if ((p.startsWith("'") && p.endsWith("'")) || (p.startsWith('"') && p.endsWith('"'))) {
    p = p.slice(1, -1);
  }
  if (!p) return { rel: "", escaped: false, abs: "" };
  const abs = path.resolve(projectDir, p);
  const rel = path.relative(projectDir, abs);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    return { rel: abs, escaped: true, abs };
  }
  return { rel: normalizeSlashes(rel), escaped: false, abs };
}
