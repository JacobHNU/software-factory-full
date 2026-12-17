export type RiskTier = "low" | "medium" | "high";
export type DesignTarget = "backend" | "web" | "wpf" | "unknown";

export interface DesignBrief {
  slug: string;
  target: DesignTarget;
  summary: string;
  acceptance: { id: string; text: string }[];
  images: string[];
  contracts: string[];
  prismRegion: string | null;
}
export type Approval = "auto" | "human" | "refused";
export type Confidence = "low" | "high";
export type TicketType = "bug" | "docs" | "dependency" | "feature" | "security" | "test";

export type TicketState =
  | "inbox"
  | "ready"
  | "triage"
  | "plan"
  | "awaiting-approval"
  | "build"
  | "verify"
  | "pr"
  | "refused"
  | "needs-human"
  | "cancelled"
  | "done";

export interface AcceptanceCheck {
  id: string;
  text: string;
  command: string;
  expectExit?: number;
  stdoutMustMatch?: string;
  stdoutMustNotMatch?: string;
}

export interface Plan {
  summary: string;
  files: string[];
  acceptance: AcceptanceCheck[];
  proveWithdrawal: boolean;
  testsJustification: string;
  risk: RiskTier;
  confidence: Confidence;
  domainSkills: string[];
  lessonsConsulted: string[];
  humanChecks: string[];
}

export interface FileWrite {
  path: string;
  content: string;
}

export interface VerificationRecord {
  kind: "gate" | "acceptance" | "holdout";
  name: string;
  command: string;
  exitCode: number;
  ok: boolean;
  required: boolean;
  detail?: string;
}

export interface WithdrawalProof {
  performed: boolean;
  failedWhenWithdrawn: boolean;
  detail: string;
}

/** Advisory model output. It never sets exit codes, approval, or autoMerge. */
export interface AiAdvice {
  role: "triage" | "plan" | "diagnosis" | "review";
  mode: "live" | "offline";
  model: string;
  at: string;
  summary: string;
  impact: string;
  riskReason: string;
  changePlan: string[];
  files: string[];
  diagnosis: string;
  suggestions: string[];
  reviewComments: string[];
  regressions: string[];
  rollbackAdvice: string;
  confidence: "low" | "medium" | "high";
  blocked: boolean;
  blockReason: string;
  constraints: string[];
  degraded: boolean;
}

export interface Ticket {
  id: string;
  title: string;
  body: string;
  type: TicketType;
  state: TicketState;
  labels: string[];
  stageLabel: string | null;
  paths: string[];
  risk: RiskTier | null;
  approval: Approval | null;
  confidence: Confidence | null;
  majorBump: boolean;
  lowConfidence: boolean;
  checklist: Record<string, string[]>;
  verifyRejects: number;
  criticRejects: number;
  notes: string[];
  plan: Plan | null;
  workflow: string | null;
  port: number | null;
  worktree: string | null;
  branch: string | null;
  reportPath: string | null;
  fixtureId: string | null;
  designPack: string | null;
  designDocs: string[];
  history: { state: TicketState; action: string; at: string }[];
  verified: VerificationRecord[];
  claimedGreen: boolean;
  autoMerge: false;
  withdrawal: WithdrawalProof | null;
  agentRuns: { role: string; pid: number }[];
  ai?: Partial<Record<AiAdvice["role"], AiAdvice>>;
  createdAt: string;
  updatedAt: string;
}

export interface GateSpec {
  name: string;
  cmd: string;
  required: boolean;
}

export interface AgentRequest {
  role: "triage" | "plan" | "critic" | "build" | "verify";
  ticket: Ticket;
  repoDir: string;
  worktree: string | null;
  lessonText: string;
  lessonHeadings: string[];
  protectedPaths: string[];
  allowCommands: string[];
  gates: GateSpec[];
  baseRef: string;
  holdoutFile: string | null;
  skillPaths: string[];
  context: string;
  designs?: DesignBrief[];
}

export interface AgentResponse {
  ok: boolean;
  notes: string[];
  paths?: string[];
  plan?: Plan;
  writes?: FileWrite[];
  claimedGreen?: boolean;
  problems?: string[];
  verdict?: "pass" | "reject";
  verified?: VerificationRecord[];
  withdrawal?: WithdrawalProof;
  holdout?: { ran: boolean; exitCode: number };
  confidence?: Confidence;
  majorBump?: boolean;
  pid?: number;
}

export interface Classification {
  tier: RiskTier | "refused";
  approval: Approval;
  reason: string;
  hits: string[];
}

export function blankTicket(partial: Partial<Ticket> & { id: string }): Ticket {
  const now = new Date().toISOString();
  return {
    id: partial.id,
    title: partial.title ?? partial.id,
    body: partial.body ?? "",
    type: partial.type ?? "bug",
    state: partial.state ?? "inbox",
    labels: partial.labels ?? [],
    stageLabel: partial.stageLabel ?? null,
    paths: partial.paths ?? [],
    risk: partial.risk ?? null,
    approval: partial.approval ?? null,
    confidence: partial.confidence ?? null,
    majorBump: partial.majorBump ?? false,
    lowConfidence: partial.lowConfidence ?? false,
    checklist: partial.checklist ?? {},
    verifyRejects: partial.verifyRejects ?? 0,
    criticRejects: partial.criticRejects ?? 0,
    notes: partial.notes ?? [],
    plan: partial.plan ?? null,
    workflow: partial.workflow ?? null,
    port: partial.port ?? null,
    worktree: partial.worktree ?? null,
    branch: partial.branch ?? null,
    reportPath: partial.reportPath ?? null,
    fixtureId: partial.fixtureId ?? null,
    designPack: partial.designPack ?? null,
    designDocs: partial.designDocs ?? [],
    history: partial.history ?? [],
    verified: partial.verified ?? [],
    claimedGreen: partial.claimedGreen ?? false,
    autoMerge: false,
    withdrawal: partial.withdrawal ?? null,
    agentRuns: partial.agentRuns ?? [],
    createdAt: partial.createdAt ?? now,
    updatedAt: now,
  };
}
