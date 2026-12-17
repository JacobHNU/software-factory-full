import type { BuildArtifact } from "../artifacts.ts";
import type { Ticket } from "../types.ts";

export type Scenario = "csv" | "cents" | "auth" | "dependency" | "docs" | "generic";

export function scenarioOf(text: string, paths: readonly string[]): Scenario {
  const blob = `${text}\n${paths.join(" ")}`.toLowerCase();
  if (paths.some((file) => file.includes("src/auth")) || /\bauth\b|权限|越权/.test(blob)) return "auth";
  if (paths.some((file) => file.includes("csv")) || /csv/.test(blob)) return "csv";
  if (paths.some((file) => file.includes("src/money")) || /splitcents|remainder|少 1 分|分钱/.test(blob)) return "cents";
  if (paths.some((file) => file.endsWith("package.json")) || /依赖|hono|major/.test(blob)) return "dependency";
  if (paths.some((file) => file.endsWith("README.md")) || /readme|文档/.test(blob)) return "docs";
  return "generic";
}

function filesFor(scenario: Scenario, paths: readonly string[]): string[] {
  if (scenario === "auth") return ["src/auth/permissions.ts"];
  if (scenario === "csv") return ["src/csv.ts"];
  if (scenario === "cents") return ["src/money/cents.ts"];
  if (scenario === "dependency") return paths.length ? [...paths] : ["package.json"];
  if (scenario === "docs") return paths.length ? [...paths] : ["README.md"];
  return [...paths];
}

function lessonLine(lessons: string): string {
  const headings = lessons.split("\n").filter((line) => line.startsWith("## ")).map((line) => line.slice(3).trim());
  if (!headings.length) return "还没有可引用的历史教训。";
  return `已阅读教训：${headings.slice(0, 4).join("；")}。`;
}

export function offlineAdvice(role: string, ticket: Ticket, lessons: string, artifact: BuildArtifact | null): Record<string, unknown> {
  const scenario = scenarioOf(`${ticket.title}\n${ticket.body}`, ticket.paths);
  const files = filesFor(scenario, ticket.plan?.files?.length ? ticket.plan.files : ticket.paths);
  const learned = lessonLine(lessons);
  const failed = ticket.verified.filter((item) => item.required && (!item.ok || (item.kind !== "acceptance" && item.exitCode !== 0)));
  const failureText = failed.map((item) => `${item.kind}:${item.name} 退出码 ${item.exitCode} ${(item.detail ?? "").replace(/\s+/g, " ").slice(0, 240)}`).join("；");
  const diffFiles = artifact?.files.map((file) => file.path) ?? files;
  const diffStat = artifact?.diffStat?.trim() || "(还没有 git diff)";

  const impact: Record<Scenario, string> = {
    csv: "影响导出边界。金额列若打印原始分值，下游会把 300 当成 300 元而不是 3.00 元。",
    cents: "影响分账余额。1000 分钱分给 3 人会少 1 分，总和不再等于原金额。",
    auth: "影响认证与授权。这条路径在受保护清单里，章程会直接拒绝，不能靠建议绕过。",
    dependency: "影响依赖主版本。锁文件和调用方都要人核对，确定性建造不会自己做迁移。",
    docs: "影响文档中的运行步骤，不改变金额或权限代码。",
    generic: `影响 ${diffFiles.join("、") || "尚未点名的文件"}。范围以计划文件和真实 diff 为准。`,
  };
  const plan: Record<Scenario, string[]> = {
    csv: ["只改 src/csv.ts 的导出边界，用两位小数格式化金额。", "用导出命令证明行尾是两位小数，而不是只检查表头。", "撤回实现后同一条验收应再次失败。"],
    cents: ["只改 src/money/cents.ts，把余数按顺序分给前面的人。", "用 check-cents 证明 1000/3 的总和仍是 1000。", "保留测试留在 worktree 外面。"],
    auth: ["不要修改 src/auth。受保护路径在分诊阶段拒绝。", "若确需改动，由人在仓库外处理，而不是放宽守卫。"],
    dependency: ["先列出 package.json 的版本差。", "主版本升级停在等人批准。", "不要让模型直接改锁文件并声称门禁已通过。"],
    docs: ["在 README 补上运行步骤。", "用 grep 证明文档里出现 bun run dev。"],
    generic: ["把改动限制在计划点名的文件里。", "门禁和验收仍用命令退出码证明。"],
  };
  const risk: Record<Scenario, string> = {
    csv: "格式错误会静默污染导出，单测若只断言表头就发现不了。",
    cents: "整除用例仍是绿的，余数才是风险。历史教训要求把余数分给前面的人。",
    auth: "这是拒绝，不是高风险待批。守卫对 sed -i 和重定向同样生效。",
    dependency: "主版本是高风险。低置信度同样必须等人。",
    docs: "文档本身是低风险，前提是不顺手改代码。",
    generic: "风险以章程分类为准：多模块或 API 是中风险，受保护路径是拒绝。",
  };

  return {
    summary: role === "diagnosis"
      ? (failureText ? `验证未通过。${failureText}` : "验证未通过，但记录里没有失败命令。判定仍只看退出码。")
      : role === "review"
        ? `评审辅助：${diffStat.split("\n")[0] || impact[scenario]}`
        : impact[scenario],
    impact: `${impact[scenario]} ${learned}`,
    riskReason: risk[scenario],
    changePlan: plan[scenario],
    files,
    diagnosis: failureText || "没有失败的必选命令。若父进程仍判拒绝，原因是缺验收、撤回证明或保留测试，而不是模型的口头结论。",
    suggestions: plan[scenario],
    reviewComments: [
      `真实 diff：${diffStat.replace(/\s+/g, " ").slice(0, 500)}`,
      `变更文件：${diffFiles.join("、") || "无"}。`,
      artifact ? `必选检查失败 ${artifact.security.requiredFailed} 项，受保护路径命中 ${artifact.security.protectedPathHits.length} 处。` : "还没有 CI 产物。",
    ],
    regressions: scenario === "cents"
      ? ["只覆盖整除的单测会继续通过，1000/3 仍可能少 1 分。"]
      : scenario === "csv"
        ? ["表头测试仍会通过，数据行可能继续打印原始分值。"]
        : ["门禁绿不代表产品判断已经完成。"],
    rollbackAdvice: "回滚到该环境上一个健康发布，不要合并到主分支来“撤销”。生产环境再次部署前仍要人工批准。",
    confidence: scenario === "generic" ? "low" : "medium",
  };
}

export function offlineRca(input: {
  title: string;
  detail: string;
  kind: string;
  environment: string;
  logs: string[];
  releaseSha: string | null;
  lessons: string;
}): Record<string, unknown> {
  const learned = lessonLine(input.lessons);
  const evidence = [...input.logs.slice(0, 4)];
  if (input.releaseSha) evidence.push(`最近发布 SHA ${input.releaseSha}`);
  const table: Record<string, { rootCause: string; impact: string; actions: string[]; paths: string[] }> = {
    "http-500": {
      rootCause: "探活或访问日志出现 500 飙升。先对照最近一次发布的 SHA 与 diff，而不是直接改生产。",
      impact: `${input.environment} 的错误率上升，当前版本可能不健康。`,
      actions: ["确认探活状态码和延迟。", "对比上一个健康发布。", "由人确认后再开修复工单。"],
      paths: ["src/server.ts"],
    },
    "cents-precision": {
      rootCause: "分钱余数没有分给前面的人。1000 分给 3 人的总和变成 999，少 1 分。",
      impact: "余额和结算会差 1 分。整除用例发现不了这个问题。",
      actions: ["用 check-cents 复现 1000/3。", "只修改 src/money/cents.ts。", "撤回后同一检查应失败。"],
      paths: ["src/money/cents.ts"],
    },
    "csv-format": {
      rootCause: "CSV 在导出边界打印了原始分值，而不是两位小数。",
      impact: "导出的金额会被读成放大 100 倍的数。",
      actions: ["跑导出命令看数据行。", "只在 src/csv.ts 格式化金额。", "不要只断言表头。"],
      paths: ["src/csv.ts"],
    },
    memory: {
      rootCause: "进程内存告警。可能是无界缓存或日志在发布后持续增长。",
      impact: `${input.environment} 有被打满的风险，随后会变成超时或 500。`,
      actions: ["看告警前后的发布 SHA。", "先回滚到健康版本止血。", "再开单查缓存上限。"],
      paths: ["src/server.ts"],
    },
    timeout: {
      rootCause: "探活超过时限。服务还在，但响应不再及时。",
      impact: `${input.environment} 的延迟告警会连带拉高错误率。`,
      actions: ["区分是注入的延迟还是发布引入的阻塞。", "回滚到上一个健康版本。", "保留超时日志再查锁。"],
      paths: ["src/server.ts"],
    },
  };
  const picked = table[input.kind] ?? {
    rootCause: input.detail || input.title,
    impact: "影响范围要对照日志和最近发布。",
    actions: ["先看日志和发布 SHA。", "由人确认后再建单。"],
    paths: [],
  };
  return {
    summary: picked.rootCause,
    rootCause: `${picked.rootCause} ${learned}`,
    confidence: input.kind === "cents-precision" || input.kind === "csv-format" ? "high" : "medium",
    impact: picked.impact,
    actions: picked.actions,
    evidence,
    suggestedPaths: picked.paths,
  };
}

export function offlinePostmortem(input: { title: string; detail: string; kind: string }): Record<string, unknown> {
  const prevention = input.kind === "cents-precision" || /分钱|splitCents|少 1 分/.test(input.detail)
    ? "分钱必须把余数按顺序分给前面的人。1000 分给 3 人不能少 1 分。只覆盖整除的单测不算证明。"
    : input.kind === "csv-format" || /csv|原始分值/.test(input.detail)
      ? "金额在导出边界格式化成两位小数。只检查 CSV 表头发现不了原始分值。"
      : input.kind === "rollback" || /回滚|rollback/.test(`${input.title}\n${input.detail}`)
        ? "发布前保留上一个健康版本。生产部署必须有人工批准。回滚只切换活跃版本，不合并代码。"
        : "门禁失败以命令退出码为准。连续拒绝超过工作流上限就停在等人，不要让模型自己清零重试。";
  return {
    title: `复盘：${input.title}`,
    timeline: ["告警或打回被记录。", "对照最近发布、diff 和教训。", "处置建议交给人确认。"],
    cause: input.detail || input.title,
    impact: "用户可见的是错误结果、失败的门禁，或环境不再健康。",
    prevention,
    lessonHeading: `防范：${prevention.slice(0, 48)}`,
  };
}
