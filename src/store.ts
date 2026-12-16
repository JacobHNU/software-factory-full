import fs from "node:fs";
import path from "node:path";
import { runnerDir } from "./config.ts";
import { blankTicket, type Ticket } from "./types.ts";
import { ensureDir, readJson, writeJson } from "./util.ts";

export function ticketDir(repo: string): string {
  return path.join(runnerDir(repo), "tickets");
}

export function ticketPath(repo: string, id: string): string {
  return path.join(ticketDir(repo), `${id}.json`);
}

export function saveTicket(repo: string, ticket: Ticket): void {
  ticket.updatedAt = new Date().toISOString();
  writeJson(ticketPath(repo, ticket.id), ticket);
}

export function loadTicket(repo: string, id: string): Ticket {
  const file = ticketPath(repo, id);
  if (!fs.existsSync(file)) throw new Error(`no ticket ${id}`);
  return readJson<Ticket>(file);
}

export function listTickets(repo: string): Ticket[] {
  const dir = ticketDir(repo);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => readJson<Ticket>(path.join(dir, name)))
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function putTicket(repo: string, partial: Partial<Ticket> & { id: string }): Ticket {
  ensureDir(ticketDir(repo));
  const ticket = blankTicket(partial);
  saveTicket(repo, ticket);
  return ticket;
}
