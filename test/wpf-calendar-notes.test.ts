import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { designCheck } from "../src/standards.ts";
import { detectLanguages } from "../src/languages.ts";
import { packageRoot } from "../src/root.ts";
import { parseGateLine } from "../src/gates.ts";
import { extractUnionResCatalog } from "../src/wpf/catalog.ts";
import { checkWpf } from "../src/wpf/check.ts";
import { runNode } from "./helpers.ts";

const demo = path.join(packageRoot(), "examples", "wpf-calendar-notes");

describe("wpf calendar notes demo", () => {
  test("detects .NET Framework 4.7.2 and passes catalog, wpf-check, and design-check", () => {
    const detected = detectLanguages(demo).find((item) => item.id === "csharp");
    assert.equal(detected?.flavor, "netfx");
    assert.equal(detected?.framework, "v4.7.2");
    assert.ok(detected?.gates.some((gate) => gate.name === "csharp-netfx-msbuild"));
    assert.ok(detected?.gates.some((gate) => gate.name === "wpf-netfx472-check" && gate.required));
    assert.equal(detected?.gates.find((gate) => gate.name === "csharp-netfx-msbuild")?.required, process.platform === "win32");

    for (const file of fs.readdirSync(path.join(demo, "src"), { recursive: true, encoding: "utf8" })) {
      if (!file.endsWith(".csproj")) continue;
      const text = fs.readFileSync(path.join(demo, "src", file), "utf8");
      assert.match(text, /<TargetFrameworkVersion>v4\.7\.2<\/TargetFrameworkVersion>/);
      assert.match(text, /<Project ToolsVersion="15\.0"/);
      assert.equal(text.includes("<LangVersion>"), false);
    }

    const catalog = extractUnionResCatalog(demo, "2026-12-17T00:00:00.000Z");
    const saved = JSON.parse(fs.readFileSync(path.join(demo, "docs", "ui", "unionres-catalog.json"), "utf8")) as {
      entries: { key: string; type: string; source: string }[];
    };
    const liveKeys = catalog.entries.map((entry) => `${entry.source}:${entry.key}:${entry.type}`).sort();
    const savedKeys = saved.entries.map((entry) => `${entry.source}:${entry.key}:${entry.type}`).sort();
    assert.deepEqual(savedKeys, liveKeys);
    assert.ok(catalog.entries.some((entry) => entry.key === "Brush.Accent" && entry.type === "SolidColorBrush"));
    assert.ok(catalog.entries.some((entry) => entry.key === "Style.Button.Primary" && entry.targetType === "Button"));
    assert.ok(catalog.entries.some((entry) => entry.key === "Style.Calendar" && entry.targetType === "Calendar"));

    const checked = checkWpf(demo);
    assert.equal(checked.ok, true, checked.findings.map((item) => `${item.file}: ${item.message}`).join("\n"));
    assert.equal(checked.exitCode, 0);
    assert.equal(checked.findings.length, 0);
    assert.equal(checked.osgiUsed, true);
    assert.equal(parseGateLine(checked.line)?.status, "GREEN");

    const design = designCheck(demo);
    assert.equal(design.ok, true, design.problems.join("\n"));
    assert.equal(design.packs[0]?.slug, "calendar-notes");
    assert.equal(design.packs[0]?.target, "wpf");
    assert.ok((design.packs[0]?.acceptance.length ?? 0) >= 6);
    assert.equal(design.packs[0]?.missing.length, 0);

    const catalogCli = runNode([
      "--experimental-strip-types",
      "src/cli.ts",
      "wpf-catalog",
      "--repo",
      demo,
      "--out",
      path.join(demo, ".factory-runner", "unionres-catalog.json"),
    ]);
    assert.equal(catalogCli.status, 0, catalogCli.stderr);
    assert.match(catalogCli.stdout, /keys /);
    const checkCli = runNode(["--experimental-strip-types", "src/cli.ts", "wpf-check", "--repo", demo]);
    assert.equal(checkCli.status, 0, checkCli.stdout + checkCli.stderr);
    assert.match(checkCli.stdout, /FACTORY_GATES: status=GREEN/);
    const designCli = runNode(["--experimental-strip-types", "src/cli.ts", "design-check", "--repo", demo]);
    assert.equal(designCli.status, 0, designCli.stdout + designCli.stderr);
    assert.match(designCli.stdout, /"ok": true/);

    const workflow = fs.readFileSync(path.join(packageRoot(), ".github", "workflows", "wpf-calendar-notes-windows.yml"), "utf8");
    assert.match(workflow, /windows-latest/);
    assert.match(workflow, /nuget restore CalendarNotes\.sln/);
    assert.match(workflow, /msbuild CalendarNotes\.sln \/p:Configuration=Release \/t:Rebuild \/m/);
    assert.match(workflow, /vstest\.console\.exe/);
    assert.match(workflow, /wpf-check/);
    assert.match(workflow, /design-check/);
    assert.match(workflow, /workflow_dispatch/);
  });
});
