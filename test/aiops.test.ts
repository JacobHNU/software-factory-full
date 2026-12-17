import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { adviseTicket, analyzeAlert, acceptPostmortemLesson, createTicketFromAnalysis, writePostmortem } from "../src/aiops.ts";
import { loadArtifact, recordBuildArtifact } from "../src/artifacts.ts";
import { requestMerge } from "../src/delivery.ts";
import { git, gitCommit } from "../src/exec.ts";
import { readLessons } from "../src/memory.ts";
import { injectFault } from "../src/observe.ts";
import { listTraces, loadLlmConfig, publicLlmConfig, saveLlmConfig, testLlmConnection } from "../src/llm/provider.ts";
import { activeSha, approveRelease, createRelease, deployRelease, rollbackEnvironment, stopHealthServers } from "../src/release.ts";
import { loadTicket } from "../src/store.ts";
import { startUiServer, type UiServer } from "../src/ui/server.ts";
import { makeRepo, ticket } from "./helpers.ts";
import type { Plan, Ticket } from "../src/types.ts";

function plan(): Plan {
  return {
    summary: "ship the readme",
    files: ["README.md"],
    acceptance: [],
    proveWithdrawal: false,
    testsJustification: "the gate is the proof",
    risk: "low",
    confidence: "high",
    domainSkills: [],
    lessonsConsulted: [],
    humanChecks: ["read the diff"],
  };
}

function reviewed(repo: string, id: string, sha: string): Ticket {
  return ticket(repo, {
    id,
    title: `ship ${id}`,
    state: "pr",
    type: "docs",
    paths: ["README.md"],
    branch: `factory/issue-${id}`,
    worktree: repo,
    plan: plan(),
    verified: [{ kind: "gate", name: "gates", command: "true", exitCode: 0, ok: true, required: true }],
  });
  void sha;
}

function commitOnBranch(repo: string, branch: string, files: Record<string, string>): string {
  const current = git(repo, ["rev-parse", "--abbrev-ref", "HEAD"]).stdout.trim();
  if (current !== "main") {
    const back = git(repo, ["checkout", "main"]);
    assert.equal(back.exitCode, 0, back.stderr);
  }
  const created = git(repo, ["checkout", "-b", branch]);
  assert.equal(created.exitCode, 0, created.stderr);
  for (const [name, content] of Object.entries(files)) {
    const abs = path.join(repo, name);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  const committed = gitCommit(repo, `factory ${branch}`, Object.keys(files));
  assert.equal(committed.exitCode, 0, committed.stderr);
  return git(repo, ["rev-parse", "HEAD"]).stdout.trim();
}

function startMockModel(): Promise<{ url: string; hits: string; close: () => void }> {
  const hits = path.join(os.tmpdir(), `factory-llm-hits-${process.pid}-${Date.now()}`);
  const script = `
    import http from "node:http";
    import fs from "node:fs";
    const server = http.createServer((req, res) => {
      fs.appendFileSync(process.env.HIT_FILE, (req.headers.authorization ?? "") + "\\n");
      req.on("data", () => {});
      req.on("end", () => {
        const content = JSON.stringify({ summary: "live-model-saw-the-ticket", impact: "README", confidence: "high", files: ["README.md"], changePlan: ["记录运行步骤"] });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content } }] }));
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      process.stdout.write(String(address && typeof address === "object" ? address.port : 0));
    });
  `;
  const child: ChildProcess = spawn(process.execPath, ["--input-type=module", "-e", script], {
    env: { ...process.env, HIT_FILE: hits, NODE_NO_WARNINGS: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  return new Promise((resolve, reject) => {
    let port = "";
    const timer = setTimeout(() => reject(new Error("mock model did not start")), 5000);
    child.stdout?.on("data", (chunk: Buffer) => {
      port += chunk.toString("utf8");
      if (/^\d+$/.test(port.trim())) {
        clearTimeout(timer);
        resolve({
          url: `http://127.0.0.1:${port.trim()}/v1`,
          hits,
          close: () => child.kill(),
        });
      }
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

describe("devops and aiops", () => {
  test("artifacts record the real diff, dependency delta, and protected paths", () => {
    const repo = makeRepo({
      "README.md": "# Demo\n",
      "package.json": `${JSON.stringify({ dependencies: { hono: "3.12.12" } }, null, 2)}\n`,
      "src/auth/tokens.ts": "export const token = 1;\n",
    });
    const sha = commitOnBranch(repo, "factory/issue-9", {
      "README.md": "# Demo\n\nbun run dev\n",
      "package.json": `${JSON.stringify({ dependencies: { hono: "4.0.0" } }, null, 2)}\n`,
    });
    const shipped = reviewed(repo, "9", sha);
    const artifact = recordBuildArtifact(repo, shipped);
    assert.equal(artifact.head, sha);
    assert.match(artifact.diffStat, /README.md/);
    assert.ok(artifact.files.some((file) => file.path === "README.md"));
    assert.equal(artifact.packageJsonChanged, true);
    assert.deepEqual(artifact.dependencies, [{ name: "hono", from: "3.12.12", to: "4.0.0" }]);
    assert.equal(artifact.security.clean, true);
    assert.equal(artifact.security.checks[0]?.exitCode, 0);

    commitOnBranch(repo, "factory/issue-auth", { "src/auth/tokens.ts": "export const token = 2;\n" });
    const blocked = reviewed(repo, "auth", "");
    blocked.worktree = repo;
    const unsafe = recordBuildArtifact(repo, blocked);
    assert.equal(unsafe.security.clean, false);
    assert.ok(unsafe.security.protectedPathHits.some((hit) => hit.path === "src/auth/tokens.ts"));
    assert.throws(() => createRelease(repo, "auth", "staging"), /安全扫描/);
  });

  test("staging deploys and rolls back; production stays dark until a person approves", async () => {
    const repo = makeRepo({ "README.md": "# Demo\n", "package.json": "{}\n" });
    const firstSha = commitOnBranch(repo, "factory/issue-a", { "README.md": "# Demo\n\nfirst\n" });
    const first = reviewed(repo, "a", firstSha);
    recordBuildArtifact(repo, first);
    const secondSha = commitOnBranch(repo, "factory/issue-b", { "README.md": "# Demo\n\nsecond\n" });
    const second = reviewed(repo, "b", secondSha);
    second.worktree = repo;
    recordBuildArtifact(repo, second);
    try {
      const stagingA = createRelease(repo, "a", "staging");
      assert.equal(stagingA.status, "ready");
      const deployedA = await deployRelease(repo, stagingA.id);
      assert.equal(deployedA.health?.ok, true);
      assert.equal(deployedA.health?.statusCode, 200);
      assert.ok((deployedA.health?.latencyMs ?? 1) >= 0);
      const bodyA = await fetch(deployedA.health?.url ?? "");
      assert.match(await bodyA.text(), new RegExp(firstSha));
      const stagingB = createRelease(repo, "b", "staging");
      const deployedB = await deployRelease(repo, stagingB.id);
      assert.equal(activeSha(repo, "staging"), secondSha);
      assert.match((await (await fetch(deployedB.health?.url ?? "")).text()), new RegExp(secondSha));
      const rolled = await rollbackEnvironment(repo, "staging");
      assert.equal(rolled.sha, firstSha);
      assert.equal(activeSha(repo, "staging"), firstSha);
      assert.match(fs.readFileSync(path.join(repo, ".factory-runner", "releases", "audit.jsonl"), "utf8"), /"action":"rollback"/);

      const production = createRelease(repo, "b", "production");
      assert.equal(production.status, "pending-approval");
      await assert.rejects(() => deployRelease(repo, production.id), /人工批准/);
      assert.equal(activeSha(repo, "production"), null);
      assert.throws(() => approveRelease(repo, production.id, "llm"), /人工批准人/);
      const approved = approveRelease(repo, production.id, "Ada");
      assert.equal(approved.approvedBy, "Ada");
      assert.equal(approved.status, "approved");
      const live = await deployRelease(repo, production.id);
      assert.equal(live.health?.ok, true);
      assert.equal(activeSha(repo, "production"), secondSha);
      assert.deepEqual(requestMerge(repo, "b"), { merged: false, reason: "auto-merge is off; a human merges" });
      assert.equal(loadTicket(repo, "b").autoMerge, false);
    } finally {
      await stopHealthServers(repo);
    }
  });

  test("offline advice reads exit codes, and a protected suggestion never becomes the plan", () => {
    const repo = makeRepo({ "src/auth/tokens.ts": "export const token = 1;\n", "README.md": "x\n" });
    const stuck = ticket(repo, {
      id: "stuck",
      title: "gate failed",
      state: "needs-human",
      type: "bug",
      verifyRejects: 3,
      verified: [{ kind: "gate", name: "gates", command: "bash gate.sh", exitCode: 1, ok: false, required: true, detail: "still failing" }],
    });
    adviseTicket(repo, stuck, "diagnosis");
    assert.equal(stuck.state, "needs-human");
    assert.equal(stuck.verifyRejects, 3);
    assert.equal(stuck.autoMerge, false);
    assert.equal(stuck.ai?.diagnosis?.mode, "offline");
    assert.match(stuck.ai?.diagnosis?.diagnosis ?? "", /退出码 1/);
    assert.match(stuck.ai?.diagnosis?.diagnosis ?? "", /still failing/);

    const refused = ticket(repo, {
      id: "auth",
      title: "edit auth",
      state: "refused",
      type: "security",
      approval: "refused",
      paths: ["src/auth/tokens.ts"],
      body: "change auth permissions",
    });
    adviseTicket(repo, refused, "plan");
    assert.equal(refused.state, "refused");
    assert.equal(refused.approval, "refused");
    assert.equal(refused.plan, null);
    assert.equal(refused.ai?.plan?.blocked, true);
    assert.match(refused.ai?.plan?.blockReason ?? "", /protected/);
  });

  test("an alert becomes a root-cause note, then a human-confirmed inbox ticket and a lesson", () => {
    const repo = makeRepo({ "README.md": "x\n" });
    const alert = injectFault(repo, "staging", "cents-precision");
    const report = analyzeAlert(repo, alert.id);
    assert.equal(report.mode, "offline");
    assert.match(report.rootCause, /1000|少 1 分|余数/);
    assert.equal(report.suggestedPaths[0], "src/money/cents.ts");
    const created = createTicketFromAnalysis(repo, report.id);
    assert.equal(created.created, true);
    assert.equal(created.ticket.state, "inbox");
    assert.equal(created.ticket.autoMerge, false);
    assert.deepEqual(created.ticket.paths, ["src/money/cents.ts"]);
    assert.match(created.ticket.body, /splitCents/);
    assert.equal(createTicketFromAnalysis(repo, report.id).created, false);
    const postmortem = writePostmortem(repo, "alert", alert.id);
    const accepted = acceptPostmortemLesson(repo, postmortem.id);
    assert.equal(accepted.appended, true);
    assert.match(readLessons(repo), /1000 分给 3 人/);
    assert.equal(acceptPostmortemLesson(repo, postmortem.id).appended, false);
    assert.equal(loadTicket(repo, created.ticket.id).state, "inbox");
  });

  test("a configured endpoint is called, and the public config never returns the key", async () => {
    const repo = makeRepo({ "README.md": "x\n" });
    const offline = await testLlmConnection(repo, {});
    assert.equal(offline.mode, "offline");
    assert.match(offline.message, /未发起网络请求/);
    const server = await startMockModel();
    try {
      const secret = "sk-live-demo-9f3a";
      saveLlmConfig(repo, { enabled: true, baseUrl: server.url, model: "demo-model", apiKey: secret, temperature: 0 });
      const pub = publicLlmConfig(repo);
      assert.equal(pub.mode, "live");
      assert.equal(pub.modeLabel, "真实 LLM 模式（demo-model）");
      assert.equal(pub.hasApiKey, true);
      assert.equal(pub.keyHint, "····9f3a");
      assert.equal(JSON.stringify(pub).includes(secret), false);
      const stored = fs.readFileSync(path.join(repo, ".factory-runner", "llm-config.json"), "utf8");
      assert.match(stored, new RegExp(secret));
      assert.equal(git(repo, ["status", "--porcelain"]).stdout.includes("llm-config"), false);
      const item = ticket(repo, { id: "docs", title: "document the run steps", type: "docs", paths: ["README.md"], body: "README is missing bun run dev" });
      adviseTicket(repo, item, "triage");
      assert.equal(item.ai?.triage?.mode, "live");
      assert.match(item.ai?.triage?.summary ?? "", /live-model-saw-the-ticket/);
      assert.equal(item.autoMerge, false);
      assert.match(fs.readFileSync(server.hits, "utf8"), /Bearer sk-live-demo-9f3a/);
      const traces = listTraces(repo);
      assert.equal(traces[0]?.mode, "live");
      assert.equal(traces[0]?.status, "ok");
      assert.equal(JSON.stringify(traces).includes(secret), false);
      assert.equal(loadLlmConfig(repo).apiKey, secret);
      const probed = await testLlmConnection(repo, {});
      assert.equal(probed.ok, true);
      assert.equal(probed.mode, "live");
    } finally {
      await server.close();
    }
  });

  test("the ui api exposes deploy, drill, and redacted model config", async () => {
    const repo = makeRepo({ "README.md": "# Demo\n" });
    const sha = commitOnBranch(repo, "factory/issue-ui", { "README.md": "# Demo\n\nui\n" });
    const item = reviewed(repo, "ui", sha);
    recordBuildArtifact(repo, item);
    const ui = await startUiServer({ repo, host: "127.0.0.1", port: 0 });
    try {
      const snap = await call(ui, "GET", "/api/snapshot");
      assert.equal(snap.status, 200);
      assert.match(snap.json.platform.llm.modeLabel, /离线演示模式/);
      assert.equal(snap.json.platform.artifacts[0].head, sha);
      const saved = await call(ui, "POST", "/api/llm/config", { enabled: false, apiKey: "sk-live-demo-9f3a", model: "demo-model", baseUrl: "https://example.invalid/v1" });
      assert.equal(saved.json.llm.apiKey, undefined);
      assert.equal(JSON.stringify(saved.json).includes("sk-live-demo-9f3a"), false);
      assert.match(saved.json.llm.modeLabel, /离线演示模式/);
      const ping = await call(ui, "POST", "/api/llm/test", {});
      assert.match(ping.json.message, /未发起网络请求/);
      const staged = await call(ui, "POST", "/api/releases", { ticketId: "ui", environment: "staging", deploy: true });
      assert.equal(staged.status, 200);
      assert.equal(staged.json.release.health.ok, true);
      const again = await call(ui, "POST", "/api/releases", { ticketId: "ui", environment: "staging", deploy: true });
      assert.equal(again.status, 200);
      const rolled = await call(ui, "POST", "/api/environments/staging/rollback", {});
      assert.equal(rolled.status, 200);
      assert.match(rolled.json.message, /回滚/);
      const prod = await call(ui, "POST", "/api/releases", { ticketId: "ui", environment: "production" });
      assert.equal(prod.json.release.status, "pending-approval");
      const denied = await call(ui, "POST", `/api/releases/${prod.json.release.id}/deploy`, {});
      assert.equal(denied.status, 400);
      assert.match(denied.json.error, /人工批准/);
      const injected = await call(ui, "POST", "/api/observe/inject", { kind: "csv-format", environment: "staging" });
      const analyzed = await call(ui, "POST", `/api/observe/alerts/${injected.json.alert.id}/analyze`, {});
      const opened = await call(ui, "POST", `/api/aiops/analyses/${analyzed.json.analysis.id}/ticket`, {});
      const born = opened.json.snapshot.tickets.find((entry: { id: string }) => entry.id === opened.json.ticketId);
      assert.equal(born.state, "inbox");
      assert.equal(born.autoMerge, false);
      assert.equal(loadArtifact(repo, "ui")?.head, sha);
    } finally {
      await ui.close();
    }
  });
});

async function call(ui: UiServer, method: string, pathname: string, body?: unknown): Promise<{ status: number; json: Record<string, any> }> {
  const response = await fetch(`http://127.0.0.1:${ui.port}${pathname}`, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await response.json() as Record<string, any>;
  return { status: response.status, json };
}
