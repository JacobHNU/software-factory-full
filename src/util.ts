import fs from "node:fs";
import path from "node:path";
import type { TicketState } from "./types.ts";

export class FactoryError extends Error {
  readonly code: string;
  constructor(message: string, code: string) {
    super(message);
    this.name = "FactoryError";
    this.code = code;
  }
}

export function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

export function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, "utf8")) as T;
}

export function writeJson(file: string, value: unknown): void {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
}

export function unique(items: string[]): string[] {
  return [...new Set(items)];
}

export function stamp(ticket: { history: { state: TicketState; action: string; at: string }[]; state: TicketState; updatedAt: string }, action: string): void {
  ticket.history.push({ state: ticket.state, action, at: new Date().toISOString() });
  ticket.updatedAt = new Date().toISOString();
}
