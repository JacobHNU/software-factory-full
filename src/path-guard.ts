import path from "node:path";
import { protectionHit } from "./charter.ts";
import { toRepoRelative } from "./glob.ts";
import { analyzeShell } from "./shell.ts";

export interface GuardDecision {
  exitCode: 0 | 2;
  reason: string;
}

const DYNAMIC_PREFIXES = ["src/auth", ".factory", ".claude", ".agents", ".github", ".holdout."];

function mentionsProtected(script: string): string | null {
  for (const prefix of DYNAMIC_PREFIXES) {
    if (script.includes(prefix)) return prefix;
  }
  return null;
}

function holdoutHit(abs: string, holdoutDir: string | undefined): boolean {
  if (!holdoutDir) return false;
  const hold = path.resolve(holdoutDir);
  return abs === hold || abs.startsWith(hold + path.sep);
}

/**
 * Decide whether a tool call may proceed.
 * Exit 2 blocks. Invalid JSON fails closed. Shell writes are inspected, not only Edit/Write paths,
 * so `sed -i` and `>` into a protected file are blocked even when they never arrive as an Edit event.
 */
export function evaluateGuard(
  input: unknown,
  projectDir: string,
  protectedPaths: readonly string[],
  holdoutDir?: string,
): GuardDecision {
  if (typeof input !== "object" || input === null) {
    return { exitCode: 2, reason: "guard-paths: blocked, could not parse the hook input (fails closed)" };
  }
  const record = input as { tool_name?: unknown; tool_input?: unknown };
  const tool = typeof record.tool_name === "string" ? record.tool_name : "";
  const toolInput = (typeof record.tool_input === "object" && record.tool_input !== null
    ? record.tool_input
    : {}) as Record<string, unknown>;

  if (!tool) {
    return { exitCode: 2, reason: "guard-paths: blocked, missing tool_name (fails closed)" };
  }

  if (tool === "Bash") {
    const command = typeof toolInput.command === "string" ? toolInput.command : "";
    if (!command.trim()) {
      return { exitCode: 2, reason: "guard-paths: blocked, empty shell command (fails closed)" };
    }
    const analysis = analyzeShell(command);
    if (analysis.dangerous) {
      return { exitCode: 2, reason: `guard-paths: blocked dangerous git: ${analysis.dangerous}` };
    }
    if (analysis.dynamic) {
      const hit = mentionsProtected(command);
      if (hit) {
        return { exitCode: 2, reason: `guard-paths: blocked interpreter snippet that names protected path "${hit}"` };
      }
    }
    for (const target of analysis.writes) {
      const blocked = blockPath(target, projectDir, protectedPaths, holdoutDir);
      if (blocked) return blocked;
    }
    return { exitCode: 0, reason: "allow" };
  }

  if (tool === "Edit" || tool === "Write" || tool === "MultiEdit") {
    const paths: string[] = [];
    for (const key of ["file_path", "path"]) {
      if (typeof toolInput[key] === "string") paths.push(toolInput[key]);
    }
    if (Array.isArray(toolInput.edits)) {
      for (const edit of toolInput.edits) {
        if (typeof edit === "object" && edit !== null && typeof (edit as { file_path?: unknown }).file_path === "string") {
          paths.push((edit as { file_path: string }).file_path);
        }
      }
    }
    if (!paths.length) {
      return { exitCode: 2, reason: `guard-paths: blocked, ${tool} has no path (fails closed)` };
    }
    for (const target of paths) {
      const blocked = blockPath(target, projectDir, protectedPaths, holdoutDir);
      if (blocked) return blocked;
    }
    return { exitCode: 0, reason: "allow" };
  }

  return { exitCode: 0, reason: "allow" };
}

function blockPath(
  target: string,
  projectDir: string,
  protectedPaths: readonly string[],
  holdoutDir: string | undefined,
): GuardDecision | null {
  const located = toRepoRelative(projectDir, target);
  if (located.abs && holdoutHit(located.abs, holdoutDir)) {
    return { exitCode: 2, reason: `guard-paths: blocked write to holdout ${target}` };
  }
  if (located.rel.includes(".holdout.")) {
    return { exitCode: 2, reason: `guard-paths: blocked write to holdout file ${target}` };
  }
  if (located.escaped) return null;
  const hit = protectionHit(located.rel, protectedPaths);
  if (hit) {
    return { exitCode: 2, reason: `guard-paths: "${located.rel}" matches protected path "${hit}"` };
  }
  return null;
}
