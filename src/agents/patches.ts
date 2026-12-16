/** Deterministic edits for the seeded splitbill defects. A model agent would replace this file. */

export function fixCsv(source: string): string {
  let next = source.replace(/\$\{r\.amountCents\}/g, "${formatCents(r.amountCents)}");
  if (!/import\s*\{[^}]*\bformatCents\b/.test(next)) {
    const anchor = 'import type { Database } from "bun:sqlite";\n';
    if (next.includes(anchor)) {
      next = next.replace(anchor, `${anchor}import { formatCents } from "./money/cents.ts";\n`);
    } else {
      next = `import { formatCents } from "./money/cents.ts";\n${next}`;
    }
  }
  return next;
}

export function fixSplit(source: string): string {
  if (source.includes("i < remainder")) return source;
  const start = source.indexOf("export function splitCents");
  if (start < 0) throw new Error("splitCents not found");
  const brace = source.indexOf("{", start);
  let depth = 0;
  let end = -1;
  for (let i = brace; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end < 0) throw new Error("splitCents is not closed");
  const replacement = `export function splitCents(totalCents: number, memberIds: string[]): Record<string, number> {
  if (memberIds.length === 0) {
    throw new Error("cannot split among zero members");
  }
  const n = memberIds.length;
  const base = Math.floor(totalCents / n);
  const remainder = totalCents - base * n;
  const shares: Record<string, number> = {};
  memberIds.forEach((id, i) => {
    shares[id] = base + (i < remainder ? 1 : 0);
  });
  return shares;
}`;
  return source.slice(0, start) + replacement + source.slice(end + 1);
}

export function ensureRunSection(readme: string): string {
  if (readme.includes("bun run dev")) return readme;
  return `${readme.trimEnd()}

## Run it

- \`bun install\`
- \`bun run dev\` serves http://localhost:3200
- CLI example: \`bun run src/cli.ts groups\`
`;
}
