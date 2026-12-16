import fs from "node:fs";
import path from "node:path";
import { clearStage, leaveStage, loadChecklist, markItem } from "./checklist.ts";
import { loadRunner } from "./config.ts";
import { loadTicket, saveTicket } from "./store.ts";
import type { Ticket, TicketState } from "./types.ts";
import { FactoryError, stamp } from "./util.ts";

function mustState(ticket: Ticket, states: TicketState[], command: string): void {
  if (!states.includes(ticket.state)) {
    throw new FactoryError(`${command} is not valid from ${ticket.state}`, "command");
  }
}

export function readyTicket(repo: string, id: string): Ticket {
  const ticket = loadTicket(repo, id);
  mustState(ticket, ["inbox", "ready"], "ready");
  ticket.state = "ready";
  if (!ticket.labels.includes("factory:ready")) ticket.labels.push("factory:ready");
  ticket.stageLabel = "factory:ready";
  stamp(ticket, "ready");
  saveTicket(repo, ticket);
  return ticket;
}

export function approveTicket(repo: string, id: string): Ticket {
  const ticket = loadTicket(repo, id);
  mustState(ticket, ["awaiting-approval"], "approve");
  const def = loadChecklist();
  markItem(ticket, "plan", "approval_recorded", def);
  leaveStage(ticket, "plan", def);
  ticket.state = "build";
  ticket.approval = "human";
  ticket.stageLabel = "factory:building";
  ticket.notes.push("human approved");
  stamp(ticket, "approve");
  saveTicket(repo, ticket);
  return ticket;
}

export function reviseTicket(repo: string, id: string): Ticket {
  const ticket = loadTicket(repo, id);
  mustState(ticket, ["pr", "plan", "awaiting-approval", "verify"], "revise");
  if (ticket.state === "pr" || ticket.state === "verify") {
    clearStage(ticket, "build");
    clearStage(ticket, "verify");
    ticket.state = "build";
    ticket.stageLabel = "factory:building";
  } else {
    clearStage(ticket, "plan");
    ticket.state = "plan";
    ticket.stageLabel = "factory:planning";
  }
  ticket.notes.push("human revise");
  stamp(ticket, "revise");
  saveTicket(repo, ticket);
  return ticket;
}

export function retryTicket(repo: string, id: string): Ticket {
  const ticket = loadTicket(repo, id);
  mustState(ticket, ["needs-human"], "retry");
  ticket.verifyRejects = 0;
  ticket.criticRejects = 0;
  clearStage(ticket, "build");
  clearStage(ticket, "verify");
  ticket.state = "build";
  ticket.stageLabel = "factory:building";
  ticket.notes.push("human retry; reject budget reset");
  stamp(ticket, "retry");
  saveTicket(repo, ticket);
  return ticket;
}

export function cancelTicket(repo: string, id: string): Ticket {
  const ticket = loadTicket(repo, id);
  if (ticket.state === "done" || ticket.state === "cancelled") {
    throw new FactoryError(`cancel is not valid from ${ticket.state}`, "command");
  }
  ticket.state = "cancelled";
  ticket.stageLabel = "factory:cancelled";
  stamp(ticket, "cancel");
  saveTicket(repo, ticket);
  return ticket;
}

function pauseFile(repo: string): string {
  return path.join(repo, ".factory-runner", "pause.json");
}

export function readPause(repo: string): string | null {
  const file = pauseFile(repo);
  if (!fs.existsSync(file)) return null;
  const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as { reason?: string };
  return parsed.reason ?? null;
}

export function writePause(repo: string, reason: string): void {
  fs.mkdirSync(path.dirname(pauseFile(repo)), { recursive: true });
  fs.writeFileSync(pauseFile(repo), JSON.stringify({ reason, at: new Date().toISOString() }, null, 2) + "\n");
}

export function clearPause(repo: string): void {
  const file = pauseFile(repo);
  if (fs.existsSync(file)) fs.unlinkSync(file);
}

export function assertRunner(repo: string): void {
  loadRunner(repo);
}
