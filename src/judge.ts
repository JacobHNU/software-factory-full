import type { AgentResponse, Plan } from "./types.ts";

/**
 * The parent decides from exit codes recorded by the verifier process.
 * `verdict` and the builder's claimedGreen are ignored on purpose:
 * the process that wrote the code does not grade it, and a string "pass" is not evidence.
 */
export function judgeVerification(response: AgentResponse, plan: Plan): "pass" | "reject" {
  const verified = response.verified ?? [];
  const gates = verified.filter((item) => item.kind === "gate");
  if (!gates.length) return "reject";
  if (gates.some((item) => item.required && item.exitCode !== 0)) return "reject";
  for (const check of plan.acceptance) {
    const found = verified.find((item) => item.kind === "acceptance" && item.name === check.id);
    if (!found) return "reject";
    const expected = check.expectExit ?? 0;
    if (found.exitCode !== expected || !found.ok) return "reject";
  }
  const design = verified.find((item) => item.kind === "acceptance" && item.name === "design-coverage");
  if (design && (design.exitCode !== 0 || !design.ok)) return "reject";
  if (response.holdout?.ran && response.holdout.exitCode !== 0) return "reject";
  if (plan.proveWithdrawal && !response.withdrawal?.failedWhenWithdrawn) return "reject";
  return "pass";
}
