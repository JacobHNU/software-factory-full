import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { requestMerge } from "./delivery.ts";
import { initRepo } from "./init.ts";
import { importIssues } from "./issues.ts";
import { readLessons } from "./memory.ts";
import { runTicket } from "./pipeline.ts";
import { packageRoot } from "./root.ts";
import { readyTicket } from "./commands.ts";
import { loadTicket } from "./store.ts";
import { runCommand } from "./exec.ts";
import { ensureBaselineCommit } from "./worktree.ts";

function run(cmd: string, cwd: string): string {
  const result = runCommand(cmd, cwd);
  return `$ ${cmd}\nexit ${result.exitCode}\n${result.stdout}${result.stderr}`.trimEnd();
}

function copySplitbill(source: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "factory-demo-"));
  fs.cpSync(source, dir, { recursive: true, filter: (item) => !item.includes(`${path.sep}node_modules${path.sep}`) && !item.endsWith(`${path.sep}.git`) });
  return dir;
}

export function runDemo(source = path.join(packageRoot(), "examples", "splitbill")): string {
  const lines: string[] = [];
  const repo = copySplitbill(source);
  lines.push(`demo repo: ${repo}`);
  ensureBaselineCommit(repo);
  const install = spawnSync("bun", ["install", "--frozen-lockfile"], { cwd: repo, encoding: "utf8" });
  if (install.status !== 0) throw new Error(install.stderr || "bun install failed");
  lines.push(run("git rev-parse --short HEAD", repo));
  lines.push(run("bun test", repo));
  lines.push(run("bun .claude/skills/handling-money/scripts/check-cents.ts", repo));
  lines.push(run("bun run src/cli.ts export goa-trip", repo));
  initRepo(repo);
  importIssues(repo);
  for (const id of ["03", "02", "05", "06"]) {
    readyTicket(repo, id);
    const ticket = runTicket(repo, id);
    lines.push(
      [
        `issue ${id}: state=${ticket.state} risk=${ticket.risk ?? "-"} approval=${ticket.approval ?? "-"}`,
        `  rejects=${ticket.verifyRejects} port=${ticket.port ?? "-"} workflow=${ticket.workflow ?? "-"}`,
        `  notes: ${ticket.notes.slice(-3).join(" | ")}`,
      ].join("\n"),
    );
    if (ticket.reportPath && fs.existsSync(ticket.reportPath)) {
      lines.push(fs.readFileSync(ticket.reportPath, "utf8"));
    }
  }
  const fixed = loadTicket(repo, "02");
  if (fixed.worktree) {
    lines.push("check-cents on the issue 02 worktree (fix applied):");
    lines.push(run("bun .claude/skills/handling-money/scripts/check-cents.ts", fixed.worktree));
    lines.push("check-cents on main (baseline, fix withdrawn from this checkout):");
    lines.push(run("bun .claude/skills/handling-money/scripts/check-cents.ts", repo));
  }
  const csv = loadTicket(repo, "03");
  if (csv.worktree) {
    lines.push("CSV export on the issue 03 worktree:");
    lines.push(run("bun run src/cli.ts export goa-trip", csv.worktree));
  }
  lines.push(`merge issue 03: ${JSON.stringify(requestMerge(repo, "03"))}`);
  lines.push("lessons:");
  lines.push(readLessons(repo));
  return lines.join("\n\n");
}
