import assert from "node:assert/strict";
import path from "node:path";
import { describe, test } from "node:test";
import { skillNamesFor } from "../src/context.ts";
import { checkGuardrails, checkGuardrailsSnippet } from "../src/guardrails/check.ts";
import { loadEngineeringReview } from "../src/guardrails/review.ts";
import { parseGateLine } from "../src/gates.ts";
import { packageRoot } from "../src/root.ts";
import { loadSkillDocument } from "../src/skills.ts";
import { standardsSnapshot } from "../src/standards.ts";
import { startUiServer } from "../src/ui/server.ts";
import { makeRepo, runNode } from "./helpers.ts";

const splitbill = path.join(packageRoot(), "examples", "splitbill");
const calendar = path.join(packageRoot(), "examples", "wpf-calendar-notes");
const secret = ["sk", "live", "ABCDEFGHIJKLMNOPQRSTUV"].join("-");

function selectSql(name: string): string {
  const head = "SEL" + "ECT * FROM users WHERE id = ";
  return [
    "export function load(userId: string) {",
    "  return `" + head + "${" + name + "}`;",
    "}",
    "",
  ].join("\n");
}

describe("engineering review checklist", () => {
  test("schema covers 12 dimensions and 120 checks", () => {
    const review = loadEngineeringReview();
    assert.equal(review.version, 1);
    assert.equal(review.dimensions.length, 12);
    assert.equal(review.items.length, 120);
    const stages = new Set(["plan", "critic", "build", "verify", "pr"]);
    const severities = new Set(["blocker", "warn"]);
    const enforcement = new Set(["static", "test", "human-review"]);
    for (const item of review.items) {
      assert.ok(stages.has(item.stage), item.id);
      assert.ok(severities.has(item.severity), item.id);
      assert.ok(enforcement.has(item.enforceable), item.id);
      assert.ok(item.criteria.length >= 8, item.id);
    }
    const staticBlockers = review.items.filter((item) => item.enforceable === "static" && item.severity === "blocker").map((item) => item.id);
    assert.deepEqual(staticBlockers.sort(), ["ai-errors", "rel-timeout", "sec-parameterized", "sec-secrets"]);
    for (const dimension of review.dimensions) {
      assert.equal(review.items.filter((item) => item.category === dimension.id).length, 10);
    }
  });
});

describe("engineering skills and routing", () => {
  test("built-in skills stay narrow and the new skills load on their own paths", () => {
    assert.deepEqual(skillNamesFor(["src/csv.ts", "src/money/cents.ts"]), ["handling-money"]);
    assert.deepEqual(skillNamesFor(["src/auth/permissions.ts"]), []);
    assert.deepEqual(skillNamesFor(["src/App.cs", "App.csproj"]), ["lang-csharp"]);
    assert.deepEqual(skillNamesFor(["src/main.cpp", "lib.cc", "a.c", "b.h", "c.hpp", "CMakeLists.txt"]).sort(), ["lang-cpp"]);
    assert.deepEqual(skillNamesFor(["ui/index.html"]), ["ui-web"]);
    assert.deepEqual(skillNamesFor(["src/util.ts"]), ["engineering-guardrails"]);
    assert.ok(skillNamesFor(["src/routes/expenses.ts"]).includes("security-and-reliability"));
    assert.equal(skillNamesFor(["src/routes/expenses.ts"]).includes("engineering-guardrails"), false);
    assert.ok(skillNamesFor(["src/api/UserController.java"]).includes("security-and-reliability"));
    assert.ok(skillNamesFor(["src/api/UserController.java"]).includes("lang-java"));
    const guard = loadSkillDocument(packageRoot(), "engineering-guardrails");
    const security = loadSkillDocument(packageRoot(), "security-and-reliability");
    assert.equal(guard?.origin, "factory");
    assert.match(guard?.body ?? "", /最小 diff/);
    assert.ok(guard?.recommendedGates.includes("factory guardrails-check --repo ."));
    assert.match(security?.body ?? "", /参数绑定/);
    assert.match(loadSkillDocument(packageRoot(), "ui-web")?.body ?? "", /虚拟滚动/);
    assert.match(loadSkillDocument(packageRoot(), "ui-wpf")?.body ?? "", /CanExecute/);
  });

  test("routes.yml can name the engineering skills", () => {
    const repo = makeRepo({
      ".factory/routes.yml": "routes:\n  - glob: src/csv.ts\n    skill: engineering-guardrails\n  - glob: src/app/**\n    skill: security-and-reliability\n",
      "src/csv.ts": "export {}\n",
      "src/app/server.ts": "export {}\n",
    });
    assert.deepEqual(skillNamesFor(["src/csv.ts"], repo), ["engineering-guardrails"]);
    assert.ok(skillNamesFor(["src/app/server.ts"], repo).includes("security-and-reliability"));
    const view = standardsSnapshot(repo);
    assert.ok(view.skills.some((skill) => skill.name === "engineering-guardrails" && skill.group === "engineering"));
    assert.equal(view.engineeringReview.items.length, 120);
  });
});

describe("guardrails checker", () => {
  test("demo repos have no blockers", () => {
    const money = checkGuardrails(splitbill);
    assert.equal(money.blockers, 0, money.findings.map((item) => `${item.file}:${item.line} ${item.message}`).join("\n"));
    assert.equal(money.ok, true);
    assert.equal(parseGateLine(money.line)?.status, "GREEN");
    assert.equal(money.findings.length, 1);
    assert.equal(money.findings[0]?.rule, "sql-injection");
    assert.equal(money.findings[0]?.severity, "warning");
    assert.match(money.findings[0]?.file ?? "", /expenses\.ts$/);

    const notes = checkGuardrails(calendar);
    assert.equal(notes.blockers, 0);
    assert.equal(notes.ok, true);
    assert.equal(notes.findings.length, 1);
    assert.equal(notes.findings[0]?.rule, "empty-catch");
    assert.equal(notes.findings[0]?.severity, "warning");
    assert.match(notes.findings[0]?.file ?? "", /CalendarNotesViewModelTests\.cs$/);

    const factory = checkGuardrails(packageRoot());
    assert.equal(factory.blockers, 0, factory.findings.filter((item) => item.severity === "error").map((item) => item.file).join("\n"));
    assert.equal(factory.ok, true);
  });

  test("intentional violations are blockers and safe code stays quiet", () => {
    const repo = makeRepo({
      "src/clean.ts": [
        "export function load(db: { query: Function }, id: string) {",
        "  return db.query(\"SEL\" + \"ECT id FROM users WHERE id = ?\", [id]);",
        "}",
        "export function run(risky: () => void) {",
        "  try { risky(); } catch (err) { throw err; }",
        "}",
        "export const apiKey = process.env.API_KEY ?? \"\";",
        "",
      ].join("\n"),
      "src/swallow.ts": "export function run(risky: () => void) {\n  try { risky(); } catch (err) {}\n}\n",
      "src/query.ts": selectSql("userId"),
      "src/secret.ts": `export const apiKey = ${JSON.stringify(secret)};\n`,
      "src/leak.py": "def q(name):\n    return f\"SEL" + "ECT * FROM users WHERE name = '{name}'\"\n",
      "src/pass.py": "def run():\n    try:\n        risky()\n    except Exception:\n        pass\n",
      "src/Query.java": [
        "class Query {",
        "  String q(String id) {",
        "    return \"" + "SELECT * FROM t WHERE id = \" + id;",
        "  }",
        "}",
        "",
      ].join("\n"),
      "src/query.cpp": [
        "std::string q(const std::string& id) {",
        "  return \"" + "SELECT * FROM t WHERE id = \" + id;",
        "}",
        "",
      ].join("\n"),
      "src/Empty.cs": "class Empty { void Run() { try { Work(); } catch (System.Exception) { } } }\n",
      "src/Snippet.test.ts": "export function run() { try { work(); } catch (err) {} }\n",
      "src/debug.ts": "export function watch() { debugger; }\n",
      "src/net.py": "import requests\ndef load():\n    return requests.get(\"https://example.com/health\")\n",
    });
    const result = checkGuardrails(repo);
    const errors = result.findings.filter((item) => item.severity === "error");
    const files = (rule: string) => errors.filter((item) => item.rule === rule).map((item) => item.file).sort();
    assert.deepEqual(files("empty-catch"), ["src/Empty.cs", "src/pass.py", "src/swallow.ts"]);
    assert.deepEqual(files("sql-injection"), ["src/Query.java", "src/leak.py", "src/query.cpp", "src/query.ts"]);
    assert.deepEqual(files("hardcoded-secret"), ["src/secret.ts"]);
    assert.equal(result.findings.some((item) => item.file === "src/clean.ts"), false);
    const testCatch = result.findings.find((item) => item.file === "src/Snippet.test.ts");
    assert.equal(testCatch?.severity, "warning");
    assert.equal(testCatch?.rule, "empty-catch");
    assert.ok(result.findings.some((item) => item.file === "src/debug.ts" && item.severity === "warning" && item.rule === "debugger-statement"));
    assert.ok(result.findings.some((item) => item.file === "src/net.py" && item.rule === "missing-timeout" && item.severity === "warning"));
    assert.equal(result.ok, false);
    assert.equal(parseGateLine(result.line)?.status, "RED");

    const snippet = checkGuardrailsSnippet({
      filename: "src/Bad.cs",
      source: "class Bad { void Run() { try { Work(); } catch (System.Exception) { } } }\n",
    });
    assert.equal(snippet.findings[0]?.rule, "empty-catch");
    assert.equal(snippet.findings[0]?.severity, "error");
    assert.equal(snippet.exitCode, 1);
  });

  test("cli prints FACTORY_GATES and the standards list includes the new skills", () => {
    const help = runNode(["--experimental-strip-types", "src/cli.ts", "help"]);
    assert.match(help.stdout, /guardrails-check/);
    assert.match(help.stdout, /review-check/);
    const clean = runNode(["--experimental-strip-types", "src/cli.ts", "guardrails-check", "--repo", splitbill]);
    assert.equal(clean.status, 0, clean.stdout + clean.stderr);
    assert.match(clean.stdout, /FACTORY_GATES: status=GREEN/);
    const alias = runNode(["--experimental-strip-types", "src/cli.ts", "review-check", "--repo", calendar]);
    assert.equal(alias.status, 0, alias.stdout + alias.stderr);
    assert.match(alias.stdout, /FACTORY_GATES: status=GREEN/);
    const bad = makeRepo({
      "src/swallow.ts": "export function run() { try { work(); } catch (err) {} }\n",
    });
    const failed = runNode(["--experimental-strip-types", "src/cli.ts", "guardrails-check", "--repo", bad]);
    assert.equal(failed.status, 1);
    assert.match(failed.stdout, /FACTORY_GATES: status=RED/);
    assert.match(failed.stdout, /empty-catch/);
    const listed = runNode(["--experimental-strip-types", "src/cli.ts", "standards", "--repo", splitbill]);
    assert.equal(listed.status, 0, listed.stderr);
    assert.match(listed.stdout, /engineering-guardrails/);
    assert.match(listed.stdout, /security-and-reliability/);
    assert.match(listed.stdout, /"items": 120/);
  });
});

describe("guardrails ui", () => {
  test("standards tab lists the checklist and runs a snippet check", async () => {
    const repo = makeRepo({ "README.md": "x\n" });
    const ui = await startUiServer({ repo, host: "127.0.0.1", port: 0 });
    try {
      const snapshot = await fetch(`http://127.0.0.1:${ui.port}/api/snapshot`).then((res) => res.json()) as {
        standards: { skills: { name: string; group: string }[]; engineeringReview: { items: { id: string; stage: string }[] } };
      };
      assert.ok(snapshot.standards.skills.some((skill) => skill.name === "engineering-guardrails" && skill.group === "engineering"));
      assert.equal(snapshot.standards.engineeringReview.items.length, 120);
      assert.ok(snapshot.standards.engineeringReview.items.some((item) => item.id === "ai-errors" && item.stage === "build"));
      const page = await fetch(`http://127.0.0.1:${ui.port}/app.js`).then((res) => res.text());
      assert.match(page, /工程红线静态检查/);
      assert.match(page, /运行工程红线检查/);
      assert.match(page, /review-stage/);
      const check = await fetch(`http://127.0.0.1:${ui.port}/api/guardrails/check`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          snippet: "export function run() { try { work(); } catch (err) {} }\n",
          filename: "src/Bad.ts",
        }),
      }).then(async (res) => ({ status: res.status, json: await res.json() as { ok: boolean; guardrails: { findings: { rule: string; severity: string }[]; line: string } } }));
      assert.equal(check.status, 200);
      assert.equal(check.json.ok, false);
      assert.equal(check.json.guardrails.findings[0]?.rule, "empty-catch");
      assert.match(check.json.guardrails.line, /status=RED/);
      const clean = await fetch(`http://127.0.0.1:${ui.port}/api/guardrails/check`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ repoPath: splitbill }),
      }).then((res) => res.json()) as { ok: boolean; guardrails: { blockers: number } };
      assert.equal(clean.ok, true);
      assert.equal(clean.guardrails.blockers, 0);
    } finally {
      await ui.close();
    }
  });
});
