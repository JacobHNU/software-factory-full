import type { TicketState } from "../types.ts";

export const STATE_LABEL: Record<TicketState, string> = {
  inbox: "收件箱",
  ready: "待领取",
  triage: "分诊",
  plan: "计划",
  "awaiting-approval": "待批准",
  build: "建造",
  verify: "验证",
  pr: "评审中",
  "needs-human": "等人",
  refused: "已拒绝",
  cancelled: "已取消",
  done: "完成",
};

export const RISK_LABEL = {
  low: "低",
  medium: "中",
  high: "高",
} as const;

export const COMMANDS = ["ready", "run", "approve", "revise", "retry", "cancel", "merge"] as const;
export type FactoryCommand = (typeof COMMANDS)[number];

export const COMMAND_LABEL: Record<FactoryCommand, string> = {
  ready: "待领取",
  run: "运行",
  approve: "批准",
  revise: "退回修订",
  retry: "重试",
  cancel: "取消",
  merge: "请求合并",
};

export function isFactoryCommand(value: string): value is FactoryCommand {
  return (COMMANDS as readonly string[]).includes(value);
}
