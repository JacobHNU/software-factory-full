import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { packageRoot } from "../src/root.ts";
import { parseGateLine } from "../src/gates.ts";
import { extractUnionResCatalog } from "../src/wpf/catalog.ts";
import { checkWpf, checkWpfSnippet } from "../src/wpf/check.ts";
import { runNode, tempDir } from "./helpers.ts";

const fixture = path.join(packageRoot(), "test", "fixtures", "wpf-prism");
const osgiFixture = path.join(packageRoot(), "test", "fixtures", "wpf-osgi");
const compliant = [
  "Views/OrderListView.xaml",
  "Views/OrderListView.xaml.cs",
  "ViewModels/OrderListViewModel.cs",
  "Modules/OrdersModule.cs",
];

describe("wpf unionres catalog and static check", () => {
  test("catalog lists real keys, types, target types, and sources", () => {
    const catalog = extractUnionResCatalog(fixture, "2026-12-17T00:00:00.000Z");
    assert.equal(catalog.version, 1);
    const byKey = Object.fromEntries(catalog.entries.map((entry) => [entry.key, entry]));
    assert.equal(byKey["Color.Surface"]?.type, "Color");
    assert.equal(byKey["Brush.Accent"]?.type, "SolidColorBrush");
    assert.equal(byKey["Brush.Accent"]?.source, "UnionRes/Colors.xaml");
    assert.equal(byKey["Style.Button.Primary"]?.type, "Style");
    assert.equal(byKey["Style.Button.Primary"]?.targetType, "Button");
    assert.equal(byKey["Template.Button.Primary"]?.type, "ControlTemplate");
    assert.equal(byKey["Template.Button.Primary"]?.targetType, "Button");
    assert.equal(byKey["Template.Order.Row"]?.type, "DataTemplate");
    assert.equal(byKey["Template.Order.Row"]?.targetType, "local:OrderRow");
    assert.equal(catalog.entries.some((entry) => entry.source.startsWith("Views/")), false);
  });

  test("compliant page is clean and the bad page hits every rule", () => {
    const good = checkWpf(fixture, { include: compliant });
    assert.equal(good.ok, true);
    assert.equal(good.exitCode, 0);
    assert.equal(good.findings.length, 0);
    assert.equal(parseGateLine(good.line)?.status, "GREEN");

    const all = checkWpf(fixture);
    assert.equal(all.ok, false);
    assert.equal(all.exitCode, 1);
    assert.equal(parseGateLine(all.line)?.status, "RED");
    const bad = all.findings.filter((item) => item.file.includes("BadInvoice"));
    const rules = new Set(bad.map((item) => item.rule));
    assert.ok(rules.has("hardcoded-color"));
    assert.ok(rules.has("missing-resource"));
    assert.ok(rules.has("code-behind"));
    assert.ok(rules.has("mvvm"));
    const colors = bad.filter((item) => item.rule === "hardcoded-color").map((item) => item.message);
    assert.ok(colors.some((message) => message.includes("#FF0000")));
    assert.ok(colors.some((message) => message.includes("#FFF")));
    assert.ok(colors.some((message) => message.includes("#2563EB")));
    assert.ok(colors.some((message) => message.includes("#80FF0000")));
    assert.ok(bad.some((item) => item.rule === "missing-resource" && item.message.includes("Brush.DoesNotExist")));
    assert.ok(bad.some((item) => item.rule === "code-behind" && item.message.includes("OnSaveClick")));
    assert.ok(bad.some((item) => item.rule === "code-behind" && item.message.includes("构造函数")));
    assert.ok(bad.some((item) => item.rule === "mvvm" && item.message.includes("BindableBase")));
    assert.ok(bad.some((item) => item.rule === "mvvm" && item.message.includes("DelegateCommand")));
    assert.ok(bad.some((item) => item.rule === "mvvm" && item.message.includes("AutoWireViewModel")));
    assert.ok(bad.some((item) => item.severity === "warning" && item.message.includes("RegisterForNavigation")));
    assert.equal(all.findings.some((item) => item.file.includes("OrderList")), false);
    assert.equal(all.findings.some((item) => item.file.startsWith("UnionRes/")), false);
    assert.equal(all.osgiUsed, false);
    assert.equal(all.findings.some((item) => item.rule === "osgi"), false);
  });

  test("a saved catalog is the key source, and a snippet can be checked alone", () => {
    const dir = tempDir("wpf-cat-");
    fs.cpSync(fixture, dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "unionres-catalog.json"), JSON.stringify({
      version: 1,
      generatedAt: "x",
      entries: [{ key: "Brush.Only", type: "SolidColorBrush", targetType: null, source: "UnionRes/Colors.xaml" }],
    }));
    const checked = checkWpf(dir, { include: ["Views/OrderListView.xaml"] });
    assert.ok(checked.findings.some((item) => item.rule === "missing-resource" && item.message.includes("Brush.Surface")));
    const snippet = checkWpfSnippet({
      xaml: "<UserControl />",
      codeBehind: "public partial class Snippet { public Snippet() { Click += Save; } private void Save() { } }\n",
      viewModel: "public class SnippetViewModel { public string Title { get; set; } = \"\"; }\n",
    });
    assert.equal(snippet.ok, false);
    assert.ok(snippet.findings.some((item) => item.rule === "code-behind"));
    assert.ok(snippet.findings.some((item) => item.rule === "mvvm" && item.message.includes("BindableBase")));
  });

  test("UIShell.OSGi bundles are checked and plain Prism repos are not", () => {
    const plain = checkWpf(fixture);
    assert.equal(plain.osgiUsed, false);
    const good = checkWpf(osgiFixture, {
      include: [
        "Views/OrderListView.xaml",
        "Views/OrderListView.xaml.cs",
        "ViewModels/OrderListViewModel.cs",
        "Modules/OrdersModule.cs",
        "Plugins/Orders/Manifest.xml",
        "Plugins/Orders/OrdersActivator.cs",
        "Plugins/Orders/Orders.csproj",
      ],
    });
    assert.equal(good.osgiUsed, true);
    assert.equal(good.ok, true, good.findings.map((item) => `${item.file}: ${item.message}`).join("\n"));
    assert.equal(good.findings.length, 0);
    const all = checkWpf(osgiFixture);
    assert.equal(all.ok, false);
    const broken = all.findings.filter((item) => item.file.includes("Plugins/Broken"));
    const ill = all.findings.filter((item) => item.file.includes("Plugins/IllFormed"));
    assert.ok(broken.some((item) => item.message.includes("SymbolicName")));
    assert.ok(broken.some((item) => item.message.includes("Version")));
    assert.ok(broken.some((item) => item.message.includes("IBundleActivator")));
    assert.ok(broken.some((item) => item.message.includes("Stop(IBundleContext)")));
    assert.ok(broken.some((item) => item.message.includes("MissingPoint")));
    assert.ok(broken.some((item) => item.message.includes("MissingView")));
    assert.ok(broken.some((item) => item.message.includes("UIShell.OSGi.dll") || item.message.includes("Reference")));
    assert.ok(broken.some((item) => item.severity === "warning" && item.message.includes("创建视图")));
    assert.ok(ill.some((item) => item.message.includes("不是合法 XML")));
    assert.equal(all.findings.some((item) => item.file.includes("Plugins/Orders") && item.severity === "error"), false);
    assert.equal(all.findings.some((item) => item.file.includes("OrderListView.xaml") && item.rule === "osgi"), false);
  });

  test("cli catalog and check speak FACTORY_GATES", () => {
    const out = path.join(tempDir("wpf-out-"), "unionres-catalog.json");
    const catalog = runNode(["--experimental-strip-types", "src/cli.ts", "wpf-catalog", "--repo", fixture, "--out", out]);
    assert.equal(catalog.status, 0);
    assert.match(catalog.stdout, /keys 6/);
    const parsed = JSON.parse(fs.readFileSync(out, "utf8")) as { entries: { key: string }[] };
    assert.ok(parsed.entries.some((entry) => entry.key === "Brush.Accent"));
    const check = runNode(["--experimental-strip-types", "src/cli.ts", "wpf-check", "--repo", fixture]);
    assert.equal(check.status, 1);
    assert.match(check.stdout, /FACTORY_GATES: status=RED/);
    assert.match(check.stdout, /hardcoded-color/);
    assert.match(check.stdout, /missing-resource/);
    assert.match(check.stdout, /code-behind/);
  });
});
