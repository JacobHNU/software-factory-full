import fs from "node:fs";
import path from "node:path";
import { loadRunner, runnerDir } from "./config.ts";
import { loadTicket } from "./store.ts";
import type { Ticket } from "./types.ts";
import { ensureDir } from "./util.ts";

export function renderReport(ticket: Ticket): string {
  const machine = ticket.verified.length
    ? ticket.verified.map((item) => `- \`${item.command}\` → exit ${item.exitCode}${item.ok ? "" : " (failed)"} (${item.kind}:${item.name})`)
    : ["- (no commands recorded)"];
  const human = ticket.plan?.humanChecks?.length ? ticket.plan.humanChecks : ["Diff matches the plan's file list.", "Product judgment the gates do not cover."];
  const review = ticket.ai?.review;
  const advisory = review
    ? [
        "",
        "### AI 代码评审（辅助，不参与门禁）",
        `- mode: ${review.mode} · model: ${review.model}`,
        `- ${review.summary}`,
        ...review.reviewComments.map((line) => `- ${line}`),
        ...review.regressions.map((line) => `- 回归：${line}`),
        `- 回滚建议：${review.rollbackAdvice}`,
        "以上是建议。通过与否只看上面的退出码。这里不合并。",
      ]
    : [];
  const withdrawal = ticket.withdrawal
    ? [`- withdrawal: performed=${ticket.withdrawal.performed} failedWhenWithdrawn=${ticket.withdrawal.failedWhenWithdrawn} (${ticket.withdrawal.detail})`]
    : [];
  return [
    `# Delivery report: ${ticket.id}`,
    "",
    `- state: ${ticket.state}`,
    `- risk: ${ticket.risk ?? "unset"}`,
    `- approval: ${ticket.approval ?? "unset"}`,
    `- verifyRejects: ${ticket.verifyRejects}`,
    `- workflow: ${ticket.workflow ?? "unset"}`,
    `- branch: ${ticket.branch ?? "unset"}`,
    `- port: ${ticket.port ?? "unset"}`,
    "",
    "## What the machine verified",
    "## 机器已验证",
    ...machine,
    ...withdrawal,
    "",
    "## What a human still needs to check",
    "## 仍需人看",
    ...human.map((line) => `- ${line}`),
    ...advisory,
    "",
    "## Merge",
    "autoMerge: false",
    "人合并。工厂默认不自动合并，这里也不会因为配置打开就合并。",
    "",
  ].join("\n");
}

export function writeReport(repo: string, ticket: Ticket): string {
  const file = path.join(runnerDir(repo), "reports", `${ticket.id}.md`);
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, renderReport(ticket));
  ticket.reportPath = file;
  return file;
}

export function requestMerge(repo: string, id: string): { merged: false; reason: string } {
  const ticket = loadTicket(repo, id);
  const config = loadRunner(repo);
  if (ticket.state !== "pr") {
    return { merged: false, reason: "only an in-review ticket is a merge candidate, and a human still merges it" };
  }
  if (config.autoMerge) {
    return { merged: false, reason: "autoMerge is set but this factory does not merge; a human merges" };
  }
  return { merged: false, reason: "auto-merge is off; a human merges" };
}
