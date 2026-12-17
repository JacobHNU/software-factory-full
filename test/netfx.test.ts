import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { loadRunner } from "../src/config.ts";
import { shellInvocation } from "../src/exec.ts";
import { globMatch, normalizeSlashes } from "../src/glob.ts";
import { detectLanguages } from "../src/languages.ts";
import { classifyCSharp, netfxGateSpecs, netfxToolCommand, runNetFxHost, windowsRunnerMessage } from "../src/netfx.ts";
import { packageRoot } from "../src/root.ts";
import { makeRepo, runNode } from "./helpers.ts";

const osgi = path.join(packageRoot(), "test", "fixtures", "wpf-osgi");
const classic = `<?xml version="1.0" encoding="utf-8"?>
<Project ToolsVersion="15.0" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">
  <PropertyGroup>
    <TargetFrameworkVersion>v4.7.2</TargetFrameworkVersion>
  </PropertyGroup>
</Project>
`;

describe(".NET Framework 4.7.2", () => {
  test("SDK projects keep the dotnet preset and classic projects get the Windows preset", () => {
    const sdk = makeRepo({
      "App.csproj": "<Project Sdk=\"Microsoft.NET.Sdk\"><PropertyGroup><TargetFramework>net8.0-windows</TargetFramework></PropertyGroup></Project>\n",
      "Program.cs": "class Program {}\n",
    });
    const sdkDetected = detectLanguages(sdk).find((item) => item.id === "csharp");
    assert.equal(sdkDetected?.flavor, "sdk");
    assert.equal(sdkDetected?.framework, "net8.0-windows");
    assert.deepEqual(sdkDetected?.gates.map((gate) => gate.name), ["dotnet-build", "dotnet-test"]);

    const bare = makeRepo({ "Demo.csproj": "<Project />\n", "Program.cs": "class Program {}\n" });
    assert.deepEqual(detectLanguages(bare).find((item) => item.id === "csharp")?.gates.map((gate) => gate.name), ["dotnet-build", "dotnet-test"]);

    const netfx = makeRepo({
      "Demo.csproj": classic,
      "Demo.sln": "Microsoft Visual Studio Solution File, Format Version 12.00\n",
      "packages.config": "<packages><package id=\"Prism.Core\" version=\"8.1.97\" targetFramework=\"net472\" /></packages>\n",
      "Program.cs": "class Program {}\n",
    });
    const detected = detectLanguages(netfx).find((item) => item.id === "csharp");
    assert.equal(detected?.flavor, "netfx");
    assert.equal(detected?.framework, "v4.7.2");
    assert.deepEqual(detected?.gates.map((gate) => gate.name), ["csharp-netfx-restore", "csharp-netfx-msbuild", "wpf-netfx472-vstest", "wpf-netfx472-check"]);
    assert.equal(detected?.gates.find((gate) => gate.name === "csharp-netfx-msbuild")?.required, process.platform === "win32");
    assert.equal(detected?.gates.find((gate) => gate.name === "wpf-netfx472-check")?.required, true);
    const runner = loadRunner(netfx);
    assert.ok(runner.allowCommands.includes("msbuild"));
    assert.ok(runner.allowCommands.includes("nuget"));
    assert.ok(runner.allowCommands.includes("vstest.console.exe"));
    assert.ok(runner.allowCommands.includes("nunit3-console"));
    assert.ok(runner.allowCommands.includes("xunit.console"));
    assert.ok(runner.allowCommands.includes("factory"));
    assert.match(runner.upstreamNote, /Windows runner/);
    const win = netfxGateSpecs(classifyCSharp(netfx, ["Demo.csproj", "Demo.sln", "packages.config", "Program.cs"])!.netfx!, "win32");
    assert.equal(win.find((gate) => gate.name === "csharp-netfx-msbuild")?.required, true);
  });

  test("the OSGi fixture targets v4.7.2 and non-Windows hosts explain the runner", () => {
    const detected = detectLanguages(osgi).find((item) => item.id === "csharp");
    assert.equal(detected?.flavor, "netfx");
    assert.equal(detected?.framework, "v4.7.2");
    assert.match(fs.readFileSync(path.join(osgi, "Plugins", "Orders", "Orders.csproj"), "utf8"), /CopyToOutputDirectory/);
    const stack = classifyCSharp(osgi, fs.readdirSync(osgi).concat(["Plugins/Orders/Orders.csproj"]))?.netfx;
    assert.ok(stack);
    assert.match(netfxToolCommand(osgi, stack!, "msbuild") ?? "", /msbuild .*Demo\.sln .*\/p:Configuration=Release \/t:Rebuild \/m/);
    const hosted = runNetFxHost(osgi, "msbuild", "linux");
    assert.equal(hosted.exitCode, 2);
    assert.match(hosted.message, /Windows runner required/);
    assert.match(hosted.message, /wpf-netfx472-windows\.yml/);
    assert.match(hosted.message, /wpf-check/);
    assert.match(windowsRunnerMessage("darwin", "vstest", "v4.7.2"), /windows-latest/);
    const cli = runNode(["--experimental-strip-types", "src/cli.ts", "netfx-host", "msbuild", "--repo", osgi]);
    if (process.platform === "win32") {
      assert.notEqual(cli.status, 2);
    } else {
      assert.equal(cli.status, 2);
      assert.match(cli.stdout, /Windows runner required/);
    }
  });

  test("command shells and repo paths work for win32 and POSIX", () => {
    assert.deepEqual(shellInvocation("linux", "echo ok").args, ["-lc", "echo ok"]);
    assert.equal(shellInvocation("linux", "echo ok").file, "bash");
    const win = shellInvocation("win32", "msbuild Demo.sln /t:Rebuild", { ComSpec: "C:\\Windows\\System32\\cmd.exe" });
    assert.equal(win.file, "C:\\Windows\\System32\\cmd.exe");
    assert.deepEqual(win.args, ["/d", "/s", "/c", "msbuild Demo.sln /t:Rebuild"]);
    assert.equal(shellInvocation("win32", "echo ok", {}).file, "cmd.exe");
    assert.equal(normalizeSlashes("Views\\OrderListView.xaml"), "Views/OrderListView.xaml");
    assert.equal(globMatch("Views\\OrderListView.xaml", "**/*.xaml"), true);
    assert.equal(globMatch("Plugins\\Orders\\Manifest.xml", "**/Manifest.xml"), true);
  });
});
