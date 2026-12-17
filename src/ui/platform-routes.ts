import { acceptPostmortemLesson, analyzeAlert, createTicketFromAnalysis, writePostmortem } from "../aiops.ts";
import { saveLlmConfig, testLlmConnection, type LlmSave } from "../llm/provider.ts";
import { injectFault, isFaultKind, probeEnvironments } from "../observe.ts";
import { approveRelease, createRelease, deployRelease, isEnvironmentName, rollbackEnvironment } from "../release.ts";

function safeId(id: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(id)) throw new Error("编号不合法");
  return id;
}

function text(body: Record<string, unknown>, key: string): string | undefined {
  const value = body[key];
  return typeof value === "string" ? value : undefined;
}

function llmPatch(body: Record<string, unknown>): LlmSave {
  const patch: LlmSave = {};
  if (typeof body.enabled === "boolean") patch.enabled = body.enabled;
  if (typeof body.baseUrl === "string") patch.baseUrl = body.baseUrl;
  if (typeof body.model === "string") patch.model = body.model;
  if (typeof body.apiKey === "string") patch.apiKey = body.apiKey;
  if (typeof body.temperature === "number") patch.temperature = body.temperature;
  if (body.clearKey === true) patch.clearKey = true;
  return patch;
}

export async function platformAction(repo: string, pathname: string, body: Record<string, unknown>): Promise<{ status: number; extra: Record<string, unknown> } | null> {
  const releaseId = pathname.match(/^\/api\/releases\/([^/]+)\/(approve|deploy)$/);
  const rollback = pathname.match(/^\/api\/environments\/([^/]+)\/rollback$/);
  const analyze = pathname.match(/^\/api\/observe\/alerts\/([^/]+)\/analyze$/);
  const ticket = pathname.match(/^\/api\/aiops\/analyses\/([^/]+)\/ticket$/);
  const lesson = pathname.match(/^\/api\/aiops\/postmortems\/([^/]+)\/lesson$/);
  const handled = pathname === "/api/llm/config"
    || pathname === "/api/llm/test"
    || pathname === "/api/releases"
    || pathname === "/api/observe/probe"
    || pathname === "/api/observe/inject"
    || pathname === "/api/aiops/postmortem"
    || Boolean(releaseId || rollback || analyze || ticket || lesson);
  if (!handled) return null;
  try {
    if (pathname === "/api/llm/config") {
      const llm = saveLlmConfig(repo, llmPatch(body));
      return { status: 200, extra: { ok: true, message: `已保存模型配置。当前是${llm.modeLabel}。密钥不会回显。`, llm } };
    }
    if (pathname === "/api/llm/test") {
      const result = await testLlmConnection(repo, llmPatch(body));
      return { status: result.ok ? 200 : 400, extra: { ok: result.ok, message: result.message, llmTest: result } };
    }
    if (pathname === "/api/releases") {
      const ticketId = text(body, "ticketId");
      const environment = text(body, "environment");
      if (!ticketId || !environment || !isEnvironmentName(environment)) throw new Error("需要工单号，以及 staging 或 production。");
      const release = createRelease(repo, safeId(ticketId), environment);
      if (environment === "staging" && body.deploy === true) {
        const deployed = await deployRelease(repo, release.id);
        return { status: 200, extra: { ok: true, message: `已部署到预发 ${deployed.sha.slice(0, 8)}。这不是合并。`, release: deployed } };
      }
      const message = environment === "production"
        ? "已创建生产发布单，等待人工批准。尚未部署，也不会合并。"
        : "已创建预发发布单。";
      return { status: 200, extra: { ok: true, message, release } };
    }
    if (releaseId) {
      const id = safeId(decodeURIComponent(releaseId[1] ?? ""));
      if (releaseId[2] === "approve") {
        const approver = text(body, "approver") ?? "";
        const release = approveRelease(repo, id, approver);
        return { status: 200, extra: { ok: true, message: `${release.approvedBy} 已批准生产发布。还需要再点部署。`, release } };
      }
      const release = await deployRelease(repo, id);
      return { status: 200, extra: { ok: true, message: `已部署到 ${release.environment}。探活 ${release.health?.latencyMs ?? "?"}ms。未合并。`, release } };
    }
    if (rollback) {
      const name = decodeURIComponent(rollback[1] ?? "");
      if (!isEnvironmentName(name)) throw new Error("环境只能是 staging 或 production。");
      const release = await rollbackEnvironment(repo, name);
      return { status: 200, extra: { ok: true, message: `已回滚 ${name} 到 ${release.sha.slice(0, 8)}。`, release } };
    }
    if (pathname === "/api/observe/probe") {
      const observe = await probeEnvironments(repo);
      const failed = observe.metrics.filter((item) => item.url && !item.healthy).map((item) => item.environment);
      const message = failed.length ? `探活完成。异常环境：${failed.join("、")}。` : "探活完成。";
      return { status: 200, extra: { ok: true, message, observe } };
    }
    if (pathname === "/api/observe/inject") {
      const kind = text(body, "kind") ?? "";
      const environment = text(body, "environment") ?? "staging";
      if (!isFaultKind(kind) || !isEnvironmentName(environment)) throw new Error("需要故障类型和环境。");
      const alert = injectFault(repo, environment, kind);
      return { status: 200, extra: { ok: true, message: `已在 ${environment} 注入「${alert.title}」。这是演练日志，不是外部监控。`, alert } };
    }
    if (analyze) {
      const report = analyzeAlert(repo, safeId(decodeURIComponent(analyze[1] ?? "")));
      return { status: 200, extra: { ok: true, message: `根因分析完成（${report.mode === "live" ? report.model : "离线演示模式"}）。建单需要再点一次确认。`, analysis: report } };
    }
    if (ticket) {
      const result = createTicketFromAnalysis(repo, safeId(decodeURIComponent(ticket[1] ?? "")));
      const message = result.created
        ? `已生成工单 ${result.ticket.id}，放在收件箱。没有自动运行，也没有合并。`
        : `这份分析已经生成过工单 ${result.ticket.id}。`;
      return { status: 200, extra: { ok: true, message, ticketId: result.ticket.id, analysisId: ticket[1] } };
    }
    if (pathname === "/api/aiops/postmortem") {
      const kind = text(body, "kind");
      const id = text(body, "id");
      if ((kind !== "alert" && kind !== "release" && kind !== "ticket") || !id) throw new Error("需要复盘来源。");
      const postmortem = writePostmortem(repo, kind, safeId(id));
      return { status: 200, extra: { ok: true, message: "已生成复盘。写入教训需要再确认一次。", postmortem } };
    }
    if (lesson) {
      const accepted = acceptPostmortemLesson(repo, safeId(decodeURIComponent(lesson[1] ?? "")));
      const message = accepted.appended ? "已把防范规则写入 memory/lessons.md。" : "这条教训已经在册，没有重复写入。";
      return { status: 200, extra: { ok: true, message, postmortem: accepted.postmortem } };
    }
    throw new Error("没有这个地址。");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { status: 400, extra: { ok: false, error: message, message } };
  }
}
