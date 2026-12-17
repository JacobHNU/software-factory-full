import fs from "node:fs";
import path from "node:path";
import { uncoveredDesignItems } from "./design.ts";
import { git, runCommand } from "./exec.ts";
import { runConfiguredGates } from "./gates.ts";
import type { AcceptanceCheck, AgentRequest, AgentResponse, VerificationRecord } from "./types.ts";

function checkAcceptance(check: AcceptanceCheck, result: { exitCode: number; stdout: string; stderr: string }): boolean {
  const expected = check.expectExit ?? 0;
  if (result.exitCode !== expected) return false;
  const flags = check.stdoutMustMatch?.includes("(?m)") || check.stdoutMustNotMatch?.includes("(?m)") ? "m" : "";
  const strip = (pattern: string) => pattern.replace(/\(\?m\)/g, "");
  if (check.stdoutMustMatch && !new RegExp(strip(check.stdoutMustMatch), flags).test(result.stdout)) return false;
  if (check.stdoutMustNotMatch && new RegExp(strip(check.stdoutMustNotMatch), flags).test(result.stdout)) return false;
  return true;
}

function proveWithdrawal(worktree: string, baseRef: string, files: readonly string[], check: () => boolean): AgentResponse["withdrawal"] {
  const targets = files.filter((file) => !file.endsWith(".md") && !file.includes(".test."));
  if (!targets.length) {
    return { performed: false, failedWhenWithdrawn: false, detail: "no implementation file to withdraw" };
  }
  const saved = new Map<string, string>();
  try {
    for (const file of targets) {
      const abs = path.join(worktree, file);
      saved.set(file, fs.readFileSync(abs, "utf8"));
      const base = git(worktree, ["show", `${baseRef}:${file}`]);
      if (base.exitCode !== 0) {
        return { performed: false, failedWhenWithdrawn: false, detail: `git show ${baseRef}:${file} failed` };
      }
      fs.writeFileSync(abs, base.stdout);
    }
    const stillPasses = check();
    return {
      performed: true,
      failedWhenWithdrawn: !stillPasses,
      detail: stillPasses ? "withdrawn tree still passed the acceptance checks" : "withdrawn tree failed the acceptance checks",
    };
  } finally {
    for (const [file, content] of saved) fs.writeFileSync(path.join(worktree, file), content);
  }
}

/** Verifier process. It runs commands and returns exit codes. It does not apply patches. */
export function runVerifier(request: AgentRequest): AgentResponse {
  const cwd = request.worktree ?? request.repoDir;
  const env = {
    ...process.env,
    ...(request.ticket.port ? { FACTORY_PORT: String(request.ticket.port) } : {}),
  };
  const gates = runConfiguredGates(cwd, request.gates, env);
  const verified: VerificationRecord[] = [
    {
      kind: "gate",
      name: "gates",
      command: request.gates.map((gate) => gate.cmd).join(" && ") || "(none)",
      exitCode: gates.exitCode,
      ok: gates.status === "GREEN",
      required: true,
      detail: `${gates.line}\n${gates.details.join("\n")}`.slice(0, 2000),
    },
  ];
  if (gates.exitCode !== 0) {
    return { ok: true, notes: ["gates red"], verified, verdict: "reject" };
  }
  const plan = request.ticket.plan;
  if (!plan) return { ok: false, notes: ["verifier has no plan"], verified, verdict: "reject" };

  for (const check of plan.acceptance) {
    const result = runCommand(check.command, cwd, env);
    const ok = checkAcceptance(check, result);
    verified.push({
      kind: "acceptance",
      name: check.id,
      command: check.command,
      exitCode: result.exitCode,
      ok,
      required: true,
      detail: `${result.stdout}\n${result.stderr}`.slice(0, 1500),
    });
    if (!ok) {
      return { ok: true, notes: [`acceptance ${check.id} failed`], verified, verdict: "reject" };
    }
  }

  if (request.designs?.length) {
    const missing = uncoveredDesignItems(request.designs, plan.acceptance);
    const covered = missing.length === 0;
    verified.push({
      kind: "acceptance",
      name: "design-coverage",
      command: "design-coverage",
      exitCode: covered ? 0 : 1,
      ok: covered,
      required: true,
      detail: covered ? "design acceptance criteria are covered by the plan" : missing.join("; "),
    });
    if (!covered) return { ok: true, notes: ["design coverage failed"], verified, verdict: "reject" };
  }

  let withdrawal: AgentResponse["withdrawal"];
  if (plan.proveWithdrawal) {
    withdrawal = proveWithdrawal(cwd, request.baseRef, plan.files, () =>
      plan.acceptance.every((check) => checkAcceptance(check, runCommand(check.command, cwd, env))),
    );
  }

  let holdout: AgentResponse["holdout"];
  if (request.holdoutFile) {
    const result = runCommand(`bun test ${JSON.stringify(request.holdoutFile)}`, cwd, env);
    holdout = { ran: true, exitCode: result.exitCode };
    verified.push({
      kind: "holdout",
      name: "holdout",
      command: `bun test ${request.holdoutFile}`,
      exitCode: result.exitCode,
      ok: result.exitCode === 0,
      required: true,
      detail: `${result.stdout}\n${result.stderr}`.slice(0, 1500),
    });
  }

  return { ok: true, notes: [], verified, withdrawal, holdout, verdict: "pass" };
}
