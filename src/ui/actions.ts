import { approveTicket, cancelTicket, readyTicket, retryTicket, reviseTicket } from "../commands.ts";
import { loadRunner } from "../config.ts";
import { requestMerge } from "../delivery.ts";
import { holdoutDir } from "../holdout.ts";
import { evaluateGuard, type GuardDecision } from "../path-guard.ts";
import { runTicket } from "../pipeline.ts";
import { loadTicket } from "../store.ts";
import { ALWAYS_PROTECTED } from "../charter.ts";
import { FactoryError } from "../util.ts";
import { COMMAND_LABEL, STATE_LABEL, isFactoryCommand, type FactoryCommand } from "./labels.ts";
import type { TicketState } from "../types.ts";

export interface ActionSuccess {
  ok: true;
  command: FactoryCommand;
  message: string;
  merge?: { merged: false; reason: string };
}

export interface ActionFailure {
  ok: false;
  command?: FactoryCommand;
  error: string;
}

function assertTicketId(id: string): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(id)) {
    throw new FactoryError("工单编号不合法", "command");
  }
}

export function translateFactoryMessage(message: string): string {
  if (message.includes("runner.json")) return "这个仓库还没有初始化。先点「初始化」。";
  if (message.startsWith("no ticket ")) return `没有工单 ${message.slice("no ticket ".length)}。`;
  if (message === "工单编号不合法") return message;
  const invalid = message.match(/^([A-Za-z]+) is not valid from ([A-Za-z-]+)$/);
  if (invalid) {
    const command = invalid[1]!;
    const state = invalid[2]!;
    const commandLabel = isFactoryCommand(command) ? COMMAND_LABEL[command] : command;
    const stateLabel = state in STATE_LABEL ? STATE_LABEL[state as TicketState] : state;
    return `「${commandLabel}」不能从「${stateLabel}」执行。`;
  }
  return message;
}

function translateMergeReason(reason: string): string {
  if (reason === "only an in-review ticket is a merge candidate, and a human still merges it") {
    return "只有评审中的工单才是合并候选，而且仍然由人来合并。";
  }
  if (reason === "autoMerge is set but this factory does not merge; a human merges") {
    return "配置里即使写了自动合并，这套工厂也不会合并，由人来合并。";
  }
  if (reason === "auto-merge is off; a human merges") {
    return "自动合并是关着的，由人来合并。";
  }
  return reason;
}

export function performAction(repo: string, id: string, command: string): ActionSuccess | ActionFailure {
  if (!isFactoryCommand(command)) {
    return { ok: false, error: `未知命令 ${command}。` };
  }
  try {
    assertTicketId(id);
    if (command === "merge") {
      const merge = requestMerge(repo, id);
      const ticket = loadTicket(repo, id);
      return {
        ok: true,
        command,
        merge,
        message: `未合并。${translateMergeReason(merge.reason)}当前状态仍是「${STATE_LABEL[ticket.state]}」。`,
      };
    }
    if (command === "ready") readyTicket(repo, id);
    if (command === "run") runTicket(repo, id);
    if (command === "approve") approveTicket(repo, id);
    if (command === "revise") reviseTicket(repo, id);
    if (command === "retry") retryTicket(repo, id);
    if (command === "cancel") cancelTicket(repo, id);
    const ticket = loadTicket(repo, id);
    return {
      ok: true,
      command,
      message: `已执行「${COMMAND_LABEL[command]}」。当前状态：${STATE_LABEL[ticket.state]}。`,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, command, error: translateFactoryMessage(message) };
  }
}

export function explainGuard(decision: GuardDecision): string {
  if (decision.exitCode === 0) return "放行。这条调用没有写到受保护路径，也不是危险的 git。";
  const reason = decision.reason;
  if (reason.includes("dangerous git")) return "拦住。这是危险的 git：强制推送、合并、硬重置，或 gh pr merge。";
  if (reason.includes("matches protected path")) return "拦住。目标路径命中受保护清单。";
  if (reason.includes("holdout")) return "拦住。不能写保留测试。实现者改不了 worktree 外面的这份检查。";
  if (reason.includes("interpreter")) return "拦住。解释器片段点名了受保护目录或保留测试。";
  if (reason.includes("empty shell")) return "拦住。空命令按失败关闭处理。";
  if (reason.includes("no path")) return "拦住。写入没有路径，按失败关闭处理。";
  if (reason.includes("could not parse") || reason.includes("missing tool_name")) return "拦住。输入不完整，守卫失败时关闭。";
  return "拦住。";
}

export interface GuardProbe {
  ok: true;
  allowed: boolean;
  exitCode: 0 | 2;
  reason: string;
  explanation: string;
  tool: string;
  input: { tool_name: string; tool_input: Record<string, unknown> };
}

export function probeGuard(repo: string, body: { tool?: string; command?: string; path?: string }): GuardProbe {
  const tool = body.tool === "Write" || body.tool === "Edit" ? body.tool : "Bash";
  const input = tool === "Bash"
    ? { tool_name: "Bash", tool_input: { command: body.command ?? "" } }
    : { tool_name: tool, tool_input: { file_path: body.path ?? "" } };
  let protectedPaths: string[] = [...ALWAYS_PROTECTED];
  try {
    protectedPaths = loadRunner(repo).protectedPaths;
  } catch {
    protectedPaths = [...ALWAYS_PROTECTED];
  }
  const decision = evaluateGuard(input, repo, protectedPaths, holdoutDir(repo));
  return {
    ok: true,
    allowed: decision.exitCode === 0,
    exitCode: decision.exitCode,
    reason: decision.reason,
    explanation: explainGuard(decision),
    tool,
    input,
  };
}
