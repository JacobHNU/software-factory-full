import { spawnSync } from "node:child_process";

export interface CommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** bash on POSIX, cmd.exe on win32. Callers keep writing one command string. */
export function shellInvocation(platform: NodeJS.Platform, command: string, env: NodeJS.ProcessEnv = process.env): { file: string; args: string[] } {
  if (platform === "win32") return { file: env.ComSpec || "cmd.exe", args: ["/d", "/s", "/c", command] };
  return { file: "bash", args: ["-lc", command] };
}

export function runCommand(command: string, cwd: string, env: NodeJS.ProcessEnv = process.env, timeout = 180_000): CommandResult {
  const shell = shellInvocation(process.platform, command, env);
  const result = spawnSync(shell.file, shell.args, {
    cwd,
    encoding: "utf8",
    env,
    timeout,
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
