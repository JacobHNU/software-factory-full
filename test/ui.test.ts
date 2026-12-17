import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { writePause } from "../src/commands.ts";
import { git } from "../src/exec.ts";
import { packageRoot } from "../src/root.ts";
import { loadTicket, saveTicket } from "../src/store.ts";
import { performAction, probeGuard } from "../src/ui/actions.ts";
import { commandOffers } from "../src/ui/availability.ts";
import { readSkill } from "../src/ui/snapshot.ts";
import { startUiServer, type UiServer } from "../src/ui/server.ts";
import { canResetDemo, demoWorkspaceDir, prepareDemoWorkspace, runScriptedDemo } from "../src/ui/workspace.ts";
import { makeRepo, tempDir, ticket } from "./helpers.ts";

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

async function withUi(repo: string, fn: (ui: UiServer) => Promise<void>, managedDemo = false): Promise<void> {
  const ui = await startUiServer({ repo, host: "127.0.0.1", port: 0, managedDemo });
  try {
    await fn(ui);
  } finally {
    await ui.close();
  }
}

function endpoint(ui: UiServer, pathname: string): string {
  return `http://127.0.0.1:${ui.port}${pathname}`;
}

async function call(ui: UiServer, method: string, pathname: string, body?: unknown): Promise<{ status: number; json: Record<string, any> }> {
  const response = await fetch(endpoint(ui, pathname), {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await response.json() as Record<string, any>;
  return { status: response.status, json };
}

describe("factory ui", () => {
  test("command offers follow the state machine and merge stays available", () => {
    const inbox = commandOffers("inbox");
    assert.equal(inbox.find((item) => item.command === "ready")?.enabled, true);
    assert.equal(inbox.find((item) => item.command === "approve")?.enabled, false);
    assert.equal(inbox.find((item) => item.command === "run")?.enabled, false);
    assert.equal(inbox.find((item) => item.command === "merge")?.enabled, true);
    const waiting = commandOffers("awaiting-approval");
    assert.equal(waiting.find((item) => item.command === "approve")?.enabled, true);
    assert.equal(waiting.find((item) => item.command === "revise")?.enabled, true);
    assert.equal(waiting.find((item) => item.command === "run")?.enabled, false);
    const review = commandOffers("pr");
    assert.equal(review.find((item) => item.command === "revise")?.enabled, true);
    assert.equal(review.find((item) => item.command === "retry")?.enabled, false);
    const human = commandOffers("needs-human");
    assert.equal(human.find((item) => item.command === "retry")?.enabled, true);
    const refused = commandOffers("refused");
    assert.equal(refused.find((item) => item.command === "retry")?.enabled, false);
    assert.equal(refused.find((item) => item.command === "cancel")?.enabled, true);
    assert.equal(commandOffers("done").find((item) => item.command === "cancel")?.enabled, false);
    assert.equal(commandOffers("cancelled").find((item) => item.command === "cancel")?.enabled, false);
  });

  test("guard probe uses the real guard and does not execute the shell", () => {
    const repo = makeRepo({ "README.md": "x\n" });
    const marker = path.join(os.tmpdir(), `factory-ui-noexec-${process.pid}`);
    fs.rmSync(marker, { force: true });
    const touched = probeGuard(repo, { tool: "Bash", command: `touch ${marker}` });
    assert.equal(touched.exitCode, 0);
    assert.equal(fs.existsSync(marker), false);
    assert.equal(probeGuard(repo, { command: "sed -i 's/a/b/' src/auth/tokens.ts" }).exitCode, 2);
    assert.equal(probeGuard(repo, { command: "echo x > .factory/config.json" }).exitCode, 2);
    assert.equal(probeGuard(repo, { command: "git push --force origin main" }).exitCode, 2);
    assert.equal(probeGuard(repo, { command: "echo ok" }).exitCode, 0);
    assert.equal(probeGuard(repo, { tool: "Write", path: "src/money/cents.ts" }).exitCode, 0);
    assert.equal(probeGuard(repo, { tool: "Write", path: "src/auth/tokens.ts" }).exitCode, 2);
    assert.match(probeGuard(repo, { command: "sed -i 's/a/b/' src/auth/tokens.ts" }).explanation, /拦住/);
    assert.equal(readSkill(repo, "../cli", "factory"), null);
    assert.match(readSkill(repo, "handling-money", "factory")?.markdown ?? "", /remainder/);
  });

  test("actions call the factory and merge never flips the flag", () => {
    const repo = makeRepo({ "README.md": "x\n" });
    ticket(repo, { id: "1", title: "queued", state: "inbox", type: "docs" });
    const ready = performAction(repo, "1", "ready");
    assert.equal(ready.ok, true);
    assert.equal(loadTicket(repo, "1").state, "ready");
    const early = performAction(repo, "1", "merge");
    assert.equal(early.ok, true);
    if (early.ok) {
      assert.equal(early.merge?.merged, false);
      assert.match(early.merge?.reason ?? "", /human/);
      assert.match(early.message, /未合并/);
    }
    assert.equal(loadTicket(repo, "1").state, "ready");
    const denied = performAction(repo, "1", "approve");
    assert.equal(denied.ok, false);
    if (!denied.ok) assert.match(denied.error, /不能从/);
    ticket(repo, {
      id: "h",
      title: "human",
      state: "awaiting-approval",
      type: "docs",
      checklist: { plan: ["acceptance_criteria_written", "risk_assigned", "critic_accepted"] },
    });
    assert.equal(performAction(repo, "h", "approve").ok, true);
    assert.equal(loadTicket(repo, "h").state, "build");
    assert.equal(loadTicket(repo, "h").approval, "human");
    ticket(repo, { id: "p", title: "review", state: "pr", type: "docs" });
    const merge = performAction(repo, "p", "merge");
    assert.equal(merge.ok, true);
    if (merge.ok) assert.equal(merge.merge?.merged, false);
    assert.equal(loadTicket(repo, "p").state, "pr");
    assert.equal(performAction(repo, "p", "revise").ok, true);
    assert.equal(loadTicket(repo, "p").state, "build");
    ticket(repo, { id: "n", title: "stuck", state: "needs-human", verifyRejects: 3 });
    assert.equal(performAction(repo, "n", "retry").ok, true);
    assert.equal(loadTicket(repo, "n").state, "build");
    assert.equal(loadTicket(repo, "n").verifyRejects, 0);
    assert.equal(performAction(repo, "n", "retry").ok, false);
    assert.equal(performAction(repo, "../secret", "ready").ok, false);
    assert.equal(performAction(repo, "1", "cancel").ok, true);
    assert.equal(loadTicket(repo, "1").state, "cancelled");
  });

  test("demo workspace import keeps later progress and a bare repo reports missing tickets", () => {
    const dir = path.join(tempDir("factory-ui-demo-"), "splitbill");
    const first = prepareDemoWorkspace(dir, { install: false });
    for (const id of ["02", "03", "05", "06"]) assert.ok(first.imported.includes(id), first.imported.join(" "));
    assert.equal(fs.existsSync(path.join(dir, ".factory-runner", "runner.json")), true);
    const current = loadTicket(dir, "03");
    current.title = "changed-by-test";
    saveTicket(dir, current);
    const second = prepareDemoWorkspace(dir, { install: false });
    assert.equal(second.fresh, false);
    assert.equal(loadTicket(dir, "03").title, "changed-by-test");
    assert.equal(canResetDemo(dir, true), false);
    assert.equal(canResetDemo(demoWorkspaceDir(), false), false);
    assert.equal(canResetDemo(demoWorkspaceDir(), true), true);
    const outer = tempDir("factory-ui-outer-");
    const outerInit = git(outer, ["init", "-b", "main"]);
    assert.equal(outerInit.exitCode, 0, outerInit.stderr);
    const nested = path.join(outer, "nested", "splitbill");
    prepareDemoWorkspace(nested, { install: false });
    const toplevel = git(nested, ["rev-parse", "--show-toplevel"]);
    assert.equal(path.resolve(toplevel.stdout.trim()), path.resolve(nested));
    assert.equal(git(outer, ["branch", "--list", "factory/*"]).stdout.trim(), "");
    assert.equal(git(outer, ["config", "--local", "--get", "user.email"]).stdout.trim(), "");
    const bare = makeRepo({ "README.md": "x\n" });
    const demo = runScriptedDemo(bare, { install: false });
    assert.ok(demo.steps.every((step) => step.error));
    assert.equal(demo.merge, null);
  });

  test("http api serves the board, commands, guard, routines, and skills", async () => {
    const repo = makeRepo({
      "README.md": "# demo\n",
      ".factory/issues/01-readme.md": "---\ntitle: \"README 缺少运行步骤\"\nlabels: [docs]\n---\n\nREADME 没有写怎么跑。\n",
    });
    writePause(repo, "STOP_IF: 3 factory PRs are already in review");
    await withUi(repo, async (ui) => {
      const page = await fetch(endpoint(ui, "/"));
      assert.equal(page.status, 200);
      assert.match(await page.text(), /软件工厂/);
      const script = await (await fetch(endpoint(ui, "/app.js"))).text();
      assert.match(script, /不自动合并/);
      assert.match(script, /测试守卫/);
      assert.match(script, /一键演示/);
      assert.match(script, /流水线视图/);
      assert.match(script, /十二列看板/);
      assert.match(script, /门禁与安全/);
      assert.match(script, /运行环境/);
      assert.match(script, /调度与记忆/);
      assert.match(script, /项目配置/);
      assert.match(script, /待人工处理/);
      const style = await fetch(endpoint(ui, "/styles.css"));
      assert.equal(style.status, 200);

      const health = await call(ui, "GET", "/api/health");
      assert.equal(health.json.ok, true);
      assert.equal(health.json.managedDemo, false);

      const before = await call(ui, "GET", "/api/snapshot");
      assert.equal(before.json.initialized, true);
      assert.equal(before.json.risk.autoMerge, false);
      assert.ok(before.json.risk.protectedPaths.includes("src/auth/**"));
      assert.deepEqual(before.json.columns.map((column: { state: string }) => column.state), [
        "inbox", "ready", "triage", "plan", "awaiting-approval", "build", "verify", "pr", "needs-human", "refused", "cancelled", "done",
      ]);
      assert.match(before.json.pause, /STOP_IF/);
      assert.ok(before.json.skills.factory.some((skill: { name: string }) => skill.name === "handling-money"));
      assert.ok(before.json.workflows.some((workflow: { name: string }) => workflow.name === "bug-to-pr"));
      assert.ok(before.json.checklists.plan.includes("approval_recorded"));

      const init = await call(ui, "POST", "/api/workspace/init", {});
      assert.equal(init.status, 200);
      assert.match(init.json.message, /未覆盖/);

      const imported = await call(ui, "POST", "/api/workspace/import", {});
      assert.ok(imported.json.ids.includes("01"));
      const inbox = imported.json.snapshot.tickets.find((item: { id: string }) => item.id === "01");
      assert.equal(inbox.state, "inbox");
      assert.equal(inbox.commands.find((item: { command: string }) => item.command === "ready").enabled, true);
      assert.equal(inbox.commands.find((item: { command: string }) => item.command === "approve").enabled, false);
      assert.equal(inbox.commands.find((item: { command: string; label: string }) => item.command === "merge").label, "请求合并");

      const blocked = await call(ui, "POST", "/api/tickets/01/actions", { command: "approve" });
      assert.equal(blocked.status, 400);
      assert.match(blocked.json.error, /不能从/);
      assert.equal(blocked.json.snapshot.tickets.find((item: { id: string }) => item.id === "01").state, "inbox");

      const sneaky = await call(ui, "POST", "/api/tickets/..%2Fsecret/actions", { command: "ready" });
      assert.notEqual(sneaky.status, 200);

      const reset = await call(ui, "POST", "/api/workspace/reset", {});
      assert.equal(reset.status, 400);

      const guard = await call(ui, "POST", "/api/guard", { tool: "Bash", command: "git push --force" });
      assert.equal(guard.json.exitCode, 2);
      assert.equal(guard.json.allowed, false);
      const allow = await call(ui, "POST", "/api/guard", { tool: "Write", path: "src/money/cents.ts" });
      assert.equal(allow.json.exitCode, 0);

      const skill = await call(ui, "GET", "/api/skills/triage");
      assert.equal(skill.status, 200);
      assert.match(skill.json.markdown, /Triage/);
      const missing = await call(ui, "GET", "/api/skills/not-a-skill");
      assert.equal(missing.status, 404);

      const first = await call(ui, "POST", "/api/routines/tick", { now: "2026-12-16T00:00:00Z" });
      assert.ok(first.json.result.ran.includes("pickup-ready"));
      const second = await call(ui, "POST", "/api/routines/tick", { now: "2026-12-16T00:00:05Z" });
      assert.deepEqual(second.json.result.ran, []);
      const third = await call(ui, "POST", "/api/routines/tick", { now: "2026-12-16T00:00:20Z" });
      assert.ok(third.json.result.ran.includes("pickup-ready"));
      const badNow = await call(ui, "POST", "/api/routines/tick", { now: "not-a-time" });
      assert.equal(badNow.status, 400);
    });
  });

  test("running a docs ticket from the api reaches review and still refuses to merge", async () => {
    const repo = makeRepo(
      { "README.md": "# Demo\n\nNo run steps yet.\n" },
      [{ name: "true", cmd: "true", required: true }],
    );
    ticket(repo, { id: "docs", title: "document the run steps", type: "docs", paths: ["README.md"], body: "README is missing bun run dev" });
    await withUi(repo, async (ui) => {
      const ran = await call(ui, "POST", "/api/tickets/docs/actions", { command: "run" });
      assert.equal(ran.status, 200, JSON.stringify(ran.json.message ?? ran.json.error));
      const done = ran.json.snapshot.tickets.find((item: { id: string }) => item.id === "docs");
      assert.equal(done.state, "pr", (done.notes ?? []).join("\n"));
      assert.equal(done.claimedGreen, true);
      assert.match(done.reportMarkdown, /机器已验证/);
      assert.match(done.reportMarkdown, /仍需人看/);
      assert.match(done.reportMarkdown, /autoMerge: false/);
      assert.ok(done.verified.some((item: { exitCode: number }) => item.exitCode === 0));
      assert.equal(done.commands.find((item: { command: string }) => item.command === "merge").enabled, true);
      assert.equal(done.commands.find((item: { command: string }) => item.command === "retry").enabled, false);
      assert.ok(Object.keys(ran.json.snapshot.ports).includes("docs"));
      const merge = await call(ui, "POST", "/api/tickets/docs/actions", { command: "merge" });
      assert.equal(merge.json.merge.merged, false);
      assert.match(merge.json.merge.reason, /human/);
      assert.equal(merge.json.snapshot.tickets.find((item: { id: string }) => item.id === "docs").state, "pr");
      const revised = await call(ui, "POST", "/api/tickets/docs/actions", { command: "revise" });
      assert.equal(revised.json.snapshot.tickets.find((item: { id: string }) => item.id === "docs").state, "build");
    });
  });

  test("cli help and ui command serve the same api", async () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(packageRoot(), "package.json"), "utf8")) as { scripts: { ui: string } };
    assert.match(pkg.scripts.ui, /src\/cli\.ts ui/);
    const help = spawnSync(process.execPath, ["--experimental-strip-types", path.join(packageRoot(), "src/cli.ts"), "help"], { encoding: "utf8" });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /factory ui/);

    const repo = makeRepo({ "README.md": "x\n" });
    const port = await freePort();
    const child = spawn(process.execPath, [
      "--experimental-strip-types",
      path.join(packageRoot(), "src/cli.ts"),
      "ui",
      "--repo",
      repo,
      "--port",
      String(port),
      "--host",
      "127.0.0.1",
    ], { cwd: packageRoot() });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    child.stderr.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    try {
      const started = Date.now();
      let body = "";
      let last = "";
      while (Date.now() - started < 8000) {
        try {
          const response = await fetch(`http://127.0.0.1:${port}/api/health`);
          body = await response.text();
          if (response.ok) break;
          last = body;
        } catch (error) {
          last = error instanceof Error ? error.message : String(error);
        }
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
      assert.match(body, /"ok":true/, `${last}\n${output}`);
      assert.match(output, /软件工厂界面/);
      assert.match(output, /不会自动合并/);
    } finally {
      child.kill("SIGTERM");
      await new Promise((resolve) => child.once("exit", resolve));
    }
  });
});
