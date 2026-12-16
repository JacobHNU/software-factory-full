import fs from "node:fs";
import path from "node:path";
import { runnerDir, loadRunner } from "./config.ts";
import { runTicket } from "./pipeline.ts";
import { listTickets } from "./store.ts";
import { ensureDir, readJson, writeJson } from "./util.ts";

interface RoutineState {
  [name: string]: string;
}

function statePath(repo: string): string {
  return path.join(runnerDir(repo), "routines.json");
}

function loadState(repo: string): RoutineState {
  const file = statePath(repo);
  if (!fs.existsSync(file)) return {};
  return readJson<RoutineState>(file);
}

/** Start ready tickets while the in-review cap and the concurrency pool allow it. */
export function pickupReady(repo: string): string[] {
  const started: string[] = [];
  const ready = listTickets(repo).filter((ticket) => ticket.state === "ready");
  for (const ticket of ready) {
    const before = ticket.state;
    const after = runTicket(repo, ticket.id);
    if (after.state !== before || after.notes.at(-1)?.includes("STOP_IF")) started.push(ticket.id);
    if (after.notes.at(-1)?.includes("STOP_IF") || after.notes.at(-1)?.includes("concurrency limit")) break;
  }
  return started;
}

/**
 * Local scheduler tick. A routine runs when `now - lastRun >= everySeconds`.
 * This is the pickup loop a human can cron, not a comment pretending to be a clock.
 */
export function tickRoutines(repo: string, now = new Date()): { ran: string[]; started: string[] } {
  const config = loadRunner(repo);
  const state = loadState(repo);
  const ran: string[] = [];
  const started: string[] = [];
  for (const routine of config.routines) {
    const last = state[routine.name] ? Date.parse(state[routine.name]!) : 0;
    if (now.getTime() - last < routine.everySeconds * 1000) continue;
    if (routine.action === "pickup") started.push(...pickupReady(repo));
    state[routine.name] = now.toISOString();
    ran.push(routine.name);
  }
  ensureDir(runnerDir(repo));
  writeJson(statePath(repo), state);
  return { ran, started };
}
