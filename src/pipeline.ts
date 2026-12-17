import fs from "node:fs";
import path from "node:path";
import { adviseTicket } from "./aiops.ts";
import { recordBuildArtifact } from "./artifacts.ts";
import { clearStage, leaveStage, loadChecklist, markItem } from "./checklist.ts";
import { classifyChange, decideApproval } from "./charter.ts";
import { clearPause, writePause } from "./commands.ts";
import type { RunnerConfig } from "./config.ts";
import { loadRunner } from "./config.ts";
import { buildContext } from "./context.ts";
import { designsForTicket } from "./design.ts";
import { packageRoot } from "./root.ts";
import { writeReport } from "./delivery.ts";
import { git, gitCommit } from "./exec.ts";
import { judgeVerification } from "./judge.ts";
import { appendLesson, lessonHeadings, readLessons } from "./memory.ts";
import { evaluateGuard } from "./path-guard.ts";
import { RunPool } from "./pool.ts";
import { holdoutDir, touchesMoney, writeMoneyHoldout } from "./holdout.ts";
import { loadTicket, listTickets, saveTicket } from "./store.ts";
import { spawnAgent } from "./spawn.ts";
import type { AgentRequest, AgentResponse, AiAdvice, Ticket, TicketState } from "./types.ts";
import { FactoryError, stamp } from "./util.ts";
import { ensureWorktree, porcelain } from "./worktree.ts";
import { loadWorkflow, type Workflow } from "./workflows.ts";

const RELEASE: ReadonlySet<TicketState> = new Set([
  "inbox",
  "ready",
  "plan",
  "awaiting-approval",
  "pr",
  "refused",
  "needs-human",
  "cancelled",
  "done",
]);

function note(ticket: Ticket, text: string): void {
  ticket.notes.push(text);
}

function withAdvice(repo: string, ticket: Ticket, role: AiAdvice["role"]): Ticket {
  try {
    adviseTicket(repo, ticket, role);
  } catch (error) {
    note(ticket, `ai ${role} unavailable: ${error instanceof Error ? error.message : String(error)}`);
  }
  return ticket;
}

function agentRequest(role: AgentRequest["role"], repo: string, ticket: Ticket, config: RunnerConfig, workflowHoldout: string | null): AgentRequest {
  const lessons = readLessons(repo);
  const paths = ticket.plan?.files ?? ticket.paths;
  const context = buildContext(repo, role, paths, packageRoot(), {
    ticketBody: ticket.body,
    designPack: ticket.designPack,
    designDocs: ticket.designDocs,
  });
  return {
    role,
    ticket,
    repoDir: repo,
    worktree: ticket.worktree,
    lessonText: lessons,
    lessonHeadings: lessonHeadings(lessons),
    protectedPaths: config.protectedPaths,
    allowCommands: config.allowCommands,
    gates: config.gates,
    baseRef: "main",
    holdoutFile: workflowHoldout,
    skillPaths: context.skillPaths,
    context: context.text,
    designs: designsForTicket(repo, ticket),
  };
}

function rememberRun(ticket: Ticket, role: string, response: AgentResponse): void {
  ticket.agentRuns.push({ role, pid: response.pid ?? 0 });
}

function reproducible(ticket: Ticket): boolean {
  if (ticket.fixtureId) return true;
  if (/```|steps to reproduce/i.test(ticket.body)) return true;
  // A named file plus a written description is enough to try. An empty body is not.
  return ticket.body.trim().length > 0 && ticket.paths.length > 0;
}

function selectWorkflow(ticket: Ticket, config: RunnerConfig, approval: string): Workflow {
  if (approval === "refused") return loadWorkflow("protected-refusal");
  const name = config.routes[ticket.type] ?? "bug-to-pr";
  return loadWorkflow(name);
}

function park(repo: string, ticket: Ticket, reason: string): Ticket {
  note(ticket, reason);
  ticket.state = "needs-human";
  ticket.stageLabel = "factory:needs-human";
  stamp(ticket, "needs-human");
  appendLesson(repo, ticket);
  return ticket;
}

function triage(repo: string, config: RunnerConfig, ticket: Ticket, entry?: string): Ticket {
  const def = loadChecklist();
  clearStage(ticket, "triage");
  const response = spawnAgent(agentRequest("triage", repo, ticket, config, null), entry);
  rememberRun(ticket, "triage", response);
  if (response.paths?.length && ticket.paths.length === 0) ticket.paths = response.paths;
  if (response.majorBump) ticket.majorBump = true;
  if (response.confidence === "low") ticket.lowConfidence = true;
  ticket.confidence = ticket.lowConfidence ? "low" : "high";

  const classification = classifyChange({
    paths: ticket.paths,
    type: ticket.type,
    majorBump: ticket.majorBump,
    lowConfidence: ticket.lowConfidence,
    protectedPaths: config.protectedPaths,
    autoApproveLowRisk: config.autoApproveLowRisk,
  });
  if (reproducible(ticket)) markItem(ticket, "triage", "issue_reproducible", def);
  if (ticket.paths.length) markItem(ticket, "triage", "scope_known", def);
  markItem(ticket, "triage", "protected_paths_checked", def);

  if (classification.approval === "refused") {
    ticket.workflow = "protected-refusal";
    ticket.risk = null;
    ticket.approval = "refused";
    ticket.state = "refused";
    ticket.stageLabel = "factory:needs-human";
    note(ticket, `refused at triage: ${classification.reason}`);
    stamp(ticket, "refuse");
    appendLesson(repo, ticket);
    return withAdvice(repo, ticket, "triage");
  }

  const missing = ["issue_reproducible", "scope_known", "protected_paths_checked"].filter((item) => !(ticket.checklist.triage ?? []).includes(item));
  if (missing.length) return withAdvice(repo, park(repo, ticket, `triage checklist incomplete: ${missing.join(", ")}`), "triage");

  const workflow = selectWorkflow(ticket, config, classification.approval);
  ticket.workflow = workflow.name;
  ticket.risk = classification.tier === "refused" ? null : classification.tier;
  ticket.approval = classification.approval;
  ticket.state = "plan";
  ticket.stageLabel = workflow.steps.plan?.label ?? "factory:planning";
  note(ticket, `classified: ${classification.tier} (${classification.reason})`);
  stamp(ticket, "triage");
  return withAdvice(repo, ticket, "triage");
}

function plan(repo: string, config: RunnerConfig, ticket: Ticket, entry?: string): Ticket {
  const def = loadChecklist();
  const workflow = loadWorkflow(ticket.workflow ?? "bug-to-pr");
  clearStage(ticket, "plan");
  const planned = spawnAgent(agentRequest("plan", repo, ticket, config, null), entry);
  rememberRun(ticket, "plan", planned);
  if (!planned.plan) return withAdvice(repo, park(repo, ticket, "planner returned no plan"), "plan");
  ticket.plan = planned.plan;
  if (planned.plan.confidence === "low") ticket.lowConfidence = true;
  ticket.confidence = ticket.lowConfidence || planned.plan.confidence === "low" ? "low" : "high";

  const criticized = spawnAgent(agentRequest("critic", repo, ticket, config, null), entry);
  rememberRun(ticket, "critic", criticized);
  if (!criticized.ok) {
    ticket.criticRejects += 1;
    note(ticket, `plan critic: ${(criticized.problems ?? criticized.notes).join("; ")}`);
    if (ticket.criticRejects > workflow.questions) return withAdvice(repo, park(repo, ticket, "plan critic reject limit reached"), "plan");
    ticket.state = "plan";
    stamp(ticket, "critic-reject");
    return withAdvice(repo, ticket, "plan");
  }
  markItem(ticket, "plan", "critic_accepted", def);
  if (ticket.plan.acceptance.length) markItem(ticket, "plan", "acceptance_criteria_written", def);
  if (ticket.plan.risk) markItem(ticket, "plan", "risk_assigned", def);

  const classification = classifyChange({
    paths: ticket.plan.files,
    type: ticket.type,
    majorBump: ticket.majorBump,
    lowConfidence: ticket.confidence === "low",
    protectedPaths: config.protectedPaths,
    autoApproveLowRisk: config.autoApproveLowRisk,
  });
  if (classification.approval === "refused") {
    ticket.state = "refused";
    ticket.approval = "refused";
    ticket.stageLabel = "factory:needs-human";
    note(ticket, `refused after plan: ${classification.reason}`);
    stamp(ticket, "refuse");
    appendLesson(repo, ticket);
    return withAdvice(repo, ticket, "plan");
  }
  ticket.risk = classification.tier === "refused" ? ticket.risk : classification.tier;
  const approval = decideApproval(classification, ticket.confidence ?? "high", config.autoApproveLowRisk);
  ticket.approval = approval;
  if (approval === "auto") {
    markItem(ticket, "plan", "approval_recorded", def);
    try {
      leaveStage(ticket, "plan", def);
    } catch (error) {
      return withAdvice(repo, park(repo, ticket, error instanceof Error ? error.message : String(error)), "plan");
    }
    ticket.state = "build";
    ticket.stageLabel = workflow.steps.build?.label ?? "factory:building";
    note(ticket, `auto-approved: ${classification.reason}`);
    stamp(ticket, "auto-approve");
    return withAdvice(repo, ticket, "plan");
  }
  ticket.state = "awaiting-approval";
  ticket.stageLabel = "factory:awaiting-approval";
  note(ticket, `awaiting human approval: ${classification.reason}`);
  stamp(ticket, "needs-approve");
  return withAdvice(repo, ticket, "plan");
}

function applyWrites(repo: string, ticket: Ticket, response: AgentResponse): string | null {
  const root = ticket.worktree ?? repo;
  for (const write of response.writes ?? []) {
    const decision = evaluateGuard(
      { tool_name: "Write", tool_input: { file_path: write.path } },
      root,
      loadRunner(repo).protectedPaths,
      holdoutDir(repo),
    );
    if (decision.exitCode !== 0) return decision.reason;
    if (ticket.plan && !ticket.plan.files.includes(write.path)) {
      return `refusing out-of-scope write ${write.path}`;
    }
    const abs = path.join(root, write.path);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, write.content);
  }
  return null;
}

function scopeProblem(repo: string, config: RunnerConfig, ticket: Ticket): string | null {
  if (!ticket.worktree || !ticket.plan) return "missing worktree or plan";
  const changed = porcelain(ticket.worktree);
  const extras = changed.filter((file) => !ticket.plan!.files.includes(file));
  if (extras.length) return `diff outside the plan: ${extras.join(", ")}`;
  for (const file of changed) {
    const decision = evaluateGuard(
      { tool_name: "Write", tool_input: { file_path: file } },
      ticket.worktree,
      config.protectedPaths,
      holdoutDir(repo),
    );
    if (decision.exitCode !== 0) return decision.reason;
  }
  return null;
}

function prove(repo: string, config: RunnerConfig, ticket: Ticket, workflow: Workflow, entry?: string): Ticket {
  const def = loadChecklist();
  let holdout: string | null = null;
  if (ticket.worktree && ticket.plan && touchesMoney(ticket.plan.files)) {
    holdout = writeMoneyHoldout(repo, ticket.worktree);
  }
  const response = spawnAgent(agentRequest("verify", repo, ticket, config, holdout), entry);
  rememberRun(ticket, "verify", response);
  ticket.verified = response.verified ?? [];
  ticket.withdrawal = response.withdrawal ?? null;
  const judgment = judgeVerification(response, ticket.plan!);
  if (judgment === "reject") {
    ticket.verifyRejects += 1;
    clearStage(ticket, "verify");
    note(ticket, `verify reject #${ticket.verifyRejects}; builder claimedGreen=${ticket.claimedGreen}; decision uses exit codes`);
    if (ticket.verifyRejects > workflow.rejects) return withAdvice(repo, park(repo, ticket, "verify reject limit reached"), "diagnosis");
    ticket.state = "build";
    ticket.stageLabel = workflow.steps.build?.label ?? "factory:building";
    stamp(ticket, "verify-reject");
    return withAdvice(repo, ticket, "diagnosis");
  }
  if (workflow.order.includes("verify")) {
    markItem(ticket, "verify", "gates_green", def);
    markItem(ticket, "verify", "acceptance_proven", def);
    if (ticket.plan?.proveWithdrawal) markItem(ticket, "verify", "impl_withdrawn_once", def);
    try {
      leaveStage(ticket, "verify", def);
    } catch (error) {
      return park(repo, ticket, error instanceof Error ? error.message : String(error));
    }
  }
  return deliver(repo, ticket, workflow, def);
}

function deliver(repo: string, ticket: Ticket, workflow: Workflow, def: ReturnType<typeof loadChecklist>): Ticket {
  if (!ticket.worktree) return park(repo, ticket, "no worktree to deliver");
  const files = porcelain(ticket.worktree).filter((file) => ticket.plan?.files.includes(file));
  if (!files.length) return park(repo, ticket, "nothing to commit");
  const committed = gitCommit(ticket.worktree, `factory: ${ticket.id} ${ticket.title}\n\n${ticket.plan?.summary ?? ""}`, files);
  if (committed.exitCode !== 0) return park(repo, ticket, `commit failed: ${committed.stderr}`);
  markItem(ticket, "pr", "evidence_section_filled", def);
  markItem(ticket, "pr", "human_checklist_listed", def);
  markItem(ticket, "pr", "auto_merge_off", def);
  try {
    leaveStage(ticket, "pr", def);
  } catch (error) {
    return park(repo, ticket, error instanceof Error ? error.message : String(error));
  }
  ticket.state = "pr";
  ticket.stageLabel = workflow.steps.pr?.label ?? "factory:in-review";
  try {
    recordBuildArtifact(repo, ticket);
  } catch (error) {
    note(ticket, `artifact failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  withAdvice(repo, ticket, "review");
  writeReport(repo, ticket);
  stamp(ticket, "deliver");
  appendLesson(repo, ticket);
  return ticket;
}

function build(repo: string, config: RunnerConfig, ticket: Ticket, entry?: string): Ticket {
  const def = loadChecklist();
  const workflow = loadWorkflow(ticket.workflow ?? "bug-to-pr");
  clearStage(ticket, "build");
  const tree = ensureWorktree(repo, ticket.id);
  ticket.worktree = tree.dir;
  ticket.branch = tree.branch;
  ticket.port = tree.port;
  const response = spawnAgent(agentRequest("build", repo, ticket, config, null), entry);
  rememberRun(ticket, "build", response);
  ticket.claimedGreen = Boolean(response.claimedGreen);
  if (!response.ok) return park(repo, ticket, response.notes.join("; ") || "build agent failed");
  const blocked = applyWrites(repo, ticket, response);
  if (blocked) return park(repo, ticket, blocked);
  const scope = scopeProblem(repo, config, ticket);
  if (scope) {
    if (ticket.worktree) {
      const changed = porcelain(ticket.worktree);
      for (const file of changed) {
        const decision = evaluateGuard({ tool_name: "Write", tool_input: { file_path: file } }, ticket.worktree, config.protectedPaths, holdoutDir(repo));
        if (decision.exitCode !== 0) git(ticket.worktree, ["checkout", "--", file]);
      }
    }
    return park(repo, ticket, scope);
  }
  markItem(ticket, "build", "diff_in_scope", def);
  if (ticket.plan?.testsJustification || (ticket.plan?.files ?? []).some((file) => file.includes(".test."))) {
    markItem(ticket, "build", "tests_updated_or_justified", def);
  }
  try {
    leaveStage(ticket, "build", def);
  } catch (error) {
    return park(repo, ticket, error instanceof Error ? error.message : String(error));
  }
  const next = workflow.steps.build?.next;
  if (next === "verify") {
    ticket.state = "verify";
    ticket.stageLabel = workflow.steps.verify?.label ?? "factory:verifying";
    stamp(ticket, "build");
    return ticket;
  }
  stamp(ticket, "build");
  return prove(repo, config, ticket, workflow, entry);
}

function verify(repo: string, config: RunnerConfig, ticket: Ticket, entry?: string): Ticket {
  const workflow = loadWorkflow(ticket.workflow ?? "bug-to-pr");
  stamp(ticket, "verify");
  return prove(repo, config, ticket, workflow, entry);
}

export interface RunOptions {
  agentEntry?: string;
}

/**
 * Run a ticket until it waits for a human, reaches review, or is refused.
 * Verification is a child process. This function never treats the builder's claimedGreen as a result.
 */
export function runTicket(repo: string, id: string, options: RunOptions = {}): Ticket {
  const config = loadRunner(repo);
  let ticket = loadTicket(repo, id);
  const pool = new RunPool(repo, config.concurrency);
  let held = false;
  try {
    for (let step = 0; step < 24; step++) {
      if (RELEASE.has(ticket.state) && ticket.state !== "ready" && ticket.state !== "plan") break;
      if (ticket.state === "inbox" || ticket.state === "awaiting-approval") break;
      const before = ticket.state;
      if (ticket.state === "ready") {
        const open = listTickets(repo).filter((item) => item.state === "pr").length;
        if (open >= config.maxOpenFactoryPrs) {
          const reason = `STOP_IF: ${open} factory PRs are already in review (max ${config.maxOpenFactoryPrs})`;
          writePause(repo, reason);
          note(ticket, reason);
          saveTicket(repo, ticket);
          break;
        }
        clearPause(repo);
        if (!pool.tryAcquire(ticket.id)) {
          note(ticket, `concurrency limit ${config.concurrency} reached`);
          saveTicket(repo, ticket);
          break;
        }
        held = true;
        ticket = triage(repo, config, ticket, options.agentEntry);
      } else if (ticket.state === "plan") {
        if (!held) {
          if (!pool.tryAcquire(ticket.id)) {
            note(ticket, `concurrency limit ${config.concurrency} reached`);
            saveTicket(repo, ticket);
            break;
          }
          held = true;
        }
        ticket = plan(repo, config, ticket, options.agentEntry);
      } else if (ticket.state === "build") {
        if (!held) {
          if (!pool.tryAcquire(ticket.id)) {
            note(ticket, `concurrency limit ${config.concurrency} reached`);
            saveTicket(repo, ticket);
            break;
          }
          held = true;
        }
        ticket = build(repo, config, ticket, options.agentEntry);
      } else if (ticket.state === "verify") {
        ticket = verify(repo, config, ticket, options.agentEntry);
      } else {
        break;
      }
      saveTicket(repo, ticket);
      if (ticket.state === before) break;
    }
  } catch (error) {
    if (error instanceof FactoryError) {
      ticket = park(repo, ticket, error.message);
      saveTicket(repo, ticket);
    } else {
      throw error;
    }
  } finally {
    if (held) pool.release(ticket.id);
  }
  return loadTicket(repo, id);
}
