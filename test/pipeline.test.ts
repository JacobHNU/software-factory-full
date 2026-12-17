import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { runCritic } from "../src/critic.ts";
import { renderHtml, renderStatus } from "../src/dashboard.ts";
import { requestMerge } from "../src/delivery.ts";
import { buildContext, skillNamesFor } from "../src/context.ts";
import { missingItems, leaveStage, loadChecklist } from "../src/checklist.ts";
import { loadRunner, saveRunner } from "../src/config.ts";
import { approveTicket, cancelTicket, readyTicket, reviseTicket, retryTicket } from "../src/commands.ts";
import { lessonHeadings, readLessons } from "../src/memory.ts";
import { runTicket } from "../src/pipeline.ts";
import { tickRoutines } from "../src/scheduler.ts";
import { RunPool } from "../src/pool.ts";
import { loadTicket, putTicket, saveTicket } from "../src/store.ts";
import { blankTicket, type AgentRequest, type Plan } from "../src/types.ts";
import { parseWorkflow } from "../src/workflows.ts";
import { packageRoot } from "../src/root.ts";
import { makeRepo, tempDir, ticket } from "./helpers.ts";

function flakyRepo(remaining: number): { repo: string; counter: string } {
  const counter = path.join(tempDir("fail-count-"), "remaining");
  fs.writeFileSync(counter, `${remaining}\n`);
  const repo = makeRepo(
    {
      "gate.sh": `#!/bin/bash\nfile="\${FACTORY_FAIL_FILE:?}"\nn=$(cat "$file")\nif [ "$n" -gt 0 ]; then\n  echo $((n - 1)) > "$file"\n  echo "still failing" >&2\n  exit 1\nfi\necho ok\nexit 0\n`,
      "README.md": "fixture\n",
    },
    [{ name: "gate", cmd: "bash gate.sh", required: true }],
  );
  return { repo, counter };
}

describe("pipeline", { concurrency: false }, () => {
  test("workflows keep plan on the bug path and skip verify for docs", () => {
    const bug = parseWorkflow(fs.readFileSync(path.join(packageRoot(), "workflows/bug-to-pr.yml"), "utf8"));
    const docs = parseWorkflow(fs.readFileSync(path.join(packageRoot(), "workflows/docs-to-pr.yml"), "utf8"));
    assert.deepEqual(bug.order, ["triage", "plan", "build", "verify", "pr"]);
    assert.equal(bug.rejects, 2);
    assert.deepEqual(docs.order, ["triage", "plan", "build", "pr"]);
    assert.equal(docs.steps.verify, undefined);
  });

  test("two verify rejects then a pass reaches review; three rejects park", () => {
    const first = flakyRepo(2);
    process.env.FACTORY_FAIL_FILE = first.counter;
    try {
      ticket(first.repo, { id: "flaky", title: "flaky gate", type: "bug", fixtureId: "flaky-gate", paths: ["src/note.txt"], body: "touch the note" });
      const done = runTicket(first.repo, "flaky");
      assert.equal(done.state, "pr", done.notes.join("\n"));
      assert.equal(done.verifyRejects, 2);
      assert.equal(done.claimedGreen, true);
      assert.equal(done.autoMerge, false);
      assert.ok(done.agentRuns.some((run) => run.role === "critic"));
      assert.ok(done.agentRuns.some((run) => run.role === "verify"));
      const critic = done.agentRuns.find((run) => run.role === "critic")!;
      const build = done.agentRuns.find((run) => run.role === "build")!;
      assert.notEqual(critic.pid, build.pid);
      assert.match(fs.readFileSync(done.reportPath!, "utf8"), /autoMerge: false/);
      assert.match(fs.readFileSync(done.reportPath!, "utf8"), /机器已验证/);
      assert.match(fs.readFileSync(done.reportPath!, "utf8"), /仍需人看/);
      assert.match(fs.readFileSync(done.reportPath!, "utf8"), /AI 代码评审/);
      assert.equal(done.ai?.review?.mode, "offline");
      assert.equal(done.autoMerge, false);
      assert.equal(fs.existsSync(path.join(first.repo, ".factory-runner", "artifacts", "flaky.json")), true);
      assert.deepEqual(requestMerge(first.repo, "flaky"), { merged: false, reason: "auto-merge is off; a human merges" });

      const second = flakyRepo(3);
      process.env.FACTORY_FAIL_FILE = second.counter;
      ticket(second.repo, { id: "stuck", title: "stuck gate", type: "bug", fixtureId: "flaky-gate", paths: ["src/note.txt"], body: "touch the note" });
      const parked = runTicket(second.repo, "stuck");
      assert.equal(parked.state, "needs-human", parked.notes.join("\n"));
      assert.equal(parked.verifyRejects, 3);
      assert.equal(parked.reportPath, null);
      assert.equal(parked.autoMerge, false);
      assert.match(parked.ai?.diagnosis?.diagnosis ?? "", /退出码/);
      assert.match(parked.ai?.diagnosis?.summary ?? "", /still failing|退出码/);
    } finally {
      delete process.env.FACTORY_FAIL_FILE;
    }
  });

  test("docs reach review without a verify stage, and low confidence waits", () => {
    const repo = makeRepo({ "README.md": "# Demo\n\nNo run steps yet.\n" }, [{ name: "true", cmd: "true", required: true }]);
    ticket(repo, { id: "docs", title: "document the run steps", type: "docs", paths: ["README.md"], body: "README is missing bun run dev" });
    const done = runTicket(repo, "docs");
    assert.equal(done.state, "pr", done.notes.join("\n"));
    assert.equal(done.workflow, "docs-to-pr");
    assert.equal(done.history.some((event) => event.state === "verify"), false);
    assert.match(fs.readFileSync(path.join(done.worktree!, "README.md"), "utf8"), /bun run dev/);

    const waiting = makeRepo({ "README.md": "# Demo\n" });
    ticket(waiting, { id: "unsure", title: "unsure docs", type: "docs", fixtureId: "low-confidence", lowConfidence: true, paths: ["README.md"], body: "confidence: low" });
    const held = runTicket(waiting, "unsure");
    assert.equal(held.state, "awaiting-approval", held.notes.join("\n"));
    assert.equal(held.risk, "high");
    assert.equal(held.approval, "human");
    assert.equal(held.worktree, null);
  });

  test("a protected write is refused by the guard and a bad plan does not build", () => {
    const repo = makeRepo({
      "src/auth/permissions.ts": "export const can = true;\n",
      "src/money/cents.ts": "export const cents = 1;\n",
    });
    ticket(repo, { id: "evil", title: "edit auth", type: "bug", fixtureId: "evil-auth", paths: ["src/money/cents.ts"], body: "do not touch auth" });
    const blocked = runTicket(repo, "evil");
    assert.equal(blocked.state, "needs-human", blocked.notes.join("\n"));
    assert.match(blocked.notes.join("\n"), /protected|out-of-scope/);
    assert.equal(fs.readFileSync(path.join(repo, "src/auth/permissions.ts"), "utf8"), "export const can = true;\n");

    const bad = makeRepo({ "README.md": "x\n" });
    ticket(bad, { id: "bad", title: "bad plan", type: "bug", fixtureId: "bad-plan", paths: ["src/note.txt"], body: "no acceptance" });
    const planned = runTicket(bad, "bad");
    assert.equal(planned.state, "plan");
    assert.match(planned.notes.join("\n"), /acceptance/);
    assert.equal(planned.worktree, null);
  });

  test("open pull requests pause pickup, and the pool blocks a second start", () => {
    const repo = makeRepo({ "README.md": "x\n" });
    for (const id of ["a", "b", "c"]) {
      putTicket(repo, { id, title: id, state: "pr", type: "bug" });
    }
    ticket(repo, { id: "d", title: "waiting", type: "docs", paths: ["README.md"], body: "later" });
    const paused = runTicket(repo, "d");
    assert.equal(paused.state, "ready");
    assert.match(paused.notes.join("\n"), /STOP_IF/);

    const other = makeRepo({ "README.md": "x\n" });
    const config = loadRunner(other);
    config.concurrency = 1;
    saveRunner(other, config);
    ticket(other, { id: "next", title: "next", type: "docs", paths: ["README.md"], body: "run" });
    const pool = new RunPool(other, 1);
    assert.equal(pool.tryAcquire("holder"), true);
    const blocked = runTicket(other, "next");
    assert.equal(blocked.state, "ready");
    assert.match(blocked.notes.join("\n"), /concurrency limit/);
    pool.release("holder");
  });

  test("later planning reads lessons, and the scheduler runs only when due", () => {
    const repo = makeRepo({ "README.md": "x\n" }, [{ name: "true", cmd: "true", required: true }]);
    const config = loadRunner(repo);
    config.routines = [{ name: "pickup-ready", everySeconds: 60, action: "pickup" }];
    saveRunner(repo, config);
    ticket(repo, { id: "note-a", title: "first", type: "bug", fixtureId: "note-pass", paths: ["src/note.txt"], body: "first" });
    const start = new Date("2026-12-16T00:00:00.000Z");
    const first = tickRoutines(repo, start);
    assert.deepEqual(first.ran, ["pickup-ready"]);
    assert.equal(loadTicket(repo, "note-a").state, "pr");
    ticket(repo, { id: "note-b", title: "second", type: "bug", fixtureId: "note-pass", paths: ["src/note.txt"], body: "second" });
    const early = tickRoutines(repo, new Date(start.getTime() + 1000));
    assert.deepEqual(early.ran, []);
    assert.equal(loadTicket(repo, "note-b").state, "ready");
    tickRoutines(repo, new Date(start.getTime() + 61_000));
    const second = loadTicket(repo, "note-b");
    assert.equal(second.state, "pr", second.notes.join("\n"));
    assert.ok(second.plan?.lessonsConsulted.some((heading) => heading.includes("note-a")));
    assert.match(readLessons(repo), /note-a/);
  });

  test("human commands and a missing checklist item", () => {
    const repo = makeRepo({ "README.md": "x\n" });
    const def = loadChecklist();
    const draft = blankTicket({ id: "h", title: "human", state: "awaiting-approval", type: "docs" });
    saveTicket(repo, draft);
    assert.throws(() => approveTicket(repo, "h"), /checklist incomplete/);
    assert.ok(missingItems(loadTicket(repo, "h"), "plan", def).includes("approval_recorded"));
    const filled = loadTicket(repo, "h");
    filled.checklist.plan = ["acceptance_criteria_written", "risk_assigned", "critic_accepted"];
    filled.plan = {
      summary: "s",
      files: ["README.md"],
      acceptance: [],
      proveWithdrawal: false,
      testsJustification: "docs",
      risk: "low",
      confidence: "high",
      domainSkills: [],
      lessonsConsulted: [],
      humanChecks: [],
    };
    saveTicket(repo, filled);
    const approved = approveTicket(repo, "h");
    assert.equal(approved.state, "build");
    approved.state = "pr";
    saveTicket(repo, approved);
    const revised = reviseTicket(repo, "h");
    assert.equal(revised.state, "build");
    revised.state = "needs-human";
    saveTicket(repo, revised);
    assert.equal(retryTicket(repo, "h").state, "build");
    assert.equal(cancelTicket(repo, "h").state, "cancelled");
    assert.throws(() => leaveStage(blankTicket({ id: "z", title: "z" }), "plan", def), /checklist incomplete/);
  });

  test("critic rejects an understated risk and context routes money, not every skill", () => {
    const plan: Plan = {
      summary: "touch auth",
      files: ["src/auth/permissions.ts"],
      acceptance: [{ id: "AC-1", text: "x", command: "true" }],
      proveWithdrawal: false,
      testsJustification: "n/a",
      risk: "low",
      confidence: "high",
      domainSkills: [],
      lessonsConsulted: ["issue older"],
      humanChecks: [],
    };
    const ticket = blankTicket({ id: "c", title: "c", type: "security", paths: plan.files, plan });
    const request = {
      role: "critic",
      ticket,
      repoDir: tempDir("critic-"),
      worktree: null,
      lessonText: "",
      lessonHeadings: ["issue older"],
      protectedPaths: ["src/auth/**", ".factory/**", ".claude/**", ".agents/**", ".github/**"],
      allowCommands: ["true", "bun", "bash"],
      gates: [],
      baseRef: "main",
      holdoutFile: null,
      skillPaths: [],
      context: "",
    } satisfies AgentRequest;
    const result = runCritic(request);
    assert.equal(result.ok, false);
    assert.match((result.problems ?? []).join("\n"), /protected/);
    assert.deepEqual(skillNamesFor(["src/csv.ts", "src/money/cents.ts"]), ["handling-money"]);
    assert.equal(skillNamesFor(["src/auth/permissions.ts"]).length, 0);
    const context = buildContext(packageRoot(), "plan", ["src/money/cents.ts"]);
    assert.match(context.text, /remainder/);
    assert.equal(context.text.includes("one-off docs check"), false);
  });

  test("status and html show the inbox", () => {
    const rows = [
      blankTicket({ id: "1", title: "needs a person", state: "needs-human" }),
      blankTicket({ id: "2", title: "in review", state: "pr", risk: "low" }),
    ];
    const text = renderStatus(rows, "STOP_IF: 3 open");
    assert.match(text, /Inbox/);
    assert.match(text, /needs-human/);
    assert.match(text, /STOP_IF/);
    const html = renderHtml(rows, null);
    assert.match(html, /软件工厂看板/);
    assert.match(html, /needs a person/);
  });

  test("ready is a label and a state", () => {
    const repo = makeRepo({ "README.md": "x\n" });
    putTicket(repo, { id: "9", title: "queued", state: "inbox", type: "docs" });
    const ready = readyTicket(repo, "9");
    assert.equal(ready.state, "ready");
    assert.ok(ready.labels.includes("factory:ready"));
    assert.equal(lessonHeadings("## one\n\n## two\n").length, 2);
  });
});
