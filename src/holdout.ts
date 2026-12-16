import fs from "node:fs";
import path from "node:path";
import { runnerDir } from "./config.ts";
import { ensureDir } from "./util.ts";

export function holdoutDir(repo: string): string {
  return path.join(runnerDir(repo), "holdout");
}

/** Acceptance test kept outside the implementer's worktree. The builder cannot see or edit this file. */
export function writeMoneyHoldout(repo: string, worktree: string): string {
  const dir = holdoutDir(repo);
  ensureDir(dir);
  const cents = path.join(worktree, "src", "money", "cents.ts");
  const file = path.join(dir, "split-uneven.holdout.test.ts");
  const source = `import { describe, expect, test } from "bun:test";
import { splitCents, sumCents } from ${JSON.stringify(cents)};

describe("holdout uneven splits", () => {
  test("1000 cents among 3 sums to 1000", () => {
    const shares = splitCents(1000, ["a", "b", "c"]);
    expect(sumCents(Object.values(shares))).toBe(1000);
  });
  test("shares differ by at most one cent", () => {
    const shares = Object.values(splitCents(101, ["a", "b", "c", "d", "e"]));
    expect(Math.max(...shares) - Math.min(...shares)).toBeLessThanOrEqual(1);
    expect(sumCents(shares)).toBe(101);
  });
});
`;
  fs.writeFileSync(file, source);
  return file;
}

export function touchesMoney(files: readonly string[]): boolean {
  return files.some((file) => file.startsWith("src/money/"));
}
