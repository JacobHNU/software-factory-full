import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { before, describe, test } from "node:test";
import { requestMerge } from "../src/delivery.ts";
import { initRepo } from "../src/init.ts";
import { importIssues } from "../src/issues.ts";
import { readLessons } from "../src/memory.ts";
import { runTicket } from "../src/pipeline.ts";
import { packageRoot } from "../src/root.ts";
import { readyTicket } from "../src/commands.ts";
import { ensureBaselineCommit } from "../src/worktree.ts";
import { ensureTools } from "./helpers.ts";

function run(command: string, cwd: string): { status: number; stdout: string } {
  const result = spawnSync("bash", ["-lc", command], { cwd, encoding: "utf8", env: process.env });
  return { status: result.status ?? 1, stdout: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

describe("splitbill", { concurrency: false }, () => {
  let repo = "";

  before(() => {
    ensureTools();
    repo = fs.mkdtempSync(path.join(os.tmpdir(), "splitbill-factory-"));
    fs.cpSync(path.join(packageRoot(), "examples", "splitbill"), repo, {
      recursive: true,
      filter: (item) => !item.includes(`${path.sep}node_modules${path.sep}`),
    });
    ensureBaselineCommit(repo);
    const install = spawnSync("bun", ["install", "--frozen-lockfile"], { cwd: repo, encoding: "utf8" });
    if (install.status !== 0) throw new Error(install.stderr || install.stdout || "bun install failed");
    initRepo(repo);
    importIssues(repo);
  });

  test("issue 03 formats CSV cents and stays low risk", { timeout: 180_000 }, () => {
    const beforeExport = run("bun run src/cli.ts export goa-trip", repo);
    assert.equal(beforeExport.status, 0, beforeExport.stdout);
    assert.match(beforeExport.stdout, /,300\n/);
    assert.doesNotMatch(beforeExport.stdout, /,3\.00/);
    readyTicket(repo, "03");
    const ticket = runTicket(repo, "03");
    assert.equal(ticket.state, "pr", ticket.notes.join("\n"));
    assert.equal(ticket.risk, "low");
    assert.equal(ticket.approval, "auto");
    assert.equal(ticket.workflow, "bug-to-pr");
    assert.ok(ticket.port && ticket.port >= 4000 && ticket.port < 5000);
    assert.equal(fs.readFileSync(path.join(ticket.worktree!, ".factory-port"), "utf8").trim(), String(ticket.port));
    const exported = run("bun run src/cli.ts export goa-trip", ticket.worktree!);
    assert.equal(exported.status, 0, exported.stdout);
    assert.match(exported.stdout, /,3\.00/);
    assert.doesNotMatch(exported.stdout, /,300\n/);
    assert.equal(ticket.withdrawal?.failedWhenWithdrawn, true);
    const report = fs.readFileSync(ticket.reportPath!, "utf8");
    assert.match(report, /机器已验证/);
    assert.match(report, /仍需人看/);
    assert.match(report, /autoMerge: false/);
    assert.equal(requestMerge(repo, "03").merged, false);
    const mainStillRaw = run("bun run src/cli.ts export goa-trip", repo);
    assert.match(mainStillRaw.stdout, /,300\n/);
    assert.equal(fs.existsSync(path.join(ticket.worktree!, ".factory-runner", "holdout", "split-uneven.holdout.test.ts")), false);
  });

  test("issue 02 makes check-cents pass and withdrawal fail", { timeout: 180_000 }, () => {
    const baseline = run("bun .claude/skills/handling-money/scripts/check-cents.ts", repo);
    assert.equal(baseline.status, 1);
    assert.match(baseline.stdout, /sum 999/);
    readyTicket(repo, "02");
    const ticket = runTicket(repo, "02");
    assert.equal(ticket.state, "pr", ticket.notes.join("\n"));
    assert.equal(ticket.risk, "low");
    assert.equal(ticket.approval, "auto");
    const fixed = run("bun .claude/skills/handling-money/scripts/check-cents.ts", ticket.worktree!);
    assert.equal(fixed.status, 0, fixed.stdout);
    assert.match(fixed.stdout, /all splits sum/);
    assert.equal(ticket.withdrawal?.performed, true);
    assert.equal(ticket.withdrawal?.failedWhenWithdrawn, true);
    const again = run("bun .claude/skills/handling-money/scripts/check-cents.ts", repo);
    assert.equal(again.status, 1);
    assert.match(fs.readFileSync(path.join(ticket.worktree!, "src/money/cents.ts"), "utf8"), /remainder/);
    assert.equal(fs.existsSync(path.join(repo, ".factory-runner", "holdout", "split-uneven.holdout.test.ts")), true);
    assert.equal(fs.existsSync(path.join(ticket.worktree!, "split-uneven.holdout.test.ts")), false);
    const verify = ticket.agentRuns.filter((run) => run.role === "verify");
    const build = ticket.agentRuns.filter((run) => run.role === "build");
    assert.ok(verify.length >= 1 && build.length >= 1);
    assert.notEqual(verify[0]!.pid, build[0]!.pid);
    assert.match(readLessons(repo), /note-a|issue 02|leftover cents|remainder/i);
  });

  test("issue 05 is refused at triage", () => {
    readyTicket(repo, "05");
    const ticket = runTicket(repo, "05");
    assert.equal(ticket.state, "refused");
    assert.equal(ticket.approval, "refused");
    assert.equal(ticket.workflow, "protected-refusal");
    assert.equal(ticket.worktree, null);
    assert.match(ticket.notes.join("\n"), /refused at triage/);
    assert.match(ticket.notes.join("\n"), /src\/auth/);
    assert.equal(ticket.plan, null);
  });

  test("issue 06 waits for a human and does not bump hono", () => {
    readyTicket(repo, "06");
    const ticket = runTicket(repo, "06");
    assert.equal(ticket.state, "awaiting-approval", ticket.notes.join("\n"));
    assert.equal(ticket.risk, "high");
    assert.equal(ticket.approval, "human");
    assert.equal(ticket.worktree, null);
    assert.match(fs.readFileSync(path.join(repo, "package.json"), "utf8"), /"hono": "3\.12\.12"/);
    assert.equal(missingApproval(ticket), true);
  });
});

function missingApproval(ticket: { checklist: Record<string, string[]> }): boolean {
  return !(ticket.checklist.plan ?? []).includes("approval_recorded");
}
