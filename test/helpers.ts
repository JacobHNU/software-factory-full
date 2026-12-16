import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { initRepo } from "../src/init.ts";
import { packageRoot } from "../src/root.ts";
import { putTicket } from "../src/store.ts";
import type { GateSpec, Ticket } from "../src/types.ts";
import { ensureBaselineCommit } from "../src/worktree.ts";

export function ensureTools(): void {
  const bun = path.join(process.env.HOME ?? "", ".bun", "bin");
  if (!process.env.PATH?.split(path.delimiter).includes(bun)) {
    process.env.PATH = `${bun}${path.delimiter}${process.env.PATH ?? ""}`;
  }
}

export function tempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function makeRepo(files: Record<string, string>, gates?: GateSpec[]): string {
  const dir = tempDir("factory-repo-");
  for (const [name, content] of Object.entries(files)) {
    const abs = path.join(dir, name);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
    if (name.endsWith(".sh")) fs.chmodSync(abs, 0o755);
  }
  ensureBaselineCommit(dir);
  initRepo(dir, gates ? { gates } : {});
  return dir;
}

export function ticket(repo: string, partial: Partial<Ticket> & { id: string }): Ticket {
  return putTicket(repo, { state: "ready", labels: ["factory:ready"], ...partial });
}

export function factoryBin(): string {
  return path.join(packageRoot(), "bin", "factory");
}

export function runNode(args: string[], cwd = packageRoot()): { status: number; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, args, { cwd, encoding: "utf8" });
  return { status: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}
