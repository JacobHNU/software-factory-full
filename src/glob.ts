import path from "node:path";

export function normalizeSlashes(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\.\//, "");
}

/** Match a repo-relative path against a glob. `**` crosses directories; `*` does not. */
export function globMatch(rel: string, pattern: string): boolean {
  const normalized = normalizeSlashes(rel);
  const pat = normalizeSlashes(pattern);
  if (pat.endsWith("/**")) {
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
