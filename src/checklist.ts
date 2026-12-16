import fs from "node:fs";
import path from "node:path";
import { packageRoot } from "./root.ts";
import type { Ticket } from "./types.ts";
import { FactoryError } from "./util.ts";

export function loadChecklist(root = packageRoot()): Record<string, string[]> {
  const file = path.join(root, "template", "checklists", "stages.json");
  return JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, string[]>;
}

export function requiredItems(stage: string, ticket: Ticket, def: Record<string, string[]>): string[] {
  const base = def[stage] ?? [];
  if (stage === "verify" && ticket.plan && !ticket.plan.proveWithdrawal) {
    return base.filter((item) => item !== "impl_withdrawn_once");
  }
  return [...base];
}

export function markItem(ticket: Ticket, stage: string, item: string, def: Record<string, string[]>): void {
  const allowed = def[stage] ?? [];
  if (!allowed.includes(item)) {
    throw new FactoryError(`unknown checklist item ${stage}.${item}`, "checklist");
  }
  const current = new Set(ticket.checklist[stage] ?? []);
  current.add(item);
  ticket.checklist[stage] = [...current];
}

export function missingItems(ticket: Ticket, stage: string, def: Record<string, string[]>): string[] {
  const have = new Set(ticket.checklist[stage] ?? []);
  return requiredItems(stage, ticket, def).filter((item) => !have.has(item));
}

export function leaveStage(ticket: Ticket, stage: string, def: Record<string, string[]>): void {
  const missing = missingItems(ticket, stage, def);
  if (missing.length) {
    throw new FactoryError(`checklist incomplete for ${stage}: ${missing.join(", ")}`, "checklist");
  }
}

export function clearStage(ticket: Ticket, stage: string): void {
  ticket.checklist[stage] = [];
}
