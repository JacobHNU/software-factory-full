import fs from "node:fs";
import path from "node:path";
import { runnerDir } from "./config.ts";
import type { Ticket } from "./types.ts";
import { ensureDir } from "./util.ts";

export function lessonsPath(repo: string): string {
  return path.join(runnerDir(repo), "memory", "lessons.md");
}

export function readLessons(repo: string): string {
  const file = lessonsPath(repo);
  if (!fs.existsSync(file)) return "";
  return fs.readFileSync(file, "utf8");
}

export function lessonHeadings(markdown: string): string[] {
  return markdown
    .split("\n")
    .filter((line) => line.startsWith("## "))
    .map((line) => line.slice(3).trim());
}

export function lessonEntries(markdown: string): { heading: string; body: string }[] {
  const entries: { heading: string; body: string }[] = [];
  let heading = "";
  let body: string[] = [];
  const flush = (): void => {
    if (!heading) return;
    entries.push({ heading, body: body.join("\n").trim() });
    heading = "";
    body = [];
  };
  for (const line of markdown.split(/\r?\n/)) {
    if (line.startsWith("## ")) {
      flush();
      heading = line.slice(3).trim();
      continue;
    }
    if (heading) body.push(line);
  }
  flush();
  return entries;
}

export function importLessons(repo: string, markdown: string): { added: string[]; skipped: string[] } {
  const added: string[] = [];
  const skipped: string[] = [];
  for (const entry of lessonEntries(markdown)) {
    if (appendCustomLesson(repo, entry.heading, entry.body)) added.push(entry.heading);
    else skipped.push(entry.heading);
  }
  return { added, skipped };
}

export function lessonBody(ticket: Ticket): string {
  if (ticket.paths.some((file) => file.includes("src/money"))) {
    return "Uneven splits must hand leftover cents to the earliest members in order. check-cents fails on 1000/3 until splitCents distributes the remainder. Unit tests that only split even amounts stay green either way.";
  }
  if (ticket.paths.some((file) => file.includes("csv"))) {
    return "Format cents at the output edge. CSV export must print two decimals. A test that only checks the header row does not catch raw integers.";
  }
  if (ticket.state === "refused") {
    return `Ticket ${ticket.id} was refused at triage because it required a protected path. Do not plan around that refusal.`;
  }
  if (ticket.state === "needs-human") {
    return `Ticket ${ticket.id} parked as needs-human after ${ticket.verifyRejects} verify rejects or a human gate. Do not loop it again without a person.`;
  }
  return `Ticket ${ticket.id} (${ticket.type}) reached ${ticket.state}. Follow the same workflow and charter rules.`;
}

export function appendCustomLesson(repo: string, heading: string, body: string): boolean {
  const safeHeading = heading.replace(/[\r\n]/g, " ").trim();
  if (!safeHeading) return false;
  const file = lessonsPath(repo);
  ensureDir(path.dirname(file));
  const existing = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "# Lessons\n\nWritten by the runner after a ticket stops. The next plan must name the headings it read.\n";
  if (existing.includes(`## ${safeHeading}`)) return false;
  const lines = body
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => (line.startsWith("- ") ? line : `- ${line}`));
  fs.writeFileSync(file, `${existing.trimEnd()}\n\n## ${safeHeading}\n\n${lines.join("\n")}\n`);
  return true;
}

export function appendLesson(repo: string, ticket: Ticket): void {
  const file = lessonsPath(repo);
  ensureDir(path.dirname(file));
  const heading = `issue ${ticket.id} (${ticket.type}) → ${ticket.state}`;
  const existing = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "# Lessons\n\nWritten by the runner after a ticket stops. The next plan must name the headings it read.\n";
  if (existing.includes(`## ${heading}`)) return;
  const block = `\n## ${heading}\n\n- ${lessonBody(ticket)}\n`;
  fs.writeFileSync(file, existing.trimEnd() + "\n" + block);
}
