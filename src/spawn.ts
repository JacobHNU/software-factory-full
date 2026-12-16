import { spawnSync } from "node:child_process";
import path from "node:path";
import { packageRoot } from "./root.ts";
import type { AgentRequest, AgentResponse } from "./types.ts";

export function defaultAgentEntry(): string {
  return path.join(packageRoot(), "src", "agents", "entry.ts");
}

/** Run one role in its own process. The parent reads JSON; it does not import the role implementation. */
export function spawnAgent(request: AgentRequest, entry = defaultAgentEntry()): AgentResponse {
  const result = spawnSync(process.execPath, ["--experimental-strip-types", entry, request.role], {
    input: JSON.stringify(request),
    encoding: "utf8",
    cwd: request.worktree ?? request.repoDir,
    env: {
      ...process.env,
      FACTORY_ROLE: request.role,
      ...(request.ticket.port ? { FACTORY_PORT: String(request.ticket.port) } : {}),
    },
    timeout: 180_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.status !== 0 && !result.stdout?.trim()) {
    throw new Error(`agent ${request.role} exited ${result.status}: ${result.stderr}`);
  }
  const text = result.stdout ?? "";
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) {
    throw new Error(`agent ${request.role} returned no JSON: ${text.slice(0, 400)}\n${result.stderr}`);
  }
  const parsed = JSON.parse(text.slice(start, end + 1)) as AgentResponse;
  if (!parsed.pid) parsed.pid = result.pid ?? 0;
  return parsed;
}
