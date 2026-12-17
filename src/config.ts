import fs from "node:fs";
import path from "node:path";
import { ALWAYS_PROTECTED } from "./charter.ts";
import { readRouteFile } from "./route-file.ts";
import type { GateSpec } from "./types.ts";
import { ensureDir, readJson, unique, writeJson } from "./util.ts";

export interface RoutineSpec {
  name: string;
  everySeconds: number;
  action: "pickup";
}

export interface RunnerConfig {
  gates: GateSpec[];
  concurrency: number;
  maxOpenFactoryPrs: number;
  autoApproveLowRisk: boolean;
  autoMerge: false;
  routes: Record<string, string>;
  routines: RoutineSpec[];
  protectedPaths: string[];
  allowCommands: string[];
  upstreamNote: string;
}

export function runnerDir(repo: string): string {
  return path.join(repo, ".factory-runner");
}

export function runnerPath(repo: string): string {
  return path.join(runnerDir(repo), "runner.json");
}

export const LANGUAGE_TOOLS = [
  "dotnet",
  "cmake",
  "ctest",
  "clang-tidy",
  "clang-format",
  "mvn",
  "mvnw",
  "gradle",
  "gradlew",
  "pytest",
  "ruff",
  "mypy",
  "pyright",
  "python",
  "nuget",
  "msbuild",
  "vstest.console.exe",
  "vstest",
  "nunit3-console",
  "xunit.console",
  "factory",
];

export const DEFAULT_ALLOW = ["bun", "make", "bash", "node", "git", "true", "python3", ...LANGUAGE_TOOLS];

export function defaultRunner(): RunnerConfig {
  return {
    gates: [
      { name: "typecheck", cmd: "bun run typecheck", required: true },
      { name: "test", cmd: "bun test", required: true },
    ],
    concurrency: 3,
    maxOpenFactoryPrs: 3,
    autoApproveLowRisk: true,
    autoMerge: false,
    routes: {
      bug: "bug-to-pr",
      docs: "docs-to-pr",
      feature: "bug-to-pr",
      dependency: "bug-to-pr",
      security: "bug-to-pr",
      test: "bug-to-pr",
    },
    routines: [{ name: "pickup-ready", everySeconds: 15, action: "pickup" }],
    protectedPaths: [...ALWAYS_PROTECTED],
    allowCommands: [...DEFAULT_ALLOW],
    upstreamNote:
      "Local gate profile runs typecheck and test. The upstream skills-validate gate needs uvx and a network fetch, so it is not required for an offline run. audit is optional upstream and is not a delivery gate here.",
  };
}

interface RepoFactoryConfig {
  protectedPaths?: string[];
  riskPolicy?: { autoApproveLowRisk?: boolean };
  concurrency?: number;
  maxOpenFactoryPrs?: number;
  gates?: GateSpec[];
}

export function loadRunner(repo: string): RunnerConfig {
  const file = runnerPath(repo);
  if (!fs.existsSync(file)) {
    throw new Error(`missing ${file}. Run: factory init --repo ${repo}`);
  }
  const runner = readJson<RunnerConfig>(file);
  const cfgPath = path.join(repo, ".factory", "config.json");
  if (fs.existsSync(cfgPath)) {
    const cfg = readJson<RepoFactoryConfig>(cfgPath);
    if (Array.isArray(cfg.protectedPaths)) runner.protectedPaths = unique([...(runner.protectedPaths ?? []), ...cfg.protectedPaths]);
    if (typeof cfg.riskPolicy?.autoApproveLowRisk === "boolean") runner.autoApproveLowRisk = cfg.riskPolicy.autoApproveLowRisk;
    if (typeof cfg.concurrency === "number") runner.concurrency = cfg.concurrency;
    if (typeof cfg.maxOpenFactoryPrs === "number") runner.maxOpenFactoryPrs = cfg.maxOpenFactoryPrs;
  }
  const routeFile = readRouteFile(repo);
  runner.protectedPaths = unique([...(runner.protectedPaths ?? []), ...(routeFile?.protected ?? []), ...ALWAYS_PROTECTED]);
  runner.allowCommands = unique([...(runner.allowCommands?.length ? runner.allowCommands : []), ...DEFAULT_ALLOW]);
  runner.autoMerge = false;
  return runner;
}

export function saveRunner(repo: string, config: RunnerConfig): void {
  ensureDir(runnerDir(repo));
  writeJson(runnerPath(repo), config);
}

export function ensureGitExclude(repo: string): void {
  const exclude = path.join(repo, ".git", "info", "exclude");
  if (!fs.existsSync(path.dirname(exclude))) return;
  const line = ".factory-runner/";
  const current = fs.existsSync(exclude) ? fs.readFileSync(exclude, "utf8") : "";
  if (!current.includes(line)) fs.appendFileSync(exclude, `\n${line}\n`);
}
