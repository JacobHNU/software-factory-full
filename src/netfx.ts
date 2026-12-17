import fs from "node:fs";
import path from "node:path";
import { runCommand } from "./exec.ts";
import type { GateSpec } from "./types.ts";

export type NetFxGate = "nuget-restore" | "msbuild" | "vstest";
export type TestRunner = "vstest" | "nunit" | "xunit";

export interface ProjectProfile {
  rel: string;
  sdk: boolean;
  toolsVersion: boolean;
  frameworkVersion: string | null;
  targetFramework: string | null;
}

export interface NetFxStack {
  flavor: "netfx";
  framework: string;
  evidence: string[];
  solution: string | null;
  projects: string[];
  packagesConfig: boolean;
  testRunner: TestRunner;
  hasTests: boolean;
}

export interface CSharpStack {
  flavor: "sdk" | "netfx";
  framework: string | null;
  evidence: string[];
  netfx: NetFxStack | null;
}

const NETFX_GATES = new Set<NetFxGate>(["nuget-restore", "msbuild", "vstest"]);

function readText(abs: string): string {
  try {
    return fs.readFileSync(abs, "utf8").slice(0, 200_000);
  } catch {
    return "";
  }
}

function quoteArg(value: string): string {
  if (!/[\s"&]/.test(value)) return value;
  return `"${value.replace(/"/g, "")}"`;
}

export function isNetFxGate(value: string): value is NetFxGate {
  return NETFX_GATES.has(value as NetFxGate);
}

export function profileProject(rel: string, text: string): ProjectProfile {
  const head = text.slice(0, 4000);
  const version = text.match(/<TargetFrameworkVersion>\s*(v4\.\d+(?:\.\d+)?)\s*<\/TargetFrameworkVersion>/i)?.[1] ?? null;
  const target = text.match(/<TargetFrameworks?>\s*([^<]+?)\s*<\/TargetFrameworks?>/i)?.[1]?.trim() ?? null;
  return {
    rel,
    sdk: /<Project\b[^>]*\bSdk\s*=/i.test(head),
    toolsVersion: /<Project\b[^>]*\bToolsVersion\s*=/i.test(head),
    frameworkVersion: version,
    targetFramework: target,
  };
}

export function classifyCSharp(repo: string, files: readonly string[]): CSharpStack | null {
  const interesting = files.filter((file) => /\.(cs|csproj|sln|xaml)$/.test(file) || /(^|\/)packages\.config$/i.test(file) || /(^|\/)App\.config$/i.test(file));
  if (!interesting.some((file) => /\.(cs|csproj|sln|xaml)$/.test(file))) return null;
  const projects = files.filter((file) => file.endsWith(".csproj")).slice(0, 30).map((rel) => profileProject(rel, readText(path.join(repo, rel))));
  const packages = files.filter((file) => /(^|\/)packages\.config$/i.test(file));
  const solutions = files.filter((file) => file.endsWith(".sln"));
  const packageText = packages.map((rel) => readText(path.join(repo, rel))).join("\n");
  const projectText = projects.map((project) => readText(path.join(repo, project.rel))).join("\n");
  const netfxProjects = projects.filter((project) => project.frameworkVersion || (project.toolsVersion && !project.sdk));
  const sdkProjects = projects.filter((project) => project.sdk || (project.targetFramework && /^net(?!4)/i.test(project.targetFramework)));
  const netfx = netfxProjects.length > 0 || (packages.length > 0 && sdkProjects.length === 0 && projects.length > 0);
  const versions = netfxProjects.map((project) => project.frameworkVersion).filter((version): version is string => Boolean(version));
  const framework = versions.find((version) => version === "v4.7.2") ?? versions[0] ?? (netfx ? "v4.x" : sdkProjects.map((project) => project.targetFramework).find(Boolean) ?? null);
  const evidence = [...projects.map((project) => project.rel), ...solutions, ...packages].slice(0, 8);
  if (!evidence.length) evidence.push(...interesting.filter((file) => file.endsWith(".cs") || file.endsWith(".xaml")).slice(0, 8));
  const blob = `${packageText}\n${projectText}`;
  const testRunner: TestRunner = /nunit/i.test(blob) ? "nunit" : /xunit/i.test(blob) ? "xunit" : "vstest";
  const hasTests = files.some((file) => /(?:^|\/)[^/]*Tests?\.cs$/i.test(file) || /(?:^|\/)[^/]*Tests?\.csproj$/i.test(file));
  if (!netfx) {
    return { flavor: "sdk", framework, evidence: evidence.length ? evidence : interesting.slice(0, 8), netfx: null };
  }
  return {
    flavor: "netfx",
    framework,
    evidence,
    netfx: {
      flavor: "netfx",
      framework: framework ?? "v4.x",
      evidence,
      solution: solutions[0] ?? null,
      projects: projects.map((project) => project.rel),
      packagesConfig: packages.length > 0,
      testRunner,
      hasTests,
    },
  };
}

export function sdkCSharpGates(): GateSpec[] {
  return [
    { name: "dotnet-build", cmd: "dotnet build --nologo", required: true },
    { name: "dotnet-test", cmd: "dotnet test --nologo", required: true },
  ];
}

/** Preset for classic .NET Framework projects. MSBuild gates are required only on Windows. */
export function netfxGateSpecs(stack: NetFxStack, platform: NodeJS.Platform): GateSpec[] {
  const windows = platform === "win32";
  const gates: GateSpec[] = [];
  if (stack.packagesConfig || stack.solution) {
    gates.push({ name: "csharp-netfx-restore", cmd: "factory netfx-host nuget-restore --repo .", required: windows });
  }
  gates.push({ name: "csharp-netfx-msbuild", cmd: "factory netfx-host msbuild --repo .", required: windows });
  gates.push({ name: "wpf-netfx472-vstest", cmd: "factory netfx-host vstest --repo .", required: windows && stack.hasTests });
  gates.push({ name: "wpf-netfx472-check", cmd: "factory wpf-check --repo .", required: true });
  return gates;
}

export function windowsRunnerMessage(platform: string, gate: string, framework: string): string {
  return `Windows runner required for .NET Framework ${framework} (${gate}). This host is ${platform}. NuGet, MSBuild, and VSTest run on windows-latest, not here. Use template/workflows/wpf-netfx472-windows.yml. factory wpf-check still runs on this host.`;
}

function restoreTarget(stack: NetFxStack): string | null {
  return stack.solution ?? stack.projects[0] ?? null;
}

export function netfxToolCommand(repo: string, stack: NetFxStack, gate: NetFxGate): string | null {
  const target = restoreTarget(stack);
  if (gate === "nuget-restore") return target ? `nuget restore ${quoteArg(target)}` : null;
  if (gate === "msbuild") return target ? `msbuild ${quoteArg(target)} /p:Configuration=Release /t:Rebuild /m` : null;
  const dlls = findReleaseTestDlls(repo);
  if (!dlls.length) return null;
  const runner = stack.testRunner === "nunit" ? "nunit3-console" : stack.testRunner === "xunit" ? "xunit.console" : "vstest.console.exe";
  return `${runner} ${dlls.map(quoteArg).join(" ")}`;
}

function findReleaseTestDlls(repo: string): string[] {
  const found: string[] = [];
  const walk = (dir: string, depth: number): void => {
    if (depth > 8 || found.length > 40) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "obj") continue;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(abs, depth + 1);
      else if (/Tests?\.dll$/i.test(entry.name) && /[/\\]bin[/\\]Release[/\\]/i.test(abs)) found.push(abs);
    }
  };
  walk(repo, 0);
  return found;
}

export function runNetFxHost(repo: string, gate: NetFxGate, platform: NodeJS.Platform = process.platform): { exitCode: number; message: string } {
  const stack = classifyCSharp(repo, listBuildFiles(repo))?.netfx ?? null;
  if (!stack) return { exitCode: 1, message: "不是 .NET Framework 工程，没有 csharp-netfx / wpf-netfx472 门禁可跑。" };
  if (platform !== "win32") return { exitCode: 2, message: windowsRunnerMessage(platform, gate, stack.framework) };
  const command = netfxToolCommand(repo, stack, gate);
  if (!command) {
    if (gate === "vstest") return { exitCode: 0, message: "没有 bin/Release 下的测试程序集，跳过 VSTest。" };
    return { exitCode: 1, message: `${gate} 没有可执行的目标工程。` };
  }
  const result = runCommand(command, repo, process.env, 600_000);
  const message = `${command}\n${result.stdout}${result.stderr}`.trim();
  return { exitCode: result.exitCode, message };
}

function listBuildFiles(repo: string): string[] {
  const files: string[] = [];
  const skip = new Set(["bin", "obj", "node_modules", ".git", ".factory-runner", "packages"]);
  const walk = (dir: string, rel: string, depth: number): void => {
    if (depth > 6 || files.length > 2000) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || skip.has(entry.name)) continue;
      const next = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), next, depth + 1);
      else if (/\.(cs|csproj|sln|xaml|config)$/i.test(entry.name)) files.push(next.replace(/\\/g, "/"));
    }
  };
  walk(repo, "", 0);
  return files;
}
