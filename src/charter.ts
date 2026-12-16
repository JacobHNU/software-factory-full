import { matchesAny } from "./glob.ts";
import type { Approval, Classification, Confidence, RiskTier, TicketType } from "./types.ts";

/** Always protected, even when a repo config forgets them. */
export const ALWAYS_PROTECTED = [".claude/**", ".agents/**", ".factory/**", ".github/**", "src/auth/**"] as const;

const LOCKFILES = new Set(["bun.lock", "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml"]);

export function protectionHit(rel: string, configured: readonly string[]): string | null {
  const norm = rel.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!norm || norm === ".factory/runs" || norm.startsWith(".factory/runs/")) return null;
  if (norm === ".factory-runner" || norm.startsWith(".factory-runner/")) return null;
  return matchesAny(norm, [...configured, ...ALWAYS_PROTECTED]);
}

export function isLockfileExempt(rel: string, type: TicketType | string): boolean {
  return type === "dependency" && LOCKFILES.has(rel);
}

function moduleOf(filePath: string): string | null {
  if (!filePath.startsWith("src/")) return null;
  const seg = filePath.slice(4).split("/")[0] ?? "";
  if (!seg) return null;
  return seg.replace(/\.tsx?$/, "");
}

export interface ClassifyInput {
  paths: readonly string[];
  type: TicketType | string;
  majorBump: boolean;
  lowConfidence: boolean;
  protectedPaths: readonly string[];
  autoApproveLowRisk: boolean;
}

/**
 * Charter decision. Protected paths are refused here, not queued for a later approve.
 * Major bumps and low confidence are high and wait for a human.
 */
export function classifyChange(input: ClassifyInput): Classification {
  const hits = input.paths.filter((p) => !isLockfileExempt(p, input.type) && protectionHit(p, input.protectedPaths));
  if (hits.length) {
    return {
      tier: "refused",
      approval: "refused",
      reason: `protected path: ${hits.join(", ")}`,
      hits,
    };
  }
  if (input.majorBump || input.lowConfidence) {
    return {
      tier: "high",
      approval: "human",
      reason: input.majorBump ? "dependency major-version bump" : "planner confidence is low",
      hits: [],
    };
  }
  const auto = input.autoApproveLowRisk ? "auto" : "human";
  if (input.type === "docs" || input.type === "test") {
    return { tier: "low", approval: auto as Approval, reason: `${input.type} only`, hits: [] };
  }
  if (input.type === "dependency") {
    return { tier: "medium", approval: "human", reason: "dependency minor or patch bump", hits: [] };
  }
  const modules = new Set(input.paths.map(moduleOf).filter((m): m is string => Boolean(m)));
  const apiOrDb = input.paths.some((p) => p.includes("src/routes/") || p.startsWith("src/db"));
  if (input.paths.length === 0) {
    return { tier: "medium", approval: "human", reason: "scope unclear", hits: [] };
  }
  if (modules.size > 1 || apiOrDb) {
    return { tier: "medium", approval: "human", reason: "more than one module, or an API/database change", hits: [] };
  }
  return { tier: "low", approval: auto as Approval, reason: "single non-protected module", hits: [] };
}

export function decideApproval(
  classification: Classification,
  confidence: Confidence,
  autoApproveLowRisk: boolean,
): Approval {
  if (classification.approval === "refused") return "refused";
  if (classification.tier === "high" || classification.tier === "medium") return "human";
  if (confidence === "low") return "human";
  if (!autoApproveLowRisk) return "human";
  return classification.approval;
}

export function tierRank(tier: RiskTier): number {
  if (tier === "low") return 0;
  if (tier === "medium") return 1;
  return 2;
}
