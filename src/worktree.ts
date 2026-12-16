import fs from "node:fs";
import path from "node:path";
import { ensureGitExclude, runnerDir } from "./config.ts";
import { git } from "./exec.ts";
import { rememberPort, writePortFile } from "./ports.ts";
import { ensureDir } from "./util.ts";

export function worktreePath(repo: string, id: string): string {
  return path.join(runnerDir(repo), "worktrees", id);
}

export function branchName(id: string): string {
  return `factory/issue-${id}`;
}

export function ensureWorktree(repo: string, id: string): { dir: string; branch: string; port: number } {
  ensureGitExclude(repo);
  const dest = worktreePath(repo, id);
  const branch = branchName(id);
  if (!fs.existsSync(path.join(dest, ".git")) && !fs.existsSync(dest)) {
    ensureDir(path.dirname(dest));
    const hasBranch = git(repo, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]);
    if (hasBranch.exitCode !== 0) {
      const created = git(repo, ["branch", branch]);
      if (created.exitCode !== 0) throw new Error(created.stderr || `failed to create ${branch}`);
    }
    const added = git(repo, ["worktree", "add", dest, branch]);
    if (added.exitCode !== 0) throw new Error(added.stderr || `worktree add failed for ${id}`);
  }
  const nodeModules = path.join(repo, "node_modules");
  const linked = path.join(dest, "node_modules");
  if (fs.existsSync(nodeModules) && !fs.existsSync(linked)) {
    fs.symlinkSync(nodeModules, linked, "dir");
  }
  const port = rememberPort(repo, id);
  writePortFile(dest, port);
  return { dir: dest, branch, port };
}

/** Make a directory a git repo with one baseline commit when it does not have one yet. */
export function ensureBaselineCommit(repo: string): void {
  const inside = git(repo, ["rev-parse", "--is-inside-work-tree"]);
  if (inside.stdout.trim() !== "true") {
    const init = git(repo, ["init", "-b", "main"]);
    if (init.exitCode !== 0) throw new Error(init.stderr || "git init failed");
  }
  git(repo, ["config", "user.email", "factory@example.invalid"]);
  git(repo, ["config", "user.name", "Software Factory"]);
  const status = git(repo, ["status", "--porcelain"]);
  if (!status.stdout.trim()) return;
  const add = git(repo, ["add", "-A"]);
  if (add.exitCode !== 0) throw new Error(add.stderr || "git add failed");
  const commit = git(repo, ["-c", "user.email=factory@example.invalid", "-c", "user.name=Software Factory", "-c", "commit.gpgsign=false", "commit", "-m", "baseline"]);
  if (commit.exitCode !== 0) throw new Error(commit.stderr || "git commit failed");
}

export function porcelain(cwd: string): string[] {
  const result = git(cwd, ["status", "--porcelain", "-uall"]);
  if (result.exitCode !== 0) throw new Error(result.stderr || "git status failed");
  const files: string[] = [];
  for (const line of result.stdout.split("\n")) {
    if (!line.trim()) continue;
    const raw = line.slice(3).trim();
    const file = raw.includes(" -> ") ? (raw.split(" -> ").pop() ?? raw) : raw;
    if (file === ".factory-port" || file === "node_modules" || file.startsWith("node_modules/") || file.startsWith(".factory-runner/")) continue;
    files.push(file);
  }
  return files;
}
