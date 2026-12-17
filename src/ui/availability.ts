import type { TicketState } from "../types.ts";
import { COMMAND_LABEL, STATE_LABEL, type FactoryCommand } from "./labels.ts";

export interface CommandOffer {
  command: FactoryCommand;
  label: string;
  enabled: boolean;
  reason: string;
}

function offer(command: FactoryCommand, enabled: boolean, reason: string): CommandOffer {
  return { command, label: COMMAND_LABEL[command], enabled, reason };
}

function blocked(command: FactoryCommand, state: TicketState, allowed: string): CommandOffer {
  return offer(command, false, `「${COMMAND_LABEL[command]}」不能从「${STATE_LABEL[state]}」执行。${allowed}`);
}

/**
 * Which human commands the factory will accept from this state.
 * Merge stays clickable in every state: the factory still returns merged: false.
 */
export function commandOffers(state: TicketState): CommandOffer[] {
  const readyOk = state === "inbox" || state === "ready";
  const runOk = state === "ready" || state === "plan" || state === "build" || state === "verify";
  const approveOk = state === "awaiting-approval";
  const reviseOk = state === "pr" || state === "plan" || state === "awaiting-approval" || state === "verify";
  const retryOk = state === "needs-human";
  const cancelOk = state !== "done" && state !== "cancelled";

  return [
    readyOk
      ? offer("ready", true, "把工单放进待领取。之后用「运行」进入分诊。")
      : blocked("ready", state, "只接受收件箱或待领取。"),
    runOk
      ? offer("run", true, "按当前状态往下走。暂停、并发用尽或计划不合格时会停住。")
      : blocked("run", state, "运行会推进待领取、计划、建造或验证。"),
    approveOk
      ? offer("approve", true, "计划清单齐了之后放进建造。不会自动继续跑，接着再点「运行」。")
      : blocked("approve", state, "只接受待批准。"),
    reviseOk
      ? offer("revise", true, state === "pr" || state === "verify" ? "退回建造。" : "退回计划。")
      : blocked("revise", state, "只接受计划、待批准、验证或评审中。"),
    retryOk
      ? offer("retry", true, "清零拒绝次数，回到建造。已拒绝的工单不能靠重试绕过。")
      : blocked("retry", state, "只接受等人。已拒绝不能重试。"),
    cancelOk
      ? offer("cancel", true, "把工单标成已取消。")
      : blocked("cancel", state, "完成和已取消不能再取消。"),
    offer("merge", true, "工厂不合并。点击后展示 requestMerge 的真实返回，不会推送，也不会调用 gh。"),
  ];
}
