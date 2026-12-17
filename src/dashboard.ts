import type { Ticket } from "./types.ts";

export const STATUS_COLUMNS = ["inbox", "ready", "triage", "plan", "awaiting-approval", "build", "verify", "pr", "needs-human", "refused", "cancelled", "done"] as const;

function cell(ticket: Ticket): string {
  return `${ticket.id} ${ticket.title} [${ticket.stageLabel ?? ticket.state}] risk=${ticket.risk ?? "-"}`;
}

export function renderStatus(tickets: readonly Ticket[], pause: string | null): string {
  const lines: string[] = ["# Factory status", ""];
  if (pause) lines.push(`PAUSE: ${pause}`, "");
  lines.push("## Inbox 收件箱", "");
  const inbox = tickets.filter((ticket) => ["ready", "awaiting-approval", "needs-human", "refused", "inbox"].includes(ticket.state));
  if (!inbox.length) lines.push("(empty)");
  for (const ticket of inbox) lines.push(`- ${cell(ticket)}`);
  lines.push("");
  for (const column of STATUS_COLUMNS) {
    const rows = tickets.filter((ticket) => ticket.state === column);
    lines.push(`## ${column} (${rows.length})`);
    for (const ticket of rows) lines.push(`- ${cell(ticket)}`);
    lines.push("");
  }
  return lines.join("\n");
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char] ?? char);
}

export function renderHtml(tickets: readonly Ticket[], pause: string | null): string {
  const columns = STATUS_COLUMNS.map((column) => {
    const rows = tickets.filter((ticket) => ticket.state === column);
    const items = rows.map((ticket) => `<li><strong>${escapeHtml(ticket.id)}</strong> ${escapeHtml(ticket.title)}<br><small>${escapeHtml(ticket.stageLabel ?? "")} risk=${escapeHtml(ticket.risk ?? "-")}</small></li>`).join("");
    return `<section><h2>${escapeHtml(column)} <span>${rows.length}</span></h2><ul>${items || "<li class='empty'>—</li>"}</ul></section>`;
  }).join("");
  const banner = pause ? `<p class="pause">${escapeHtml(pause)}</p>` : "";
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>Factory status</title>
<style>
  body { font: 15px/1.4 ui-sans-serif, sans-serif; margin: 24px; background: #f6f4ef; color: #1c1915; }
  h1 { font-size: 22px; }
  .board { display: flex; gap: 12px; overflow-x: auto; align-items: flex-start; }
  section { background: white; border: 1px solid #ddd6c8; border-radius: 8px; min-width: 180px; padding: 8px 12px; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .04em; margin: 4px 0 8px; }
  h2 span { color: #887e70; }
  ul { list-style: none; padding: 0; margin: 0; }
  li { background: #f3efe6; border-radius: 6px; padding: 8px; margin: 0 0 8px; }
  .empty { background: transparent; color: #887e70; }
  .pause { background: #f3d2b4; padding: 8px 12px; border-radius: 6px; }
</style>
</head>
<body>
<h1>软件工厂看板</h1>
${banner}
<div class="board">${columns}</div>
</body>
</html>
`;
}
