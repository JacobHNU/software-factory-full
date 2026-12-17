import fs from "node:fs";
import path from "node:path";
import { putTicket } from "./store.ts";
import type { Ticket, TicketType } from "./types.ts";

export function inferPaths(input: { title: string; body: string; type: TicketType }): string[] {
  const text = `${input.title}\n${input.body}`;
  const area = text.match(/## Area\s*\n+([A-Za-z0-9_-]+)/)?.[1]?.toLowerCase();
  if (area === "auth" || /src\/auth/.test(text)) return ["src/auth/permissions.ts"];
  if (input.type === "dependency") return ["package.json"];
  if (input.type === "docs") return ["README.md"];
  if (area === "export" || (/csv/i.test(input.title) && /amount|cents|export/i.test(text))) return ["src/csv.ts"];
  if (area === "money" || /splitCents|remainder|loses a cent/i.test(text)) return ["src/money/cents.ts"];
  const found = new Set<string>();
  for (const match of text.matchAll(/`(src\/[^`*\n]+\.ts)`/g)) found.add(match[1]!);
  if (found.size) return [...found];
  return [];
}

export function parseIssueMarkdown(file: string): Partial<Ticket> & { id: string } {
  const text = fs.readFileSync(file, "utf8");
  const front = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  const head = front?.[1] ?? "";
  const body = (front?.[2] ?? text).trim();
  const title = head.match(/title:\s*"?(.+?)"?\s*$/m)?.[1]?.trim() ?? path.basename(file);
  const labelsRaw = head.match(/labels:\s*\[([^\]]*)\]/)?.[1] ?? "";
  const labels = labelsRaw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const id = path.basename(file).match(/^(\d+)/)?.[1] ?? path.basename(file, ".md");
  const type: TicketType = labels.includes("docs")
    ? "docs"
    : labels.includes("dependency")
      ? "dependency"
      : labels.includes("security")
        ? "security"
        : labels.includes("feature")
          ? "feature"
          : "bug";
  const majorBump = type === "dependency" && /major|latest \d+\.x|->\s*latest/i.test(`${title}\n${body}`);
  const designPack = head.match(/^designPack:\s*"?([^"\n]+)"?\s*$/m)?.[1]?.trim() ?? null;
  const designDocsRaw = head.match(/^designDocs:\s*\[([^\]]*)\]/m)?.[1] ?? "";
  const designDocs = designDocsRaw
    .split(",")
    .map((part) => part.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
  return {
    id,
    title,
    body,
    type,
    labels,
    majorBump,
    lowConfidence: /low[- ]confidence/i.test(body),
    paths: inferPaths({ title, body, type }),
    designPack,
    designDocs,
  };
}

export function importIssues(repo: string): string[] {
  const dir = path.join(repo, ".factory", "issues");
  if (!fs.existsSync(dir)) return [];
  const ids: string[] = [];
  for (const name of fs.readdirSync(dir).filter((file) => file.endsWith(".md")).sort()) {
    const parsed = parseIssueMarkdown(path.join(dir, name));
    const existing = path.join(repo, ".factory-runner", "tickets", `${parsed.id}.json`);
    if (fs.existsSync(existing)) {
      ids.push(parsed.id);
      continue;
    }
    putTicket(repo, parsed);
    ids.push(parsed.id);
  }
  return ids;
}
