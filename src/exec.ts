import { spawnSync } from "node:child_process";

export interface CommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export function runCommand(command: string, cwd: string, env: NodeJS.ProcessEnv = process.env): CommandResult {
  const result = spawnSync("bash", ["-lc", command], {
    cwd,
    encoding: "utf8",
    env,
    timeout: 180_000,
  });
  return {
    exitCode: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: (result.stderr ?? "") + (result.error ? `\n${result.error.message}` : ""),
  };
}

export function git(cwd: string, args: string[]): CommandResult {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  return { exitCode: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

export function gitCommit(cwd: string, message: string, files: string[]): CommandResult {
  const add = git(cwd, ["add", "--", ...files]);
  if (add.exitCode !== 0) return add;
  return git(cwd, ["-c", "user.email=factory@example.invalid", "-c", "user.name=Software Factory", "-c", "commit.gpgsign=false", "commit", "-m", message]);
}
