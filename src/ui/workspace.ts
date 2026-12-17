import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { initRepo } from "../init.ts";
import { importIssues } from "../issues.ts";
import { readLessons } from "../memory.ts";
import { runTicket } from "../pipeline.ts";
import { packageRoot } from "../root.ts";
import { readyTicket } from "../commands.ts";
import { requestMerge } from "../delivery.ts";
import { loadTicket } from "../store.ts";
import { git } from "../exec.ts";
import { ensureBaselineCommit } from "../worktree.ts";

export function ensureBunOnPath(): void {
  const bun = path.join(os.homedir(), ".bun", "bin");
  const parts = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  if (!parts.includes(bun)) process.env.PATH = `${bun}${path.delimiter}${process.env.PATH ?? ""}`;
}

export function demoWorkspaceDir(): string {
  return path.join(packageRoot(), ".factory-ui", "splitbill");
}

export interface InstallStatus {
  ok: boolean;
  attempted: boolean;
  detail: string;
}

export interface PreparedWorkspace {
  repo: string;
  fresh: boolean;
  imported: string[];
  install: InstallStatus;
}

export interface DemoStep {
  id: string;
  state?: string;
  risk?: string | null;
  approval?: string | null;
  verifyRejects?: number;
  note?: string;
  error?: string;
}

export interface DemoRun {
  imported: string[];
  install: InstallStatus;
  steps: DemoStep[];
  merge: { merged: false; reason: string } | null;
  lessons: string;
}

const DEMO_IDS = ["03", "02", "05", "06"];

function copySplitbill(source: string, target: string): void {
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(source, target, {
    recursive: true,
    filter: (src) => {
      const base = path.basename(src);
      return base !== "node_modules" && base !== ".git";
    },
  });
}

export function ensureDependencies(repo: string): InstallStatus {
  ensureBunOnPath();
  const pkg = path.join(repo, "package.json");
  if (!fs.existsSync(pkg)) return { ok: true, attempted: false, detail: "没有 package.json，跳过安装。" };
  if (fs.existsSync(path.join(repo, "node_modules"))) return { ok: true, attempted: false, detail: "依赖已安装。" };
  const which = spawnSync("bash", ["-lc", "command -v bun"], { encoding: "utf8" });
  if (which.status !== 0) return { ok: false, attempted: false, detail: "未找到 bun。门禁若调用 bun，运行会失败。" };
  const install = spawnSync("bun", ["install", "--frozen-lockfile"], { cwd: repo, encoding: "utf8", timeout: 180_000 });
  if (install.status === 0) return { ok: true, attempted: true, detail: "已执行 bun install。" };
  const tail = `${install.stderr ?? ""}\n${install.stdout ?? ""}`.trim().split("\n").slice(-8).join("\n");
  return { ok: false, attempted: true, detail: tail || "bun install 失败。" };
}

function ensureOwnGitRepo(target: string): void {
  const gitPath = path.join(target, ".git");
  if (fs.existsSync(gitPath)) return;
  const init = git(target, ["init", "-b", "main"]);
  if (init.exitCode !== 0) throw new Error(init.stderr || "git init failed for the demo workspace");
}

export function prepareDemoWorkspace(target = demoWorkspaceDir(), options: { install?: boolean } = {}): PreparedWorkspace {
  ensureBunOnPath();
  const source = path.join(packageRoot(), "examples", "splitbill");
  if (!fs.existsSync(path.join(source, "package.json"))) throw new Error(`missing splitbill example at ${source}`);
  const fresh = !fs.existsSync(path.join(target, "package.json"));
  if (fresh) copySplitbill(source, target);
  // A folder inside another checkout is still "inside a work tree". Init our own .git
  // before any commit, or ensureBaselineCommit would record the parent repository.
  ensureOwnGitRepo(target);
  ensureBaselineCommit(target);
  const toplevel = git(target, ["rev-parse", "--show-toplevel"]);
  if (toplevel.exitCode !== 0 || path.resolve(toplevel.stdout.trim()) !== path.resolve(target)) {
    throw new Error(`demo workspace ${target} is still inside another git repository`);
  }
  initRepo(target);
  const imported = importIssues(target);
  const install = options.install === false
    ? { ok: true, attempted: false, detail: "跳过安装。" }
    : ensureDependencies(target);
  return { repo: path.resolve(target), fresh, imported, install };
}

export function canResetDemo(repo: string, managedDemo: boolean): boolean {
  return managedDemo && path.resolve(repo) === path.resolve(demoWorkspaceDir());
}

export function resetDemoWorkspace(options: { install?: boolean } = {}): PreparedWorkspace {
  const dir = demoWorkspaceDir();
  fs.rmSync(dir, { recursive: true, force: true });
  return prepareDemoWorkspace(dir, options);
}

export function runScriptedDemo(repo: string, options: { install?: boolean } = {}): DemoRun {
  const install = options.install === false
    ? { ok: true, attempted: false, detail: "跳过安装。" }
    : ensureDependencies(repo);
  initRepo(repo);
  const imported = importIssues(repo);
  const steps: DemoStep[] = [];
  for (const id of DEMO_IDS) {
    let current;
    try {
      current = loadTicket(repo, id);
    } catch {
      steps.push({ id, error: `没有工单 ${id}。` });
      continue;
    }
    try {
      if (current.state === "inbox" || current.state === "ready") readyTicket(repo, id);
      const after = runTicket(repo, id);
      steps.push({
        id,
        state: after.state,
        risk: after.risk,
        approval: after.approval,
        verifyRejects: after.verifyRejects,
        note: after.notes.at(-1) ?? "",
      });
    } catch (error) {
      steps.push({ id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  let merge: DemoRun["merge"] = null;
  try {
    merge = requestMerge(repo, "03");
  } catch {
    merge = null;
  }
  return { imported, install, steps, merge, lessons: readLessons(repo) };
}
