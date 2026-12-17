import { classifyChange, protectionHit, tierRank } from "./charter.ts";
import { uncoveredDesignItems } from "./design.ts";
import { commandAllowed } from "./gates.ts";
import { analyzeShell } from "./shell.ts";
import type { AgentRequest, AgentResponse, RiskTier } from "./types.ts";

/**
 * Plan critic. Separate from the planner: it only reads the plan and the charter.
 * It does not edit files and it does not trust the planner's risk when the charter ranks higher.
 */
export function runCritic(request: AgentRequest): AgentResponse {
  const plan = request.ticket.plan;
  const problems: string[] = [];
  if (!plan) {
    problems.push("no plan");
    return { ok: false, notes: [], problems };
  }
  if (!plan.files.length) problems.push("plan lists no files");
  if (!plan.acceptance.length) problems.push("plan lists no acceptance check");
  for (const check of plan.acceptance) {
    if (!check.command.trim()) problems.push(`${check.id} has no command`);
    else if (!commandAllowed(check.command, request.allowCommands)) {
      problems.push(`${check.id}: \`${check.command}\` is not a command build or verify may run`);
    } else if (analyzeShell(check.command).dangerous) {
      problems.push(`${check.id}: command is a dangerous git operation`);
    }
  }
  for (const file of plan.files) {
    const hit = protectionHit(file, request.protectedPaths);
    if (hit) problems.push(`${file} is a protected path (${hit})`);
  }
  const charter = classifyChange({
    paths: plan.files,
    type: request.ticket.type,
    majorBump: request.ticket.majorBump,
    lowConfidence: plan.confidence === "low" || request.ticket.lowConfidence,
    protectedPaths: request.protectedPaths,
    autoApproveLowRisk: true,
  });
  if (charter.tier === "refused") {
    problems.push(`charter refuses this plan: ${charter.reason}`);
  } else if (tierRank(plan.risk) < tierRank(charter.tier as RiskTier)) {
    problems.push(`plan risk ${plan.risk} is lower than the charter tier ${charter.tier}`);
  }
  for (const heading of request.lessonHeadings) {
    if (!plan.lessonsConsulted.includes(heading)) problems.push(`plan did not acknowledge lesson: ${heading}`);
  }
  for (const item of uncoveredDesignItems(request.designs ?? [], plan.acceptance)) {
    problems.push(`plan does not cover design acceptance: ${item}`);
  }
  if (!plan.testsJustification.trim() && !plan.files.some((file) => file.includes(".test."))) {
    problems.push("plan neither updates a test nor justifies why");
  }
  return { ok: problems.length === 0, notes: problems.slice(), problems, plan };
}
