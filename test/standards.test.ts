import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { runDeterministic } from "../src/agents/deterministic.ts";
import { loadRunner } from "../src/config.ts";
import { buildContext, skillNamesFor } from "../src/context.ts";
import { designCheck } from "../src/standards.ts";
import { designsForTicket, loadDesignPacks } from "../src/design.ts";
import { parseIssueMarkdown } from "../src/issues.ts";
import { judgeVerification } from "../src/judge.ts";
import { detectLanguages } from "../src/languages.ts";
import { importLessons, lessonHeadings, readLessons } from "../src/memory.ts";
import { packageRoot } from "../src/root.ts";
import { loadSkillDocument } from "../src/skills.ts";
import { runCritic } from "../src/critic.ts";
import { blankTicket, type AgentRequest, type Plan } from "../src/types.ts";
import { parseSimpleYaml } from "../src/yaml.ts";
import { makeRepo, runNode, tempDir } from "./helpers.ts";
import { startUiServer } from "../src/ui/server.ts";

const fixture = path.join(packageRoot(), "test", "fixtures", "wpf-prism");

function criticRequest(plan: Plan, designs: AgentRequest["designs"] = []): AgentRequest {
  const ticket = blankTicket({ id: "d", title: "d", type: "feature", paths: plan.files, plan, body: "Design: docs/designs/order-list\n" });
  return {
    role: "critic",
    ticket,
    repoDir: tempDir("critic-design-"),
    worktree: null,
    lessonText: "",
    lessonHeadings: [],
    protectedPaths: ["src/auth/**"],
    allowCommands: ["true", "dotnet"],
    gates: [],
    baseRef: "main",
    holdoutFile: null,
    skillPaths: [],
    context: "",
    designs,
  };
}

describe("standards, languages, and design packs", () => {
  test("yaml subset reads maps, lists, and frontmatter-shaped routes", () => {
    const parsed = parseSimpleYaml(fs.readFileSync(path.join(packageRoot(), "template", "routes.example.yml"), "utf8"));
    assert.equal(Array.isArray(parsed.routes), true);
    assert.equal(Array.isArray(parsed.protected), true);
  });

  test("built-in routes cover C#, C++, Java, Python, and both UI tracks", () => {
    assert.deepEqual(skillNamesFor(["src/csv.ts", "src/money/cents.ts"]), ["handling-money"]);
    assert.deepEqual(skillNamesFor(["src/auth/permissions.ts"]), []);
    assert.deepEqual(skillNamesFor(["src/App.cs", "App.csproj"]), ["lang-csharp"]);
    assert.ok(skillNamesFor(["Views/Page.xaml"]).includes("lang-csharp"));
    assert.ok(skillNamesFor(["Views/Page.xaml"]).includes("ui-wpf"));
    assert.deepEqual(skillNamesFor(["src/main.cpp", "lib.cc", "a.c", "b.h", "c.hpp", "CMakeLists.txt"]).sort(), ["lang-cpp"]);
    assert.deepEqual(skillNamesFor(["src/App.java", "pom.xml", "build.gradle.kts"]).sort(), ["lang-java"]);
    assert.deepEqual(skillNamesFor(["app/main.py", "pyproject.toml"]).sort(), ["lang-python"]);
    assert.deepEqual(skillNamesFor(["ui/index.html"]), ["ui-web"]);
    assert.ok(skillNamesFor(["Plugins/Orders/Manifest.xml"]).includes("ui-wpf"));
    const wpfSkill = loadSkillDocument(packageRoot(), "ui-wpf");
    assert.match(wpfSkill?.body ?? "", /UIShell\.OSGi/);
    assert.match(wpfSkill?.body ?? "", /IBundleActivator/);
    assert.ok(wpfSkill?.globs.includes("**/Manifest.xml"));
    const skill = loadSkillDocument(packageRoot(), "lang-csharp");
    assert.equal(skill?.origin, "factory");
    assert.ok(skill?.globs.includes("**/*.cs"));
    assert.ok(skill?.recommendedGates.includes("dotnet test --nologo"));
  });

  test("repo routes.yml overrides a glob and adds protected paths", () => {
    const repo = makeRepo({
      ".factory/routes.yml": "routes:\n  - glob: src/csv.ts\n    skill: custom-export\nprotected:\n  - Secrets/**\n",
      "src/csv.ts": "export {}\n",
      "src/money/cents.ts": "export {}\n",
      "Secrets/key.txt": "no\n",
    });
    assert.deepEqual(skillNamesFor(["src/csv.ts"], repo), ["custom-export"]);
    assert.deepEqual(skillNamesFor(["src/money/cents.ts"], repo), ["handling-money"]);
    assert.ok(loadRunner(repo).protectedPaths.includes("Secrets/**"));
    assert.ok(loadRunner(repo).allowCommands.includes("dotnet"));
    assert.ok(loadRunner(repo).allowCommands.includes("pytest"));
    assert.equal(loadRunner(repo).autoMerge, false);
  });

  test("repo skill file wins over the factory skill", () => {
    const repo = makeRepo({
      ".claude/skills/lang-csharp/SKILL.md": "---\nname: lang-csharp\ndescription: 仓库自己的 C# 约定\nglobs:\n  - \"**/*.cs\"\n---\n\n# C#\n\n仓库约定：公共类型放在 Contracts 目录。\n",
      "Program.cs": "class Program {}\n",
    });
    const doc = loadSkillDocument(repo, "lang-csharp");
    assert.equal(doc?.origin, "repo");
    assert.match(doc?.body ?? "", /Contracts 目录/);
    const context = buildContext(repo, "plan", ["Program.cs"]);
    assert.match(context.text, /Contracts 目录/);
    assert.equal(context.text.includes("UI 线程上不要"), false);
  });

  test("language detection selects gate presets when there is no package script", () => {
    const repo = makeRepo({
      "Demo.csproj": "<Project />\n",
      "Program.cs": "class Program {}\n",
    });
    const detected = detectLanguages(repo);
    assert.equal(detected[0]?.id, "csharp");
    assert.deepEqual(loadRunner(repo).gates.map((gate) => gate.name), ["dotnet-build", "dotnet-test"]);
  });

  test("lessons import by heading and show up in plan context", () => {
    const repo = makeRepo({ "README.md": "x\n" });
    const imported = importLessons(repo, "# 经验\n\n## 不要在页面写死颜色\n\n- 用资源键\n\n## 不要在页面写死颜色\n\n- 重复\n");
    assert.deepEqual(imported.added, ["不要在页面写死颜色"]);
    assert.deepEqual(imported.skipped, ["不要在页面写死颜色"]);
    assert.deepEqual(lessonHeadings(readLessons(repo)), ["不要在页面写死颜色"]);
    const context = buildContext(repo, "triage", ["README.md"]);
    assert.match(context.text, /不要在页面写死颜色/);
    assert.match(context.text, /用资源键/);
  });

  test("design packs expose acceptance, contracts, and images", () => {
    const packs = loadDesignPacks(fixture);
    assert.equal(packs.length, 1);
    const pack = packs[0]!;
    assert.equal(pack.slug, "order-list");
    assert.equal(pack.target, "wpf");
    assert.equal(pack.prismRegion, "MainRegion");
    assert.deepEqual(pack.acceptance.map((item) => item.id), ["DL-1", "DL-2", "DL-3"]);
    assert.equal(pack.missing.length, 0);
    assert.ok(pack.contracts.some((item) => item.kind === "openapi" && item.exists));
    assert.ok(pack.contracts.some((item) => item.kind === "json-schema" && item.exists));
    assert.ok(pack.contracts.some((item) => item.kind === "sql" && item.exists));
    assert.ok(pack.images.some((image) => image.endsWith("design.png")));
    assert.ok(pack.images.some((image) => image.endsWith("state-empty.png")));
    const briefs = designsForTicket(fixture, { body: "Design: docs/designs/order-list\n" });
    assert.equal(briefs[0]?.slug, "order-list");
    const context = buildContext(fixture, "plan", ["Views/OrderListView.xaml"], packageRoot(), {
      ticketBody: "设计: docs/designs/order-list/spec.md\n",
    });
    assert.match(context.text, /DL-1/);
    assert.match(context.text, /MainRegion/);
    const report = designCheck(fixture);
    assert.equal(report.ok, true);
  });

  test("issue frontmatter keeps designPack and the critic requires coverage", () => {
    const file = path.join(tempDir("issue-"), "01.md");
    fs.writeFileSync(file, "---\ntitle: 订单页\nlabels: [feature]\ndesignPack: order-list\ndesignDocs: [docs/designs/order-list/spec.md]\n---\n\nDesign: docs/designs/order-list\n");
    const parsed = parseIssueMarkdown(file);
    assert.equal(parsed.designPack, "order-list");
    assert.deepEqual(parsed.designDocs, ["docs/designs/order-list/spec.md"]);
    const designs = designsForTicket(fixture, parsed);
    const plan: Plan = {
      summary: "做订单页",
      files: ["Views/OrderListView.xaml"],
      acceptance: [{ id: "AC-1", text: "页面存在", command: "true" }],
      proveWithdrawal: false,
      testsJustification: "设计包里的验收就是检查。",
      risk: "low",
      confidence: "high",
      domainSkills: ["ui-wpf"],
      lessonsConsulted: [],
      humanChecks: [],
    };
    const missed = runCritic(criticRequest(plan, designs));
    assert.equal(missed.ok, false);
    assert.match((missed.problems ?? []).join("\n"), /DL-1/);
    plan.acceptance.push(
      { id: "DL-1", text: designs[0]!.acceptance[0]!.text, command: "true" },
      { id: "DL-2", text: designs[0]!.acceptance[1]!.text, command: "true" },
      { id: "DL-3", text: designs[0]!.acceptance[2]!.text, command: "true" },
    );
    assert.equal(runCritic(criticRequest(plan, designs)).ok, true);
    const judged = judgeVerification({
      ok: true,
      notes: [],
      verified: [
        { kind: "gate", name: "gates", command: "true", exitCode: 0, ok: true, required: true },
        { kind: "acceptance", name: "AC-1", command: "true", exitCode: 0, ok: true, required: true },
        { kind: "acceptance", name: "DL-1", command: "true", exitCode: 0, ok: true, required: true },
        { kind: "acceptance", name: "DL-2", command: "true", exitCode: 0, ok: true, required: true },
        { kind: "acceptance", name: "DL-3", command: "true", exitCode: 0, ok: true, required: true },
        { kind: "acceptance", name: "design-coverage", command: "design-coverage", exitCode: 1, ok: false, required: true },
      ],
    }, plan);
    assert.equal(judged, "reject");
  });

  test("deterministic planner copies design acceptance into the plan", () => {
    const designs = designsForTicket(fixture, { designPack: "order-list" });
    const response = runDeterministic("plan", criticRequest({
      summary: "",
      files: [],
      acceptance: [],
      proveWithdrawal: false,
      testsJustification: "",
      risk: "low",
      confidence: "high",
      domainSkills: [],
      lessonsConsulted: [],
      humanChecks: [],
    }, designs));
    assert.equal(response.plan?.acceptance.some((item) => item.id === "DL-1"), true);
    assert.equal(response.plan?.acceptance.some((item) => item.id === "DL-3"), true);
  });

  test("cli standards, design-check, and help mention the new commands", () => {
    const repo = makeRepo({ "README.md": "x\n" });
    const help = runNode(["--experimental-strip-types", "src/cli.ts", "help"]);
    assert.match(help.stdout, /factory standards/);
    assert.match(help.stdout, /wpf-check/);
    const added = runNode(["--experimental-strip-types", "src/cli.ts", "standards", "add", "--repo", repo, "--heading", "列表要有空态", "--body", "没有数据时不要留白"]);
    assert.equal(added.status, 0);
    assert.match(readLessons(repo), /列表要有空态/);
    const listed = runNode(["--experimental-strip-types", "src/cli.ts", "standards", "--repo", repo]);
    assert.match(listed.stdout, /列表要有空态/);
    const design = runNode(["--experimental-strip-types", "src/cli.ts", "design-check", "--repo", fixture]);
    assert.equal(design.status, 0);
    assert.match(design.stdout, /order-list/);
  });
});

describe("standards ui", () => {
  test("lesson form and wpf snippet check go through the console api", async () => {
    const repo = makeRepo({ "README.md": "x\n" });
    const ui = await startUiServer({ repo, host: "127.0.0.1", port: 0 });
    try {
      const snapshot = await fetch(`http://127.0.0.1:${ui.port}/api/snapshot`).then((res) => res.json()) as { standards: { skills: { name: string }[] } };
      assert.ok(snapshot.standards.skills.some((skill) => skill.name === "lang-csharp"));
      assert.ok(snapshot.standards.skills.some((skill) => skill.name === "ui-wpf"));
      const lesson = await fetch(`http://127.0.0.1:${ui.port}/api/standards/lessons`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ heading: "命令用 DelegateCommand", body: "不要在点击事件里改数据" }),
      }).then(async (res) => ({ status: res.status, json: await res.json() as { ok: boolean; snapshot: { lessons: { headings: string[] } } } }));
      assert.equal(lesson.status, 200);
      assert.equal(lesson.json.ok, true);
      assert.ok(lesson.json.snapshot.lessons.headings.includes("命令用 DelegateCommand"));
      const page = await fetch(`http://127.0.0.1:${ui.port}/app.js`).then((res) => res.text());
      assert.match(page, /规范与设计/);
      assert.match(page, /运行静态检查/);
      assert.match(page, /UIShell\.OSGi/);
      const check = await fetch(`http://127.0.0.1:${ui.port}/api/wpf/check`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          repoPath: fixture,
          xaml: `<UserControl xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:prism="http://prismlibrary.com/" prism:ViewModelLocator.AutoWireViewModel="True"><Button Background="#FF00AA"/></UserControl>`,
        }),
      }).then(async (res) => ({ status: res.status, json: await res.json() as { ok: boolean; wpf: { findings: { rule: string }[] } } }));
      assert.equal(check.status, 200);
      assert.equal(check.json.ok, false);
      assert.ok(check.json.wpf.findings.some((item) => item.rule === "hardcoded-color"));
    } finally {
      await ui.close();
    }
  });
});
