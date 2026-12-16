import path from "node:path";
import { runCommand } from "./exec.ts";
import type { GateSpec } from "./types.ts";

export interface GateSummary {
  status: "GREEN" | "RED" | "MISCONFIGURED";
  passed: number;
  failed: number;
  skipped: number;
  failedGates: string[];
  line: string;
  exitCode: number;
  details: string[];
}

/** Run each configured gate and emit the one summary line the runner trusts. */
export function runConfiguredGates(cwd: string, gates: readonly GateSpec[], env: NodeJS.ProcessEnv = process.env): GateSummary {
  if (!gates.length) {
    const line = "FACTORY_GATES: status=MISCONFIGURED passed=0 failed=0 skipped=0 failed_gates=no-gates-defined";
    return { status: "MISCONFIGURED", passed: 0, failed: 0, skipped: 0, failedGates: ["no-gates-defined"], line, exitCode: 2, details: [] };
  }
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  const failedGates: string[] = [];
  const details: string[] = [];
  for (const gate of gates) {
    const result = runCommand(gate.cmd, cwd, env);
    if (result.exitCode === 0) {
      passed++;
      details.push(`PASS ${gate.name}`);
    } else if (gate.required) {
      failed++;
      failedGates.push(gate.name);
      details.push(`FAIL ${gate.name} exit=${result.exitCode}\n${(result.stdout + result.stderr).slice(-800)}`);
    } else {
      skipped++;
      failedGates.push(gate.name);
      details.push(`SKIP ${gate.name} exit=${result.exitCode}`);
    }
  }
  const status = failed > 0 ? "RED" : "GREEN";
  const line = `FACTORY_GATES: status=${status} passed=${passed} failed=${failed} skipped=${skipped} failed_gates=${failedGates.join(",") || "-"}`;
  return { status, passed, failed, skipped, failedGates, line, exitCode: failed > 0 ? 1 : 0, details };
}

export function commandAllowed(command: string, allow: readonly string[]): boolean {
  const token = command.trim().split(/\s+/)[0] ?? "";
  if (!token) return false;
  const base = path.basename(token);
  return allow.includes(token) || allow.includes(base);
}

const LINE_RE = /FACTORY_GATES:\s*status=(\w+)\s+passed=(\d+)\s+failed=(\d+)\s+skipped=(\d+)\s+failed_gates=(\S*)/;

export function parseGateLine(output: string): { status: string; passed: number; failed: number; skipped: number } | null {
  const match = output.match(LINE_RE);
  if (!match) return null;
  return { status: match[1]!, passed: Number(match[2]), failed: Number(match[3]), skipped: Number(match[4]) };
}
