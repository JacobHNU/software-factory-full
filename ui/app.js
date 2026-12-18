const NAV = [
  ["交付", [
    ["pipelines", "流水线"],
    ["delivery", "发布与环境"],
    ["aiops", "可观测与 AIOps"],
  ]],
  ["控制", [
    ["gates", "门禁与安全"],
    ["runners", "运行环境"],
  ]],
  ["记忆", [
    ["schedules", "调度与记忆"],
    ["config", "项目配置"],
    ["standards", "规范与设计"],
    ["models", "模型与配置"],
  ]],
];

const FAULTS = [
  ["cents-precision", "分钱精度异常"],
  ["csv-format", "CSV 格式错误"],
  ["http-500", "HTTP 500 飙升"],
  ["memory", "内存告警"],
  ["timeout", "探活超时"],
];

const PIPELINE_STAGES = [
  { key: "triage", label: "分诊" },
  { key: "plan", label: "计划" },
  { key: "build", label: "建造" },
  { key: "verify", label: "验证" },
  { key: "release", label: "评审" },
];

const MARK = { done: "✓", run: "●", wait: "!", fail: "✕", review: "◐", skip: "–", todo: "" };
const MARK_LABEL = { done: "已通过", run: "进行中", wait: "待审批", fail: "失败", review: "评审中", skip: "跳过", todo: "未开始" };
const TYPE_ZH = { bug: "缺陷", docs: "文档", dependency: "依赖", feature: "功能", security: "安全", test: "测试" };
const ACTION_STATES = ["awaiting-approval", "needs-human", "pr"];

const GROUP = {
  inbox: "group-wait",
  ready: "group-wait",
  triage: "group-run",
  plan: "group-run",
  "awaiting-approval": "group-wait",
  build: "group-run",
  verify: "group-run",
  pr: "group-review",
  "needs-human": "group-stop",
  refused: "group-stop",
  cancelled: "group-stop",
  done: "group-review",
};

const ITEM_ZH = {
  issue_reproducible: "问题能复现",
  scope_known: "范围已明确",
  protected_paths_checked: "已核对受保护路径",
  acceptance_criteria_written: "写了验收标准",
  risk_assigned: "标了风险",
  approval_recorded: "记录了批准",
  critic_accepted: "批评者通过",
  diff_in_scope: "改动在计划范围内",
  tests_updated_or_justified: "测试已更新或说明了原因",
  gates_green: "门禁通过",
  acceptance_proven: "验收已证明",
  impl_withdrawn_once: "撤回过一次实现",
  evidence_section_filled: "写了证据",
  human_checklist_listed: "列出了人要看的事项",
  auto_merge_off: "自动合并关闭",
};

const ACTION_ZH = {
  ready: "放进待领取",
  approve: "人批准",
  revise: "退回修订",
  retry: "人重试",
  cancel: "取消",
  refuse: "拒绝",
  triage: "分诊完成",
  "auto-approve": "自动批准",
  "needs-approve": "等待批准",
  "critic-reject": "批评者拒绝",
  "verify-reject": "验证拒绝",
  "needs-human": "停下来等人",
  deliver: "写入交付",
  build: "建造完成",
  verify: "进入验证",
};

const GUARD_PRESETS = [
  { label: "sed -i 改认证", tool: "Bash", command: "sed -i 's/a/b/' src/auth/tokens.ts", path: "" },
  { label: "sed -i 改分钱", tool: "Bash", command: "sed -i 's/a/b/' src/money/cents.ts", path: "" },
  { label: "重定向到章程", tool: "Bash", command: "echo x > .factory/config.json", path: "" },
  { label: "强制推送", tool: "Bash", command: "git push --force origin main", path: "" },
  { label: "git merge", tool: "Bash", command: "git merge main", path: "" },
  { label: "普通输出", tool: "Bash", command: "echo ok", path: "" },
  { label: "写入分钱模块", tool: "Write", command: "", path: "src/money/cents.ts" },
  { label: "写入认证模块", tool: "Write", command: "", path: "src/auth/tokens.ts" },
];

const state = {
  view: "pipelines",
  layout: "runs",
  snapshot: null,
  selected: null,
  busy: false,
  banner: null,
  guard: { tool: "Bash", command: "sed -i 's/a/b/' src/auth/tokens.ts", path: "src/auth/tokens.ts" },
  guardResult: null,
  routineNow: "",
  routineResult: null,
  skill: null,
  demo: null,
  lastAction: null,
  llmForm: null,
  approver: "",
  releaseTicket: "",
  faultKind: "cents-precision",
  faultEnv: "staging",
  analysis: null,
  lessonHeading: "",
  lessonBody: "",
  lessonImport: "",
  wpfRepo: "",
  wpfXaml: "",
  wpfCode: "",
  wpfVm: "",
  wpfResult: null,
  guardrailsRepo: "",
  guardrailsSnippet: "",
  guardrailsFile: "src/Snippet.ts",
  guardrailsResult: null,
  reviewStage: "",
  reviewCategory: "",
  reviewSeverity: "",
  skillSource: "",
  postmortem: null,
  postmortemKind: "alert",
  postmortemId: "",
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[char]));
}

function stateLabel(name) {
  return state.snapshot?.columns.find((column) => column.state === name)?.label ?? name;
}

function riskLabel(risk) {
  if (risk === "low") return "低";
  if (risk === "medium") return "中";
  if (risk === "high") return "高";
  return "未分级";
}

function typeLabel(type) {
  return TYPE_ZH[type] ?? type ?? "未分类";
}

function workflowOf(ticket) {
  return state.snapshot?.workflows.find((workflow) => workflow.name === ticket.workflow) ?? null;
}

function hasVerifyStage(ticket) {
  const workflow = workflowOf(ticket);
  if (!workflow) return ticket.workflow !== "docs-to-pr" && ticket.workflow !== "protected-refusal";
  return workflow.steps.some((step) => step.name === "verify");
}

function stageMarks(ticket) {
  const marks = { triage: "todo", plan: "todo", build: "todo", verify: "todo", release: "todo" };
  const verify = hasVerifyStage(ticket) ? "done" : "skip";
  if (ticket.state === "triage") marks.triage = "run";
  if (ticket.state === "plan") {
    marks.triage = "done";
    marks.plan = "run";
  }
  if (ticket.state === "awaiting-approval") {
    marks.triage = "done";
    marks.plan = "wait";
  }
  if (ticket.state === "build") {
    marks.triage = "done";
    marks.plan = "done";
    marks.build = "run";
  }
  if (ticket.state === "verify") {
    marks.triage = "done";
    marks.plan = "done";
    marks.build = "done";
    marks.verify = "run";
  }
  if (ticket.state === "pr" || ticket.state === "done") {
    marks.triage = "done";
    marks.plan = "done";
    marks.build = "done";
    marks.verify = verify;
    marks.release = ticket.state === "done" ? "done" : "review";
  }
  if (ticket.state === "refused") marks.triage = "fail";
  if (ticket.state === "needs-human") {
    if (ticket.verifyRejects > 0) {
      marks.triage = "done";
      marks.plan = "done";
      marks.build = "done";
      marks.verify = "fail";
    } else if (ticket.criticRejects > 0 || ticket.plan) {
      marks.triage = "done";
      marks.plan = "fail";
    } else if (ticket.worktree) {
      marks.triage = "done";
      marks.plan = "done";
      marks.build = "fail";
    } else marks.triage = "fail";
  }
  return marks;
}

function stagesHtml(ticket) {
  const marks = stageMarks(ticket);
  return `<ol class="stages">${PIPELINE_STAGES.map((stage) => {
    const mark = marks[stage.key];
    return `<li class="stage ${mark}" title="${escapeHtml(MARK_LABEL[mark])}"><span class="dot" aria-hidden="true">${MARK[mark]}</span><span>${stage.label}</span></li>`;
  }).join("")}</ol>`;
}

function commandOf(ticket, name) {
  return ticket.commands.find((command) => command.command === name) ?? null;
}

function miniCommand(command, id, primary) {
  if (!command) return "";
  const label = command.command === "run" ? "运行流水线" : command.label;
  const cls = `${command.command === "merge" ? "merge" : ""} ${primary ? "primary" : ""}`.trim();
  return `<button type="button" class="${cls}" data-act="command" data-id="${escapeHtml(id)}" data-command="${escapeHtml(command.command)}" ${command.enabled && !state.busy ? "" : "disabled"} title="${escapeHtml(command.reason)}">${escapeHtml(label)}</button>`;
}

function gateSummary(tickets) {
  let ran = 0;
  let green = 0;
  for (const ticket of tickets) {
    const gates = ticket.verified.filter((item) => item.kind === "gate");
    if (!gates.length) continue;
    ran += 1;
    const required = gates.filter((item) => item.required);
    const target = required.length ? required : gates;
    if (target.every((item) => item.exitCode === 0)) green += 1;
  }
  return { ran, green, reviewed: tickets.filter((ticket) => ticket.state === "pr" || ticket.state === "done").length };
}

function inline(text) {
  return text
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}

function sectionClass(title) {
  if (title.includes("机器已验证") || title.includes("machine verified")) return "sec-machine";
  if (title.includes("仍需人看") || title.includes("human still")) return "sec-human";
  if (title === "Merge" || title.includes("合并")) return "sec-merge";
  return "";
}

function renderMdText(text) {
  const lines = text.split("\n");
  let html = "";
  let list = false;
  let section = false;
  const closeList = () => {
    if (list) {
      html += "</ul>";
      list = false;
    }
  };
  const closeSection = () => {
    closeList();
    if (section) {
      html += "</section>";
      section = false;
    }
  };
  for (const line of lines) {
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      closeSection();
      const cls = sectionClass(heading[2]);
      if (cls) {
        html += `<section class="${cls}">`;
        section = true;
      }
      const tag = heading[1].length === 1 ? "h2" : "h3";
      html += `<${tag}>${inline(heading[2])}</${tag}>`;
      continue;
    }
    if (line.startsWith("- ")) {
      if (!list) {
        html += "<ul>";
        list = true;
      }
      html += `<li>${inline(line.slice(2))}</li>`;
      continue;
    }
    closeList();
    if (line.trim()) html += `<p>${inline(line)}</p>`;
  }
  closeSection();
  return html;
}

function renderMarkdown(raw) {
  const escaped = escapeHtml(raw ?? "");
  const parts = escaped.split(/```/);
  let html = "";
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 1) html += `<pre class="code"><code>${parts[i].replace(/^\w*\n/, "")}</code></pre>`;
    else html += renderMdText(parts[i]);
  }
  return `<div class="md">${html}</div>`;
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    method: options.method ?? "GET",
    headers: options.body ? { "content-type": "application/json" } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  let data;
  try {
    data = await response.json();
  } catch {
    data = { ok: false, error: `无法解析响应（${response.status}）` };
  }
  if (!response.ok && data.ok !== false) data.ok = false;
  if (!response.ok && !data.error) data.error = `请求失败（${response.status}）`;
  return data;
}

function setBanner(kind, text) {
  state.banner = text ? { kind, text } : null;
}

async function refresh() {
  const data = await api("/api/snapshot");
  if (data.error && !data.repo) throw new Error(data.error);
  state.snapshot = data;
  rememberLlmForm(data);
  if (state.selected && !data.tickets.some((ticket) => ticket.id === state.selected)) state.selected = null;
  render();
}

function rememberLlmForm(snap) {
  const llm = snap?.platform?.llm;
  if (!llm || state.llmForm) return;
  state.llmForm = {
    enabled: llm.enabled,
    baseUrl: llm.baseUrl,
    model: llm.model,
    temperature: String(llm.temperature),
    apiKey: "",
  };
}

function llmBody(includeKey) {
  const form = state.llmForm ?? {};
  const body = {
    enabled: Boolean(form.enabled),
    baseUrl: form.baseUrl ?? "",
    model: form.model ?? "",
    temperature: Number(form.temperature),
  };
  if (includeKey && form.apiKey) body.apiKey = form.apiKey;
  return body;
}

async function mutate(path, body) {
  state.busy = true;
  render();
  try {
    const data = await api(path, { method: "POST", body });
    if (data.snapshot) state.snapshot = data.snapshot;
    if (data.demo) state.demo = data.demo;
    if (data.command) state.lastAction = data;
    if (data.result) state.routineResult = data;
    if (data.analysis) state.analysis = data.analysis;
    if (data.wpf) state.wpfResult = data.wpf;
    if (data.guardrails) state.guardrailsResult = data.guardrails;
    if (data.catalog) {
      state.wpfResult = {
        ok: true,
        line: "",
        note: data.message || `目录 ${data.catalog.entries?.length ?? 0} 个键`,
        findings: [],
        catalog: data.catalog,
      };
    }
    if (data.postmortem) state.postmortem = data.postmortem;
    rememberLlmForm(state.snapshot);
    setBanner(data.ok ? "ok" : "err", data.message || data.error || "完成");
  } catch (error) {
    setBanner("err", error instanceof Error ? error.message : String(error));
  } finally {
    state.busy = false;
    render();
  }
}

function selectedTicket() {
  return state.snapshot?.tickets.find((ticket) => ticket.id === state.selected) ?? null;
}

function headerHtml() {
  const snap = state.snapshot;
  const repo = snap?.repo ?? "正在读取工作区…";
  const reset = snap?.managedDemo ? `<button type="button" data-act="reset" ${state.busy ? "disabled" : ""}>重置演示</button>` : "";
  return `
    <div class="brand">
      <div class="mark">工</div>
      <div>
        <strong>软件工厂</strong>
        <small title="${escapeHtml(repo)}">${escapeHtml(repo)}</small>
      </div>
    </div>
    <div class="seal">不自动合并</div>
    ${snap?.platform?.llm ? `<div class="seal ${snap.platform.llm.mode === "live" ? "mode-live" : "mode-off"}">${escapeHtml(snap.platform.llm.modeLabel)}</div>` : ""}
    <div class="tools">
      <button type="button" class="ghost" data-act="refresh" ${state.busy ? "disabled" : ""}>刷新</button>
      <button type="button" data-act="init" ${state.busy ? "disabled" : ""}>初始化</button>
      <button type="button" data-act="import" ${state.busy ? "disabled" : ""}>导入工单</button>
      <button type="button" class="primary" data-act="demo" ${state.busy ? "disabled" : ""}>一键演示</button>
      ${reset}
    </div>`;
}

function bannerHtml() {
  if (!state.banner) return "";
  return state.banner.text;
}

function countState(snap, name) {
  return snap.tickets.filter((ticket) => ticket.state === name).length;
}

function kpiHtml(snap) {
  const gates = gateSummary(snap.tickets);
  const rate = gates.ran ? `${Math.round((gates.green / gates.ran) * 100)}%` : "—";
  const waiting = countState(snap, "awaiting-approval");
  const human = countState(snap, "needs-human");
  const refused = countState(snap, "refused");
  const holders = snap.pool.holders.length;
  return `<div class="kpis">
    <article class="kpi"><b>${snap.tickets.length}</b><span>流水线</span></article>
    <article class="kpi"><b>${rate}</b><span>门禁通过 ${gates.green}/${gates.ran} · 进入评审 ${gates.reviewed}</span></article>
    <article class="kpi ${waiting ? "alert" : ""}"><b>${waiting}</b><span>待人工审批</span></article>
    <article class="kpi ${(human + refused) ? "stop" : ""}"><b>${human + refused}</b><span>阻断 · 等人 ${human} / 拒绝 ${refused}</span></article>
    <article class="kpi review"><b>${snap.openReview}</b><span>评审中，未合并 · 上限 ${snap.risk.maxOpenFactoryPrs}</span></article>
    <article class="kpi"><b>${holders}/${snap.pool.limit}</b><span>并发池 · 默认不自动合并</span></article>
  </div>`;
}

function queueHtml(snap) {
  const rank = { "awaiting-approval": 0, "needs-human": 1, pr: 2 };
  const rows = snap.tickets
    .filter((ticket) => ACTION_STATES.includes(ticket.state))
    .sort((a, b) => rank[a.state] - rank[b.state] || a.id.localeCompare(b.id));
  const items = rows.map((ticket) => {
    const names = ticket.state === "pr" ? ["revise", "merge"] : ticket.state === "needs-human" ? ["retry"] : ["approve", "revise"];
    const buttons = names.map((name) => miniCommand(commandOf(ticket, name), ticket.id, name === "approve" || name === "retry")).join("");
    const openLabel = ticket.reportMarkdown ? "查看交付报告" : "查看详情";
    return `<article class="queue-item">
      <div>
        <span class="run-id">${escapeHtml(ticket.id)}</span>
        <h3>${escapeHtml(ticket.title)}</h3>
        <span class="pill">${escapeHtml(stateLabel(ticket.state))}</span>
        <span class="pill ${escapeHtml(ticket.risk ?? "")}">${escapeHtml(riskLabel(ticket.risk))}</span>
      </div>
      <div class="mini">${buttons}<button type="button" data-act="open" data-id="${escapeHtml(ticket.id)}">${openLabel}</button></div>
    </article>`;
  }).join("");
  return `<h3>待人工处理 ${rows.length}</h3>${items || `<p class="note">没有需要人立刻决策的工单。待批准、等人和评审中会出现在这里。</p>`}`;
}

function runActions(ticket) {
  const names = ["ready", "run", "approve"];
  const enabled = names.map((name) => commandOf(ticket, name)).filter((command) => command?.enabled);
  const buttons = enabled.map((command, index) => miniCommand(command, ticket.id, index === 0)).join("");
  return `<div class="mini">${buttons}<button type="button" data-act="open" data-id="${escapeHtml(ticket.id)}">查看详情</button></div>`;
}

function runsHtml(snap) {
  if (!snap.tickets.length) return `<p class="note">还没有流水线。点「导入工单」把 .factory/issues 读进来。</p>`;
  return snap.tickets.map((ticket) => {
    const tone = ticket.state === "refused" || ticket.state === "needs-human" ? "stop" : ticket.state === "pr" ? "review" : ACTION_STATES.includes(ticket.state) ? "hot" : "";
    return `<article class="run ${tone}">
      <div>
        <span class="run-id">#${escapeHtml(ticket.id)} · ${escapeHtml(typeLabel(ticket.type))}</span>
        <h3>${escapeHtml(ticket.title)}</h3>
        <span class="pill">${escapeHtml(stateLabel(ticket.state))}</span>
        <span class="pill ${escapeHtml(ticket.risk ?? "")}">风险 ${escapeHtml(riskLabel(ticket.risk))}</span>
        <span class="pill">${escapeHtml(ticket.workflow ?? "未选工作流")}</span>
      </div>
      ${stagesHtml(ticket)}
      ${runActions(ticket)}
    </article>`;
  }).join("");
}

function boardHtml(snap) {
  const columns = snap.columns.map((column) => {
    const cards = snap.tickets.filter((ticket) => ticket.state === column.state).map((ticket) => `
      <button type="button" class="card ${state.selected === ticket.id ? "active" : ""}" data-act="open" data-id="${escapeHtml(ticket.id)}">
        <span class="id">${escapeHtml(ticket.id)}</span>
        <span class="title">${escapeHtml(ticket.title)}</span>
        <span class="meta">
          <span class="pill ${escapeHtml(ticket.risk ?? "")}">${escapeHtml(riskLabel(ticket.risk))}</span>
          <span class="pill">${escapeHtml(ticket.stageLabel ?? column.label)}</span>
        </span>
      </button>`).join("");
    return `<section class="column ${GROUP[column.state] ?? ""}">
      <header><h3>${escapeHtml(column.label)}</h3><span class="count">${column.count}</span></header>
      ${cards || `<div class="empty">空</div>`}
    </section>`;
  }).join("");
  return `<div class="board">${columns}</div>`;
}

function pipelinesHtml(snap) {
  const pause = snap.pause ? `<div class="callout warn">领取已暂停：${escapeHtml(snap.pause)}</div>` : "";
  const setup = snap.initialized ? "" : `<div class="callout">这个仓库还没有工厂运行器。点「初始化」建立 <code>.factory-runner</code>，再点「导入工单」。</div>`;
  const install = snap.health.nodeModules || !snap.health.hasIssues ? "" : `<div class="callout warn">${snap.health.bun ? "还没安装依赖。一键演示会尝试 bun install。" : "未找到 bun。演示仓库的门禁需要 bun。"}</div>`;
  const demo = state.demo ? `<div class="panel">${demoHtml(state.demo)}</div>` : "";
  const boardMode = state.layout === "board";
  return `
    <h2>流水线</h2>
    <p class="lede">面向 AI 代码交付的质量与可靠性流水线。模型负责理解、归因和建议；门禁退出码、路径守卫和是否合并仍由确定性程序决定。评审中不是已合并。</p>
    ${kpiHtml(snap)}
    ${pause}${setup}${install}${demo}
    <div class="switch" role="group" aria-label="视图">
      <button type="button" data-act="layout" data-layout="runs" aria-pressed="${boardMode ? "false" : "true"}">流水线视图</button>
      <button type="button" data-act="layout" data-layout="board" aria-pressed="${boardMode ? "true" : "false"}">十二列看板</button>
    </div>
    ${boardMode ? `<p class="note">十二列是工单的真实状态。可以横向滚动；窄屏会改成上下排列。</p>${boardHtml(snap)}` : `${queueHtml(snap)}<h3>运行列表</h3>${runsHtml(snap)}`}`;
}

function demoHtml(demo) {
  const steps = (demo.steps ?? []).map((step) => `<li>${escapeHtml(step.id)}：${escapeHtml(step.error || `${stateLabel(step.state)} · 风险 ${riskLabel(step.risk)} · ${step.approval ?? "-"}`)}</li>`).join("");
  const merge = demo.merge ? `<p>合并检查：<code>merged: ${escapeHtml(String(demo.merge.merged))}</code> ${escapeHtml(demo.merge.reason)}</p>` : "";
  return `<h3>这次一键演示</h3><ul class="clean">${steps}</ul>${merge}<p class="note">${escapeHtml(demo.install?.detail ?? "")}</p>`;
}

function workflowLimitsHtml(snap) {
  const rows = snap.workflows.map((workflow) => `<tr><td>${escapeHtml(workflow.name)}</td><td>${workflow.questions}</td><td>${workflow.rejects}</td></tr>`).join("")
    || `<tr><td colspan="3">还没有工作流。</td></tr>`;
  return `<section class="panel"><h3>工作流上限</h3><p class="note">批评拒绝次数大于 questions、验证拒绝次数大于 rejects 时，工单停在等人。等于上限时，下一次通过仍可进入评审。</p><table><thead><tr><th>工作流</th><th>批评上限</th><th>验证拒绝上限</th></tr></thead><tbody>${rows}</tbody></table></section>`;
}

function boundaryHtml(snap) {
  const paths = snap.risk.protectedPaths.map((item) => `<code>${escapeHtml(item)}</code>`).join("");
  const always = snap.risk.alwaysProtected.map((item) => `<code>${escapeHtml(item)}</code>`).join("");
  const rules = snap.risk.rules.map((rule) => `<li><strong>${escapeHtml(rule.tier)}</strong>　${escapeHtml(rule.text)}</li>`).join("");
  const gates = snap.gates.length
    ? snap.gates.map((gate) => `<li><code>${escapeHtml(gate.name)}</code> ${escapeHtml(gate.cmd)} ${gate.required ? "必选" : "可选"}</li>`).join("")
    : "<li>还没有门禁。初始化之后才会写入。</li>";
  const guard = state.guardResult ? `<div class="result ${state.guardResult.allowed ? "allow" : "block"}">
      <strong>${state.guardResult.allowed ? "放行" : "拦住"}</strong>
      <span class="exit">退出码 ${state.guardResult.exitCode}</span>
      <p>${escapeHtml(state.guardResult.explanation)}</p>
      <p class="note">守卫原文：${escapeHtml(state.guardResult.reason)}</p>
    </div>` : "";
  return `
    <h2>门禁与安全</h2>
    <p class="lede">章程决定能不能做、做到哪一步必须换人、什么情况下暂停领取。路径守卫在线测试调用真正的 evaluateGuard，退出码 0 放行，2 拦住，命令不会被执行。</p>
    ${workflowLimitsHtml(snap)}
    <div class="grid-2">
      <section class="panel">
        <h3>风险档</h3>
        <ul class="clean">${rules}</ul>
        <p>低风险自动批准：<strong>${snap.risk.autoApproveLowRisk ? "开" : "关"}</strong>。评审上限：${snap.risk.maxOpenFactoryPrs}。自动合并恒为 <strong>false</strong>。</p>
      </section>
      <section class="panel">
        <h3>受保护路径</h3>
        <p>当前运行器：</p>
        <div class="paths">${paths}</div>
        <p>即使目标仓库漏写，这些也始终受保护：</p>
        <div class="paths">${always}</div>
        <p class="note">依赖类工单可以改锁文件。<code>.factory/runs/**</code> 和 <code>.factory-runner/**</code> 是运行器自己的状态。</p>
      </section>
      <section class="panel">
        <h3>门禁</h3>
        <ul class="clean">${gates}</ul>
        ${snap.risk.upstreamNote ? `<p class="note">${escapeHtml(snap.risk.upstreamNote)}</p>` : ""}
      </section>
      <section class="panel">
        <h3>章程${snap.charter ? ` · ${escapeHtml(snap.charter.source)}` : ""}</h3>
        ${snap.charter ? renderMarkdown(snap.charter.text) : "<p>没有章程文件。</p>"}
      </section>
    </div>
    <section class="panel">
      <h3>路径守卫</h3>
      <p class="lede">输入 shell 命令或文件路径，调用真正的 <code>evaluateGuard</code>。这里只分析，不执行命令。退出码 0 放行，2 拦住。空命令和坏输入按失败关闭。</p>
      <div class="presets">
        ${GUARD_PRESETS.map((preset, index) => `<button type="button" data-act="guard-preset" data-index="${index}">${escapeHtml(preset.label)}</button>`).join("")}
      </div>
      <div class="guard">
        <label class="field">工具
          <select data-field="guard-tool">
            <option ${state.guard.tool === "Bash" ? "selected" : ""}>Bash</option>
            <option ${state.guard.tool === "Write" ? "selected" : ""}>Write</option>
            <option ${state.guard.tool === "Edit" ? "selected" : ""}>Edit</option>
          </select>
        </label>
        <label class="field">命令
          <textarea data-field="guard-command" rows="3">${escapeHtml(state.guard.command)}</textarea>
        </label>
        <label class="field">文件路径
          <input data-field="guard-path" value="${escapeHtml(state.guard.path)}">
        </label>
        <div><button type="button" data-act="guard" ${state.busy ? "disabled" : ""}>测试守卫</button></div>
        ${guard}
      </div>
    </section>`;
}

function skillsHtml(snap) {
  const ticket = selectedTicket();
  const hit = ticket ? `
    <section class="panel">
      <h3>当前工单 ${escapeHtml(ticket.id)} 命中的上下文</h3>
      <p>阶段技能：${escapeHtml(ticket.stageSkill ?? "这一步还不读取阶段技能")}</p>
      <p>领域技能：${escapeHtml(ticket.domainSkillNames.join("、") || "没有按路径命中")}</p>
      <p>计划里记下的领域技能：${escapeHtml(ticket.plan?.domainSkills?.join("、") || "还没有计划")}</p>
      <p>计划读过的教训：${escapeHtml(ticket.plan?.lessonsConsulted?.join("、") || "还没有")}</p>
      <ul class="clean">${ticket.skillRoutes.map((route) => `<li><code>${escapeHtml(route.glob)}</code> → ${escapeHtml(route.skill ?? (route.protected ? "受保护，不配技能" : "无"))}</li>`).join("")}</ul>
      <p class="note">目标仓库的 AGENTS.md 只以路径指出，不整篇塞进上下文。</p>
    </section>` : `<p class="note">在流水线里点开一张工单，这里会显示它命中的技能。</p>`;
  const list = (items, source) => items.map((skill) => `
    <article class="skill">
      <button type="button" class="link" data-act="skill" data-name="${escapeHtml(skill.name)}" data-source="${source}">${escapeHtml(skill.title)}</button>
      <div class="note">${skill.kind === "stage" ? "阶段技能" : "领域技能"} · ${escapeHtml(skill.name)}</div>
      <p>${escapeHtml(skill.summary)}</p>
    </article>`).join("") || `<p class="note">没有技能文件。</p>`;
  const open = state.skill ? `<section class="panel"><h3>${escapeHtml(state.skill.name)}</h3>${state.skill.error ? `<p>${escapeHtml(state.skill.error)}</p>` : renderMarkdown(state.skill.markdown)}</section>` : "";
  return `
    <h2>项目配置</h2>
    <p class="lede">阶段技能和领域技能分开。一次建造只带当前阶段技能，以及按路径命中的领域技能。批评者和验证者不在建造者进程里。</p>
    ${hit}
    <div class="split">
      <section><h3>工厂技能</h3><div class="skill-list">${list(snap.skills.factory, "factory")}</div></section>
      <section><h3>目标仓库技能</h3><div class="skill-list">${list(snap.skills.repo, "repo")}</div></section>
    </div>
    ${open}`;
}

function executionHtml(snap) {
  const flows = snap.workflows.map((workflow) => {
    const chain = workflow.steps.map((step) => `<span>${escapeHtml(step.name)}<br><small>${escapeHtml(step.label)}</small></span>`).join("<i>→</i>");
    return `<article class="flow"><h3>${escapeHtml(workflow.name)}</h3><p class="note">${escapeHtml(workflow.file)} · 批评上限 ${workflow.questions} · 验证拒绝上限 ${workflow.rejects}</p><div class="chain">${chain}</div></article>`;
  }).join("");
  const routes = Object.entries(snap.routes).map(([type, name]) => `<tr><td>${escapeHtml(type)}</td><td>${escapeHtml(name)}</td></tr>`).join("") || `<tr><td colspan="2">初始化后才有路由。</td></tr>`;
  const trees = snap.worktrees.map((tree) => `<tr><td class="mono">${escapeHtml(tree.path)}</td><td>${escapeHtml(tree.branch ?? "detached")}</td><td class="mono">${escapeHtml(tree.head.slice(0, 8))}</td></tr>`).join("") || `<tr><td colspan="3">还没有 worktree。拒绝和等人批准的工单不会建。</td></tr>`;
  const ports = Object.entries(snap.ports).map(([id, port]) => `<tr><td>${escapeHtml(id)}</td><td class="mono">${port}</td></tr>`).join("") || `<tr><td colspan="2">ports.json 还是空的。</td></tr>`;
  const holders = snap.pool.holders.length ? snap.pool.holders.map((id) => `<span>${escapeHtml(id)}</span>`).join("") : "<span>空闲</span>";
  return `
    <h2>运行环境</h2>
    <p class="lede">每张工单进入建造后才得到自己的 git worktree、稳定端口和并发名额。端口是 4000 加 FNV-1a，写进 ports.json。工作流按任务类型路由。</p>
    <div class="grid-2">
      <section class="panel"><h3>类型路由</h3><table><thead><tr><th>类型</th><th>工作流</th></tr></thead><tbody>${routes}</tbody></table></section>
      <section class="panel"><h3>并发池</h3><p>上限 ${snap.pool.limit}。名额用尽时工单留在待领取。</p><div class="holders paths">${holders}</div></section>
    </div>
    <h3>工作流</h3>
    <div class="grid-2">${flows}</div>
    <h3>git worktree</h3>
    <div class="panel"><table><thead><tr><th>路径</th><th>分支</th><th>HEAD</th></tr></thead><tbody>${trees}</tbody></table></div>
    <h3>端口</h3>
    <div class="panel"><table><thead><tr><th>工单</th><th>端口</th></tr></thead><tbody>${ports}</tbody></table></div>`;
}

function routinesHtml(snap) {
  const rows = snap.routines.map((routine) => `<tr>
    <td>${escapeHtml(routine.name)}</td>
    <td>${escapeHtml(routine.action)}</td>
    <td>${routine.everySeconds} 秒</td>
    <td class="mono">${escapeHtml(routine.lastRun ?? "还没跑过")}</td>
  </tr>`).join("") || `<tr><td colspan="4">初始化后才有例程。默认是 pickup-ready，每 15 秒可以领取一次。</td></tr>`;
  const result = state.routineResult ? `<div class="result allow"><p>${escapeHtml(state.routineResult.message ?? "")}</p><pre class="code"><code>${escapeHtml(JSON.stringify(state.routineResult.result ?? state.routineResult, null, 2))}</code></pre></div>` : "";
  const lessons = snap.lessons.markdown ? renderMarkdown(snap.lessons.markdown) : `<p class="note">还没有教训。工单进入评审、已拒绝或等人时，才会往 memory/lessons.md 追加一节。下一次计划必须列出读过的标题。</p>`;
  return `
    <h2>调度与记忆</h2>
    <p class="lede">例程按时钟判断，没到期就不动队列。可以填模拟时间，相当于命令行的 --now。教训写给下一次计划，下一次必须列出读过的标题。</p>
    <div class="panel"><table><thead><tr><th>例程</th><th>动作</th><th>间隔</th><th>上次运行</th></tr></thead><tbody>${rows}</tbody></table></div>
    <section class="panel">
      <h3>触发 tick</h3>
      <p class="note">留空使用当前时间。填写 ISO 时间就是命令行的 <code>--now</code>，用来模拟到期。</p>
      <label class="field">模拟时间
        <input data-field="routine-now" placeholder="2026-12-16T00:01:00Z" value="${escapeHtml(state.routineNow)}">
      </label>
      <p><button type="button" data-act="tick" ${state.busy ? "disabled" : ""}>触发 tick</button></p>
      ${result}
    </section>
    <section class="panel">
      <h3>教训 ${snap.lessons.headings.length ? `· ${snap.lessons.headings.length} 条` : ""}</h3>
      ${lessons}
    </section>`;
}

function adviceBits(advice, title) {
  if (!advice) return "";
  const list = (items) => (items ?? []).map((line) => `<li>${escapeHtml(line)}</li>`).join("");
  const role = advice.role;
  const parts = [`<p>${escapeHtml(advice.summary)}</p>`];
  if (role === "triage" || role === "plan") {
    const extra = advice.impact?.startsWith(advice.summary) ? advice.impact.slice(advice.summary.length).trim() : advice.impact;
    if (extra && extra !== advice.summary) parts.push(`<p>${escapeHtml(extra)}</p>`);
    if (advice.riskReason) parts.push(`<p>风险理由：${escapeHtml(advice.riskReason)}</p>`);
  }
  if (role === "plan") {
    const plans = list(advice.changePlan);
    if (plans) parts.push(`<ul class="clean">${plans}</ul>`);
  }
  if (role === "diagnosis") {
    if (advice.diagnosis) parts.push(`<p>诊断：${escapeHtml(advice.diagnosis)}</p>`);
    const suggestions = list(advice.suggestions);
    if (suggestions) parts.push(`<ul class="clean">${suggestions}</ul>`);
  }
  if (role === "review") {
    const comments = list(advice.reviewComments);
    const regressions = list(advice.regressions);
    if (comments) parts.push(`<ul class="clean">${comments}</ul>`);
    if (regressions) parts.push(`<ul class="clean">${regressions}</ul>`);
    if (advice.rollbackAdvice) parts.push(`<p>回滚建议：${escapeHtml(advice.rollbackAdvice)}</p>`);
  }
  if (advice.blocked) parts.push(`<div class="callout warn">章程已拒绝：${escapeHtml(advice.blockReason)} 可执行计划没有被替换。</div>`);
  const mode = advice.mode === "live" ? `真实 LLM · ${advice.model}` : "离线演示模式";
  return `<h4>${escapeHtml(title)} · ${escapeHtml(mode)}</h4>${parts.join("")}`;
}

function artifactHtml(ticket) {
  const artifact = state.snapshot?.platform?.artifacts?.find((item) => item.ticketId === ticket.id);
  if (!artifact) return "";
  const hits = artifact.security.protectedPathHits.map((hit) => `${hit.path}（${hit.pattern}）`).join("、");
  const deps = artifact.dependencies.map((item) => `${item.name} ${item.from ?? "∅"} → ${item.to ?? "∅"}`).join("、");
  return `<section class="stage-block">
    <h3>CI 产物</h3>
    <p>HEAD <span class="mono">${escapeHtml(artifact.head)}</span> · 分支 ${escapeHtml(artifact.branch ?? "—")} · 安全扫描 ${artifact.security.clean ? "通过" : "未通过"}</p>
    <p class="note">${escapeHtml(artifact.security.reason)}</p>
    ${hits ? `<p>受保护路径：${escapeHtml(hits)}</p>` : ""}
    ${deps ? `<p>依赖变化：${escapeHtml(deps)}</p>` : ""}
    <pre class="code"><code>${escapeHtml(artifact.diffStat || "(没有 diff)")}</code></pre>
  </section>`;
}

function deliveryHtml(snap) {
  const platform = snap.platform;
  const reviewable = snap.tickets.filter((ticket) => ticket.state === "pr");
  if (!state.releaseTicket && reviewable[0]) state.releaseTicket = reviewable[0].id;
  const options = reviewable.map((ticket) => `<option value="${escapeHtml(ticket.id)}" ${state.releaseTicket === ticket.id ? "selected" : ""}>${escapeHtml(ticket.id)} · ${escapeHtml(ticket.title)}</option>`).join("");
  const envs = platform.releases.environments.map((env) => {
    const canRollback = Boolean(env.rollbackReleaseId);
    return `<article class="panel">
      <h3>${env.name === "production" ? "生产 production" : "预发 staging"}</h3>
      <p>活跃 SHA <span class="mono">${escapeHtml(env.sha ? env.sha.slice(0, 12) : "未部署")}</span></p>
      <p>工单 ${escapeHtml(env.ticketId ?? "—")} · ${env.url ? (env.healthy ? "探活健康" : "探活异常") : "尚未部署"}</p>
      <p class="note">${escapeHtml(env.url ?? "部署成功后会在本机打开 /health")}</p>
      <p><button type="button" data-act="rollback" data-env="${escapeHtml(env.name)}" ${canRollback && !state.busy ? "" : "disabled"}>${canRollback ? "回滚到上一个健康版本" : "没有可回滚版本"}</button></p>
    </article>`;
  }).join("");
  const rows = platform.releases.releases.map((release) => {
    const approve = release.status === "pending-approval"
      ? `<button type="button" data-act="approve-release" data-id="${escapeHtml(release.id)}" ${state.busy ? "disabled" : ""}>批准</button>`
      : "";
    const deploy = release.status === "ready" || release.status === "approved" || release.status === "failed"
      ? `<button type="button" class="primary" data-act="deploy-release" data-id="${escapeHtml(release.id)}" ${state.busy ? "disabled" : ""}>部署</button>`
      : "";
    return `<tr>
      <td class="mono">${escapeHtml(release.id)}</td>
      <td>${escapeHtml(release.environment)}</td>
      <td>${escapeHtml(release.ticketId)}</td>
      <td class="mono">${escapeHtml(release.sha.slice(0, 8))}</td>
      <td>${escapeHtml(release.status)}</td>
      <td>${escapeHtml(release.approvedBy ?? "—")}</td>
      <td>${release.health ? `${release.health.ok ? "通过" : "失败"} ${release.health.latencyMs}ms` : "—"}</td>
      <td class="mini">${approve}${deploy}</td>
    </tr>`;
  }).join("") || `<tr><td colspan="8">还没有发布单。先让工单进入评审。</td></tr>`;
  const audit = platform.releases.audit.map((event) => `<li><span class="mono">${escapeHtml(event.at)}</span> ${escapeHtml(event.action)} ${escapeHtml(event.detail)}</li>`).join("") || "<li>还没有审计记录。</li>";
  return `<h2>发布与环境</h2>
    <p class="lede">发布记录的是已验证构建的快照和探活结果。生产必须先由人批准再部署。回滚切换活跃版本。这里不会把分支合并进主分支。</p>
    <div class="grid-2">${envs}</div>
    <section class="panel">
      <h3>从评审中的工单创建发布单</h3>
      ${reviewable.length ? `<label class="field">工单<select data-field="release-ticket">${options}</select></label>` : `<p class="note">没有评审中的工单。</p>`}
      <label class="field">生产批准人（只有生产部署需要）<input data-field="approver" value="${escapeHtml(state.approver)}" placeholder="你的名字"></label>
      <div class="mini">
        <button type="button" class="primary" data-act="stage-release" ${state.busy || !reviewable.length ? "disabled" : ""}>发布到预发</button>
        <button type="button" data-act="prod-release" ${state.busy || !reviewable.length ? "disabled" : ""}>提交生产发布</button>
      </div>
      <p class="note">预发会创建发布单并立刻部署。生产只创建待批准的发布单。</p>
    </section>
    <div class="panel"><table><thead><tr><th>发布单</th><th>环境</th><th>工单</th><th>SHA</th><th>状态</th><th>批准人</th><th>探活</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <section class="panel"><h3>审计</h3><ul class="clean">${audit}</ul></section>`;
}

function aiopsHtml(snap) {
  const platform = snap.platform;
  const metrics = platform.observe.metrics.map((metric) => `<article class="kpi ${metric.healthy ? "" : metric.url ? "stop" : ""}">
      <b>${metric.healthy ? "健康" : metric.url ? "异常" : "未部署"}</b>
      <span>${escapeHtml(metric.environment)} · ${escapeHtml(metric.sha ? metric.sha.slice(0, 8) : "无 SHA")}</span>
      <span>延迟 ${metric.latencyMs ?? "—"} ms · 日志错误率 ${Math.round(metric.errorRate * 100)}% · 打开告警 ${metric.openAlerts}</span>
    </article>`).join("");
  const logs = platform.observe.logs.map((log) => `<tr><td class="mono">${escapeHtml(log.at)}</td><td>${escapeHtml(log.environment)}</td><td>${escapeHtml(log.level)}</td><td>${escapeHtml(log.message)}</td></tr>`).join("") || `<tr><td colspan="4">还没有运行日志。</td></tr>`;
  const alerts = platform.observe.alerts.map((alert) => `<article class="queue-item">
      <div>
        <span class="run-id">${escapeHtml(alert.environment)} · ${escapeHtml(alert.severity)}</span>
        <h3>${escapeHtml(alert.title)}</h3>
        <p class="note">${escapeHtml(alert.detail)}</p>
      </div>
      <div class="mini"><button type="button" data-act="analyze-alert" data-id="${escapeHtml(alert.id)}" ${state.busy ? "disabled" : ""}>根因分析</button></div>
    </article>`).join("") || `<p class="note">没有告警。可以注入一场演练。</p>`;
  const analysis = state.analysis ? `<section class="panel">
      <h3>根因分析 · ${escapeHtml(state.analysis.mode === "live" ? state.analysis.model : "离线演示模式")}</h3>
      <p>${escapeHtml(state.analysis.rootCause || state.analysis.summary)}</p>
      <p>置信度 ${escapeHtml(state.analysis.confidence)} · 影响 ${escapeHtml(state.analysis.impact)}</p>
      <ul class="clean">${(state.analysis.actions ?? []).map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
      <p class="note">${escapeHtml((state.analysis.evidence ?? []).join("；"))}</p>
      <p class="note">${escapeHtml((state.analysis.constraints ?? []).join("；"))}</p>
      <p><button type="button" class="primary" data-act="ticket-from-analysis" data-id="${escapeHtml(state.analysis.id)}" ${state.busy ? "disabled" : ""}>一键生成修复工单</button></p>
    </section>` : "";
  const postmortem = state.postmortem ? `<section class="panel">
      <h3>${escapeHtml(state.postmortem.title)}</h3>
      <p>${escapeHtml(state.postmortem.cause)}</p>
      <p>防范：${escapeHtml(state.postmortem.prevention)}</p>
      <ul class="clean">${(state.postmortem.timeline ?? []).map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
      <p><button type="button" data-act="accept-lesson" data-id="${escapeHtml(state.postmortem.id)}" ${state.busy || state.postmortem.accepted ? "disabled" : ""}>${state.postmortem.accepted ? "已写入教训" : "写入教训"}</button></p>
    </section>` : "";
  const alertOptions = platform.observe.alerts.map((alert) => `<option value="${escapeHtml(alert.id)}">${escapeHtml(alert.title)}</option>`).join("");
  const releaseOptions = platform.releases.releases.map((release) => `<option value="${escapeHtml(release.id)}">${escapeHtml(release.id)} · ${escapeHtml(release.status)}</option>`).join("");
  const ticketOptions = snap.tickets.map((ticket) => `<option value="${escapeHtml(ticket.id)}">${escapeHtml(ticket.id)} · ${escapeHtml(stateLabel(ticket.state))}</option>`).join("");
  const sourceOptions = state.postmortemKind === "release" ? releaseOptions : state.postmortemKind === "ticket" ? ticketOptions : alertOptions;
  return `<h2>可观测与 AIOps</h2>
    <p class="lede">健康、日志和告警都记在运行目录里。没有 Prometheus 时，用故障演练走完「告警 → 根因 → 人工确认建单」。模型只给分析和建议。</p>
    <div class="kpis">${metrics}</div>
    <div class="mini">
      <button type="button" data-act="probe" ${state.busy ? "disabled" : ""}>重新探活</button>
    </div>
    <section class="panel">
      <h3>故障演练</h3>
      <label class="field">环境<select data-field="fault-env"><option value="staging" ${state.faultEnv === "staging" ? "selected" : ""}>staging</option><option value="production" ${state.faultEnv === "production" ? "selected" : ""}>production</option></select></label>
      <label class="field">现象<select data-field="fault-kind">${FAULTS.map(([id, label]) => `<option value="${id}" ${state.faultKind === id ? "selected" : ""}>${label}</option>`).join("")}</select></label>
      <p><button type="button" class="primary" data-act="inject" ${state.busy ? "disabled" : ""}>注入异常日志与告警</button></p>
    </section>
    <h3>告警</h3>
    <div class="queue">${alerts}</div>
    ${analysis}
    <h3>运行日志</h3>
    <div class="panel"><table><thead><tr><th>时间</th><th>环境</th><th>级别</th><th>内容</th></tr></thead><tbody>${logs}</tbody></table></div>
    <section class="panel">
      <h3>复盘</h3>
      <label class="field">来源<select data-field="pm-kind"><option value="alert" ${state.postmortemKind === "alert" ? "selected" : ""}>告警</option><option value="release" ${state.postmortemKind === "release" ? "selected" : ""}>发布</option><option value="ticket" ${state.postmortemKind === "ticket" ? "selected" : ""}>工单</option></select></label>
      <label class="field">对象<select data-field="pm-id">${sourceOptions || `<option value="">没有对象</option>`}</select></label>
      <p><button type="button" data-act="postmortem" ${state.busy ? "disabled" : ""}>生成复盘</button></p>
    </section>
    ${postmortem}`;
}

function modelsHtml(snap) {
  const llm = snap.platform.llm;
  const form = state.llmForm ?? { enabled: llm.enabled, baseUrl: llm.baseUrl, model: llm.model, temperature: String(llm.temperature), apiKey: "" };
  const traces = snap.platform.traces.map((trace) => `<tr>
      <td class="mono">${escapeHtml(trace.at)}</td>
      <td>${escapeHtml(trace.role)}</td>
      <td>${escapeHtml(trace.mode === "live" ? trace.model : "离线演示")}</td>
      <td>${trace.latencyMs}ms</td>
      <td>${escapeHtml(trace.status)}</td>
      <td>${escapeHtml(trace.conclusion)}</td>
    </tr>`).join("") || `<tr><td colspan="6">还没有调用记录。跑一张工单或做一次根因分析后会出现。</td></tr>`;
  return `<h2>模型与配置</h2>
    <p class="lede">当前是<strong>${escapeHtml(llm.modeLabel)}</strong>。配置写在目标仓库的 <code>.factory-runner/llm-config.json</code>，不进 git。界面只显示密钥末四位。</p>
    <div class="callout ${llm.mode === "live" ? "" : "warn"}">启用开关打开且保存了 API Key 时，分诊建议、失败诊断、代码评审、根因分析和复盘会调用 OpenAI 兼容的 <code>/chat/completions</code>。没配密钥时用内置结构化演示，流水线和测试不用联网。</div>
    <section class="panel">
      <label class="checkline"><input type="checkbox" data-field="llm-enabled" ${form.enabled ? "checked" : ""}> 启用真实模型</label>
      <label class="field">Base URL<input data-field="llm-base" value="${escapeHtml(form.baseUrl)}" placeholder="https://api.openai.com/v1"></label>
      <label class="field">Model<input data-field="llm-model" value="${escapeHtml(form.model)}" placeholder="gpt-4o-mini"></label>
      <label class="field">API Key<input type="password" autocomplete="off" data-field="llm-key" value="${escapeHtml(form.apiKey)}" placeholder="${llm.hasApiKey ? `已保存 ${escapeHtml(llm.keyHint)}，留空则保留` : "未配置"}"></label>
      <label class="field">Temperature<input data-field="llm-temperature" value="${escapeHtml(String(form.temperature))}"></label>
      <div class="mini">
        <button type="button" class="primary" data-act="save-llm" ${state.busy ? "disabled" : ""}>保存配置</button>
        <button type="button" data-act="test-llm" ${state.busy ? "disabled" : ""}>测试连接</button>
        <button type="button" data-act="clear-key" ${state.busy ? "disabled" : ""}>清除密钥</button>
      </div>
      <p class="note">密钥来源：${llm.configuredBy === "env" ? "环境变量优先" : llm.configuredBy === "file" ? "运行目录" : "默认"}。测试连接失败不会改门禁结果。</p>
    </section>
    <h3>调用追踪</h3>
    <div class="panel"><table><thead><tr><th>时间</th><th>角色</th><th>模型</th><th>耗时</th><th>状态</th><th>结论</th></tr></thead><tbody>${traces}</tbody></table></div>`;
}

function drawerHtml(ticket) {
  const commands = ticket.commands.map((command) => `
    <button type="button" class="${command.command === "merge" ? "merge" : command.command === "cancel" ? "danger" : command.command === "ready" || command.command === "run" || command.command === "approve" || command.command === "retry" ? "primary" : ""}" data-act="command" data-command="${escapeHtml(command.command)}" ${command.enabled && !state.busy ? "" : "disabled"} title="${escapeHtml(command.reason)}">${escapeHtml(command.label)}</button>`).join("");
  const why = ticket.commands.filter((command) => !command.enabled).map((command) => `<li>${escapeHtml(command.reason)}</li>`).join("");
  const last = state.lastAction && state.lastAction.command && state.selected === ticket.id ? `
    <div class="result ${state.lastAction.ok ? "allow" : "block"}">
      <p>${escapeHtml(state.lastAction.message || state.lastAction.error || "")}</p>
      ${state.lastAction.merge ? `<pre class="code"><code>${escapeHtml(JSON.stringify(state.lastAction.merge, null, 2))}</code></pre>` : ""}
    </div>` : "";
  const history = ticket.history.map((item) => `<li><time class="mono">${escapeHtml(item.at)}</time><span><strong>${escapeHtml(stateLabel(item.state))}</strong> ${escapeHtml(ACTION_ZH[item.action] ?? item.action)}</span></li>`).join("") || "<li>还没有流转。</li>";
  const checks = Object.entries(state.snapshot.checklists).map(([stage, items]) => {
    const have = new Set(ticket.checklist[stage] ?? []);
    return `<div><h4>${escapeHtml(stage)}</h4><ul>${items.map((item) => `<li class="${have.has(item) ? "done" : "todo"}">${escapeHtml(ITEM_ZH[item] ?? item)}</li>`).join("")}</ul></div>`;
  }).join("");
  const files = [...new Set([...(ticket.paths ?? []), ...(ticket.plan?.files ?? [])])];
  const plan = ticket.plan ? `
    <p>${escapeHtml(ticket.plan.summary)}</p>
    <p>风险 ${escapeHtml(ticket.plan.risk)} · 置信度 ${escapeHtml(ticket.plan.confidence)} · 撤回证明 ${ticket.plan.proveWithdrawal ? "要做" : "不做"}</p>
    <p>文件：${escapeHtml(ticket.plan.files.join("、") || "无")}</p>
    <ul class="clean">${ticket.plan.acceptance.map((item) => `<li><code>${escapeHtml(item.command)}</code> 期望退出码 ${item.expectExit ?? 0}</li>`).join("")}</ul>
    <p class="note">${escapeHtml(ticket.plan.testsJustification)}</p>` : `<p class="note">还没有计划。</p>`;
  const criticNotes = ticket.notes.filter((note) => note.includes("critic") || note.includes("classified") || note.includes("awaiting") || note.includes("auto-approved") || note.includes("refused"));
  const verified = ticket.verified.length ? `<table><thead><tr><th>种类</th><th>名称</th><th>命令</th><th>退出码</th><th>必选</th></tr></thead><tbody>
    ${ticket.verified.map((item) => `<tr><td>${escapeHtml(item.kind)}</td><td>${escapeHtml(item.name)}</td><td class="mono">${escapeHtml(item.command)}</td><td class="exit ${item.exitCode === 0 ? "ok" : "bad"}">${item.exitCode}</td><td>${item.required ? "是" : "否"}</td></tr>`).join("")}
  </tbody></table>` : `<p class="note">还没有验证记录。</p>`;
  const withdrawal = ticket.withdrawal ? `<p>已撤回：${ticket.withdrawal.performed ? "是" : "否"}。撤回后失败：${ticket.withdrawal.failedWhenWithdrawn ? "是" : "否"}。${escapeHtml(ticket.withdrawal.detail)}</p>` : `<p class="note">没有撤回证明。</p>`;
  const limits = ticket.limits ? `批评 ${ticket.criticRejects}/${ticket.limits.questions}，验证 ${ticket.verifyRejects}/${ticket.limits.rejects}。大于上限才停在等人，等于上限时一次通过仍可进入评审。` : "还没有工作流上限。";
  const agents = ticket.agentRuns.length ? ticket.agentRuns.map((run) => `<li>${escapeHtml(run.role)} · pid ${run.pid}</li>`).join("") : "<li>还没有子进程。</li>";
  const report = ticket.reportMarkdown ? renderMarkdown(ticket.reportMarkdown) : `<p class="note">还没有交付报告。</p>`;
  const notes = ticket.notes.map((note) => `<li>${escapeHtml(note)}</li>`).join("") || "<li>空</li>";
  return `
    <div class="drawer-head">
      <div class="title-block">
        <p class="kicker">流水线 #${escapeHtml(ticket.id)} · ${escapeHtml(ticket.workflow ?? "未选工作流")}</p>
        <h2>${escapeHtml(ticket.title)}</h2>
        <p class="meta">
          <span class="pill">${escapeHtml(stateLabel(ticket.state))}</span>
          <span class="pill ${escapeHtml(ticket.risk ?? "")}">风险 ${escapeHtml(riskLabel(ticket.risk))}</span>
          <span class="pill">${escapeHtml(typeLabel(ticket.type))}</span>
          <span class="pill">批准 ${escapeHtml(ticket.approval ?? "未定")}</span>
        </p>
        <p class="note">分支 ${escapeHtml(ticket.branch ?? "还没有")} · 端口 ${ticket.port ?? "还没有"}</p>
        <p class="mono">${escapeHtml(ticket.worktree ?? "进入建造后才会有 worktree")}</p>
      </div>
      <button type="button" class="close" data-act="close">关闭</button>
    </div>
    ${stagesHtml(ticket)}
    <div class="actions">${commands}</div>
    <details class="why"><summary>哪些命令现在不能用</summary><ul>${why}</ul></details>
    ${last}
    <section class="stage-block">
      <h3>阶段与门禁日志</h3>
      <div class="callout">${escapeHtml(ticket.judgeNote)} 自报 claimedGreen 现在是 <strong>${ticket.claimedGreen ? "true" : "false"}</strong>，不参与判定。</div>
      <p>${escapeHtml(limits)}</p>
      <h4>阶段清单</h4>
      <div class="checks">${checks}</div>
      <h4>计划</h4>
      ${plan}
      <h4>批评者</h4>
      <ul class="clean">${criticNotes.map((note) => `<li>${escapeHtml(note)}</li>`).join("") || "<li>还没有批评记录。</li>"}</ul>
      <h4>门禁、验收与保留测试</h4>
      ${verified}
      <h4>撤回证明</h4>
      ${withdrawal}
      <h4>日志</h4>
      <ul class="clean">${notes}</ul>
    </section>
    <section class="stage-block sec-human">
      <h3>AI 辅助（不参与判定）</h3>
      <p class="note">这里的文字来自分诊、计划、失败诊断和代码评审。它不改退出码，不代替 Critic，也不许自动合并。</p>
      ${adviceBits(ticket.ai?.triage, "分诊")}
      ${adviceBits(ticket.ai?.plan, "计划")}
      ${adviceBits(ticket.ai?.diagnosis, "失败诊断")}
      ${adviceBits(ticket.ai?.review, "代码评审与发布风险")}
      ${ticket.ai ? `<p class="note">${escapeHtml((ticket.ai.review ?? ticket.ai.plan ?? ticket.ai.triage)?.constraints?.join("；") ?? "")}</p>` : `<p class="note">这张工单还没有 AI 记录。</p>`}
    </section>
    ${artifactHtml(ticket)}
    <section class="stage-block">
      <h3>交付与合并闸门</h3>
      <p>机器已验证和仍需人看是分开的。请求合并不会推送，也不会调用 gh，返回值始终是 <code>merged: false</code>。</p>
      ${report}
    </section>
    <details>
      <summary>流转、文件与子进程</summary>
      <ol class="timeline">${history}</ol>
      <div class="paths">${files.map((file) => `<code>${escapeHtml(file)}</code>`).join("") || "<span class='note'>还没有文件</span>"}</div>
      <p>阶段技能 ${escapeHtml(ticket.stageSkill ?? "无")} · 领域技能 ${escapeHtml(ticket.domainSkillNames.join("、") || "无")}</p>
      <ul class="clean">${agents}</ul>
      <p class="note">批评者和验证者是单独的进程。</p>
    </details>`;
}

function standardsHtml(snap) {
  const standards = snap.standards ?? { skills: [], routes: [], lessons: [], designs: [], detected: [] };
  const stageLabel = { plan: "计划", critic: "批评", build: "建造", verify: "验证", pr: "评审" };
  const severityLabel = { blocker: "阻断", warn: "警告" };
  const enforceLabel = { static: "静态门禁", test: "测试", "human-review": "人工评审" };
  const engineering = standards.skills.filter((skill) => skill.group === "engineering");
  const engineeringCards = engineering.map((skill) => `
    <article class="skill">
      <h3><button type="button" class="link" data-act="skill" data-name="${escapeHtml(skill.name)}" data-source="${skill.origin === "repo" ? "repo" : "factory"}">${escapeHtml(skill.title)}</button></h3>
      <p class="note">工程技能 · ${escapeHtml(skill.name)} · ${skill.origin === "repo" ? "仓库优先" : "工厂内置"}</p>
      <p>${escapeHtml(skill.description)}</p>
      <p>文件：${skill.globs.map((glob) => `<code>${escapeHtml(glob)}</code>`).join(" ") || "（技能未声明 glob）"}</p>
      <p>建议门禁：${skill.recommendedGates.map((gate) => `<code>${escapeHtml(gate)}</code>`).join(" ") || "（无）"}</p>
    </article>`).join("") || `<p class="note">没有工程红线技能。</p>`;
  const skillDoc = state.skill && state.skillSource === "standards"
    ? `<section class="panel"><h3>${escapeHtml(state.skill.name)}</h3>${state.skill.error ? `<p>${escapeHtml(state.skill.error)}</p>` : `<div class="md">${renderMarkdown(state.skill.markdown)}</div>`}</section>`
    : "";
  const picked = standards.skills.filter((skill) => skill.group === "language" || skill.group === "ui");
  const skills = picked.map((skill) => `
    <article class="skill">
      <h3>${escapeHtml(skill.title)}</h3>
      <p class="note">${skill.group === "language" ? "语言技能" : "界面技能"} · ${escapeHtml(skill.name)} · ${skill.origin === "repo" ? "仓库优先" : "工厂内置"}</p>
      <p>${escapeHtml(skill.description)}</p>
      <p>文件：${skill.globs.map((glob) => `<code>${escapeHtml(glob)}</code>`).join(" ") || "（技能未声明 glob）"}</p>
      <p>建议门禁：${skill.recommendedGates.map((gate) => `<code>${escapeHtml(gate)}</code>`).join(" ") || "（无）"}</p>
    </article>`).join("") || `<p class="note">没有语言或界面技能。</p>`;
  const detected = (standards.detected ?? []).map((item) => {
    const files = item.evidence.map((file) => `<code>${escapeHtml(file)}</code>`).join("、");
    const title = item.flavor === "netfx"
      ? `.NET Framework ${item.framework || "4.x"}（MSBuild / Windows）`
      : item.flavor === "sdk"
        ? "SDK 风格 .NET"
        : item.id;
    return `<li>${escapeHtml(title)}：${files}</li>`;
  }).join("") || "<li>这个仓库没有识别出 C#、C++、Java 或 Python。</li>";
  const routes = (standards.routes ?? []).map((route) => `<tr><td><code>${escapeHtml(route.glob)}</code></td><td>${escapeHtml(route.skill ?? (route.protected ? "受保护" : "无"))}</td><td>${escapeHtml(route.source)}</td></tr>`).join("");
  const lessons = (standards.lessons ?? []).map((lesson) => `<article class="skill"><h3>${escapeHtml(lesson.heading)}</h3><p>${escapeHtml(lesson.body)}</p></article>`).join("") || `<p class="note">还没有团队经验。下面可以加一条，分诊和计划会读到。</p>`;
  const designs = (standards.designs ?? []).map((pack) => {
    const images = (pack.images ?? []).map((image) => `<figure class="shot"><img src="/api/design-file?path=${encodeURIComponent(image)}" alt="${escapeHtml(pack.title)}"><figcaption><code>${escapeHtml(image)}</code></figcaption></figure>`).join("");
    const acceptance = (pack.acceptance ?? []).map((item) => `<li><code>${escapeHtml(item.id)}</code> ${escapeHtml(item.text)}</li>`).join("") || "<li>没有验收条目。</li>";
    const contracts = (pack.contracts ?? []).map((item) => `<li><code>${escapeHtml(item.path)}</code> · ${escapeHtml(item.kind)}${item.exists ? "" : " · 缺失"}</li>`).join("") || "<li>没有契约文件。</li>";
    return `<article class="panel">
      <h3>${escapeHtml(pack.title)} · ${escapeHtml(pack.target)}</h3>
      <p>${escapeHtml(pack.summary)}</p>
      <p class="note">${escapeHtml(pack.specPath)}${pack.prismRegion ? ` · 区域 ${escapeHtml(pack.prismRegion)}` : ""}</p>
      <div class="shots">${images}</div>
      <h4>验收</h4>
      <ul class="clean">${acceptance}</ul>
      <h4>契约</h4>
      <ul class="clean">${contracts}</ul>
    </article>`;
  }).join("") || `<p class="note">仓库里没有 docs/designs/&lt;slug&gt;/spec.md。</p>`;
  const findings = state.wpfResult?.findings ?? [];
  const findingRows = findings.map((item) => `<tr><td>${escapeHtml(item.severity === "error" ? "错误" : "提示")}</td><td><code>${escapeHtml(item.rule)}</code></td><td class="mono">${escapeHtml(item.file)}:${item.line}</td><td>${escapeHtml(item.message)}</td></tr>`).join("");
  const wpfBanner = state.wpfResult ? `<div class="result ${state.wpfResult.ok ? "allow" : "block"}"><p>${escapeHtml(state.wpfResult.note || state.wpfResult.line || "")}</p><p class="mono">${escapeHtml(state.wpfResult.line || "")}</p></div>` : "";
  const review = standards.engineeringReview ?? { title: "工程评审清单", dimensions: [], items: [] };
  const reviewItems = (review.items ?? []).filter((item) => {
    if (state.reviewStage && item.stage !== state.reviewStage) return false;
    if (state.reviewCategory && item.category !== state.reviewCategory) return false;
    if (state.reviewSeverity && item.severity !== state.reviewSeverity) return false;
    return true;
  });
  const dimOptions = (review.dimensions ?? []).map((dim) => `<option value="${escapeHtml(dim.id)}" ${state.reviewCategory === dim.id ? "selected" : ""}>${escapeHtml(dim.index)}. ${escapeHtml(dim.title)}</option>`).join("");
  const reviewRows = reviewItems.map((item) => `<tr>
    <td class="${item.severity === "blocker" ? "tag-blocker" : "tag-warn"}">${escapeHtml(severityLabel[item.severity] || item.severity)}</td>
    <td>${escapeHtml(stageLabel[item.stage] || item.stage)}</td>
    <td>${escapeHtml((review.dimensions ?? []).find((dim) => dim.id === item.category)?.title || item.category)}</td>
    <td>${escapeHtml(enforceLabel[item.enforceable] || item.enforceable)}</td>
    <td><code>${escapeHtml(item.id)}</code><br>${escapeHtml(item.term)}</td>
    <td>${escapeHtml(item.criteria)}</td>
  </tr>`).join("") || `<tr><td colspan="6">这个筛选条件下没有条目。</td></tr>`;
  const guardFindings = state.guardrailsResult?.findings ?? [];
  const guardRows = guardFindings.map((item) => `<tr><td>${escapeHtml(item.severity === "error" ? "阻断" : "警告")}</td><td><code>${escapeHtml(item.rule)}</code></td><td class="mono">${escapeHtml(item.file)}:${item.line}</td><td>${escapeHtml(item.message)}</td></tr>`).join("");
  const guardBanner = state.guardrailsResult ? `<div class="result ${state.guardrailsResult.ok ? "allow" : "block"}"><p>${escapeHtml(state.guardrailsResult.note || "")}</p><p class="mono">${escapeHtml(state.guardrailsResult.line || "")}</p></div>` : "";
  return `
    <h2>规范与设计</h2>
    <p class="lede">语言技能、界面技能、工程红线和仓库路由会在分诊和计划时按路径读入。十二维评审清单给人看。工程红线静态检查只阻断空捕获、硬编码密钥和把值拼进 SQL 语句。</p>
    <h3>工程技能</h3>
    <p class="note">engineering-guardrails 是没有更具体技能时的源码兜底。security-and-reliability 只在接口、数据、中间件和 SQL 路径上加载。仓库 .factory/routes.yml 可以改这些 glob。</p>
    <div class="skill-list">${engineeringCards}</div>
    ${skillDoc}
    <section class="panel">
      <h3>${escapeHtml(review.title || "工程评审清单")}</h3>
      <p class="note">共 ${review.items?.length ?? 0} 条，当前显示 ${reviewItems.length} 条。静态门禁只覆盖清单里 enforceable 为 static 的红线；其余留给测试或人工评审。说明见 docs/工程红线与代码评审清单.md。</p>
      <div class="filters">
        <label class="field">阶段
          <select data-field="review-stage">
            <option value="" ${state.reviewStage === "" ? "selected" : ""}>全部</option>
            <option value="plan" ${state.reviewStage === "plan" ? "selected" : ""}>计划</option>
            <option value="critic" ${state.reviewStage === "critic" ? "selected" : ""}>批评</option>
            <option value="build" ${state.reviewStage === "build" ? "selected" : ""}>建造</option>
            <option value="verify" ${state.reviewStage === "verify" ? "selected" : ""}>验证</option>
            <option value="pr" ${state.reviewStage === "pr" ? "selected" : ""}>评审</option>
          </select>
        </label>
        <label class="field">维度
          <select data-field="review-category">
            <option value="" ${state.reviewCategory === "" ? "selected" : ""}>全部</option>
            ${dimOptions}
          </select>
        </label>
        <label class="field">级别
          <select data-field="review-severity">
            <option value="" ${state.reviewSeverity === "" ? "selected" : ""}>全部</option>
            <option value="blocker" ${state.reviewSeverity === "blocker" ? "selected" : ""}>阻断</option>
            <option value="warn" ${state.reviewSeverity === "warn" ? "selected" : ""}>警告</option>
          </select>
        </label>
      </div>
    <div class="scroll-x"><table class="review-table"><thead><tr><th>级别</th><th>阶段</th><th>维度</th><th>约束</th><th>条目</th><th>怎样核对</th></tr></thead><tbody>${reviewRows}</tbody></table></div>
    </section>
    <section class="panel">
      <h3>工程红线静态检查</h3>
      <p class="note">填仓库路径就检查那个目录。也可以贴一段源码，并用文件名决定语言。阻断项让 FACTORY_GATES 变红；警告只列出来。命令是 factory guardrails-check，review-check 是同一条。</p>
      <label class="field">仓库路径
        <input data-field="guardrails-repo" value="${escapeHtml(state.guardrailsRepo)}" placeholder="${escapeHtml(snap.repo)}">
      </label>
      <label class="field">文件名（只在贴了源码时使用）
        <input data-field="guardrails-file" value="${escapeHtml(state.guardrailsFile)}" placeholder="src/Snippet.ts">
      </label>
      <label class="field">源码片段
        <textarea data-field="guardrails-snippet" rows="6" placeholder="catch (err) {}">${escapeHtml(state.guardrailsSnippet)}</textarea>
      </label>
      <p><button type="button" data-act="guardrails-check" ${state.busy ? "disabled" : ""}>运行工程红线检查</button></p>
      ${guardBanner}
      ${guardFindings.length ? `<table><thead><tr><th>级别</th><th>规则</th><th>位置</th><th>说明</th></tr></thead><tbody>${guardRows}</tbody></table>` : ""}
    </section>
    <section class="panel"><h3>识别到的语言栈</h3><ul class="clean">${detected}</ul></section>
    <h3>语言与界面技能</h3>
    <div class="skill-list">${skills}</div>
    <h3>路由规则</h3>
    <div class="panel"><table><thead><tr><th>Glob</th><th>技能</th><th>来源</th></tr></thead><tbody>${routes}</tbody></table></div>
    <div class="grid-2">
      <section class="panel">
        <h3>团队经验</h3>
        ${lessons}
        <h4>加一条</h4>
        <label class="field">标题
          <input data-field="lesson-heading" value="${escapeHtml(state.lessonHeading)}" placeholder="例如：WPF 页面不写死颜色">
        </label>
        <label class="field">正文
          <textarea data-field="lesson-body" rows="3">${escapeHtml(state.lessonBody)}</textarea>
        </label>
        <p><button type="button" data-act="add-lesson" ${state.busy ? "disabled" : ""}>写入教训</button></p>
        <label class="field">导入 Markdown（按 ## 标题拆开）
          <textarea data-field="lesson-import" rows="4" placeholder="## 标题&#10;&#10;- 一条经验">${escapeHtml(state.lessonImport)}</textarea>
        </label>
        <p><button type="button" data-act="import-lessons" ${state.busy ? "disabled" : ""}>导入</button></p>
      </section>
      <section>
        <h3>设计包</h3>
        ${designs}
      </section>
    </div>
    <section class="panel">
      <h3>WPF / Prism + UnionRes + UIShell.OSGi 静态检查</h3>
      <p class="note">填仓库路径就检查那个目录。也可以只贴 XAML、代码隐藏或 ViewModel。两者都填时，用仓库里的资源目录核对片段里的键。只有工程引用了 UIShell.OSGi、代码里出现 using UIShell.OSGi，或存在 Bundle 形态的 Manifest.xml 时，才检查插件清单和 IBundleActivator。这条静态检查在 Linux 和 Windows 上都能跑。.NET Framework 4.7.2 的 nuget / msbuild / vstest 只在 Windows runner 上执行。</p>
      <label class="field">仓库路径
        <input data-field="wpf-repo" value="${escapeHtml(state.wpfRepo)}" placeholder="${escapeHtml(snap.repo)}">
      </label>
      <label class="field">XAML
        <textarea data-field="wpf-xaml" rows="5" placeholder="<UserControl ...>">${escapeHtml(state.wpfXaml)}</textarea>
      </label>
      <label class="field">代码隐藏 .xaml.cs
        <textarea data-field="wpf-code" rows="4">${escapeHtml(state.wpfCode)}</textarea>
      </label>
      <label class="field">ViewModel
        <textarea data-field="wpf-vm" rows="4">${escapeHtml(state.wpfVm)}</textarea>
      </label>
      <p>
        <button type="button" data-act="wpf-check" ${state.busy ? "disabled" : ""}>运行静态检查</button>
        <button type="button" data-act="wpf-catalog" ${state.busy ? "disabled" : ""}>只提取目录</button>
      </p>
      ${wpfBanner}
      ${findings.length ? `<table><thead><tr><th>级别</th><th>规则</th><th>位置</th><th>说明</th></tr></thead><tbody>${findingRows}</tbody></table>` : ""}
      ${state.wpfResult?.catalog ? `<p class="note">目录 ${state.wpfResult.catalog.entries.length} 个键。</p><pre class="code"><code>${escapeHtml(JSON.stringify(state.wpfResult.catalog.entries.slice(0, 20), null, 2))}</code></pre>` : ""}
    </section>`;
}

function render() {
  const snap = state.snapshot;
  document.getElementById("top").innerHTML = headerHtml();
  const banner = document.getElementById("banner");
  banner.className = state.banner?.kind ?? "";
  banner.textContent = bannerHtml();
  document.getElementById("nav").innerHTML = NAV.map(([group, items]) => `<div class="nav-label">${escapeHtml(group)}</div>${items.map(([id, label]) => `<button type="button" data-act="nav" data-view="${id}" ${state.view === id ? 'aria-current="page"' : ""}>${label}</button>`).join("")}`).join("");
  const main = document.getElementById("main");
  if (!snap) {
    main.innerHTML = `<p class="lede">正在读取工厂状态…</p>`;
  } else if (state.view === "gates") main.innerHTML = boundaryHtml(snap);
  else if (state.view === "config") main.innerHTML = skillsHtml(snap);
  else if (state.view === "runners") main.innerHTML = executionHtml(snap);
  else if (state.view === "schedules") main.innerHTML = routinesHtml(snap);
  else if (state.view === "delivery") main.innerHTML = deliveryHtml(snap);
  else if (state.view === "aiops") main.innerHTML = aiopsHtml(snap);
  else if (state.view === "models") main.innerHTML = modelsHtml(snap);
  else if (state.view === "standards") main.innerHTML = standardsHtml(snap);
  else main.innerHTML = pipelinesHtml(snap);

  const ticket = selectedTicket();
  document.getElementById("drawer").hidden = !ticket;
  document.getElementById("scrim").hidden = !ticket;
  document.getElementById("drawer").innerHTML = ticket ? drawerHtml(ticket) : "";
  document.body.style.overflow = ticket ? "hidden" : "";
}

function onField(event) {
  const field = event.target?.dataset?.field;
  if (!field) return;
  const tag = event.target.tagName;
  if (event.type === "input" && (tag === "SELECT" || event.target.type === "checkbox")) return;
  if (field === "guard-tool") state.guard.tool = event.target.value;
  if (field === "guard-command") state.guard.command = event.target.value;
  if (field === "guard-path") state.guard.path = event.target.value;
  if (field === "routine-now") state.routineNow = event.target.value;
  if (!state.llmForm) state.llmForm = { enabled: false, baseUrl: "", model: "", temperature: "0.2", apiKey: "" };
  if (field === "llm-enabled") state.llmForm.enabled = Boolean(event.target.checked);
  if (field === "llm-base") state.llmForm.baseUrl = event.target.value;
  if (field === "llm-model") state.llmForm.model = event.target.value;
  if (field === "llm-key") state.llmForm.apiKey = event.target.value;
  if (field === "llm-temperature") state.llmForm.temperature = event.target.value;
  if (field === "approver") state.approver = event.target.value;
  if (field === "release-ticket") state.releaseTicket = event.target.value;
  if (field === "fault-kind") state.faultKind = event.target.value;
  if (field === "fault-env") state.faultEnv = event.target.value;
  if (field === "pm-kind") {
    state.postmortemKind = event.target.value;
    state.postmortemId = "";
    render();
  }
  if (field === "pm-id") state.postmortemId = event.target.value;
  if (field === "lesson-heading") state.lessonHeading = event.target.value;
  if (field === "lesson-body") state.lessonBody = event.target.value;
  if (field === "lesson-import") state.lessonImport = event.target.value;
  if (field === "wpf-repo") state.wpfRepo = event.target.value;
  if (field === "wpf-xaml") state.wpfXaml = event.target.value;
  if (field === "wpf-code") state.wpfCode = event.target.value;
  if (field === "wpf-vm") state.wpfVm = event.target.value;
  if (field === "guardrails-repo") state.guardrailsRepo = event.target.value;
  if (field === "guardrails-snippet") state.guardrailsSnippet = event.target.value;
  if (field === "guardrails-file") state.guardrailsFile = event.target.value;
  if (field === "review-stage" || field === "review-category" || field === "review-severity") {
    if (field === "review-stage") state.reviewStage = event.target.value;
    if (field === "review-category") state.reviewCategory = event.target.value;
    if (field === "review-severity") state.reviewSeverity = event.target.value;
    render();
  }
}
document.body.addEventListener("input", onField);
document.body.addEventListener("change", onField);

document.body.addEventListener("click", (event) => {
  const target = event.target.closest("[data-act]");
  if (!target || target.disabled) return;
  const act = target.dataset.act;
  if (act === "nav") {
    state.view = target.dataset.view;
    render();
    return;
  }
  if (act === "layout") {
    state.layout = target.dataset.layout === "board" ? "board" : "runs";
    state.view = "pipelines";
    render();
    return;
  }
  if (act === "close") {
    state.selected = null;
    render();
    return;
  }
  if (act === "open") {
    state.selected = target.dataset.id;
    render();
    return;
  }
  if (act === "refresh") {
    state.busy = true;
    render();
    refresh().catch((error) => setBanner("err", error.message)).finally(() => {
      state.busy = false;
      render();
    });
    return;
  }
  if (act === "init") return void mutate("/api/workspace/init", {});
  if (act === "import") return void mutate("/api/workspace/import", {});
  if (act === "demo") return void mutate("/api/workspace/demo", {});
  if (act === "reset") {
    if (!window.confirm("重置会删掉这份演示工作区里的工单进度，并重新复制 splitbill。继续吗？")) return;
    return void mutate("/api/workspace/reset", {});
  }
  if (act === "command") {
    const id = target.dataset.id || state.selected;
    if (!id) return;
    state.selected = id;
    return void mutate(`/api/tickets/${encodeURIComponent(id)}/actions`, { command: target.dataset.command });
  }
  if (act === "tick") return void mutate("/api/routines/tick", { now: state.routineNow || undefined });
  if (act === "guard-preset") {
    const preset = GUARD_PRESETS[Number(target.dataset.index)];
    if (!preset) return;
    state.guard = { tool: preset.tool, command: preset.command, path: preset.path };
    return void runGuard();
  }
  if (act === "guard") return void runGuard();
  if (act === "skill") {
    state.skillSource = state.view;
    return void openSkill(target.dataset.name, target.dataset.source);
  }
  if (act === "save-llm") {
    const body = llmBody(true);
    if (state.llmForm) state.llmForm.apiKey = "";
    return void mutate("/api/llm/config", body);
  }
  if (act === "test-llm") return void mutate("/api/llm/test", llmBody(true));
  if (act === "clear-key") {
    if (state.llmForm) state.llmForm.apiKey = "";
    return void mutate("/api/llm/config", { clearKey: true });
  }
  if (act === "stage-release") return void mutate("/api/releases", { ticketId: state.releaseTicket, environment: "staging", deploy: true });
  if (act === "prod-release") return void mutate("/api/releases", { ticketId: state.releaseTicket, environment: "production", deploy: false });
  if (act === "approve-release") return void mutate(`/api/releases/${encodeURIComponent(target.dataset.id)}/approve`, { approver: state.approver });
  if (act === "deploy-release") return void mutate(`/api/releases/${encodeURIComponent(target.dataset.id)}/deploy`, {});
  if (act === "rollback") return void mutate(`/api/environments/${encodeURIComponent(target.dataset.env)}/rollback`, {});
  if (act === "probe") return void mutate("/api/observe/probe", {});
  if (act === "inject") return void mutate("/api/observe/inject", { kind: state.faultKind, environment: state.faultEnv });
  if (act === "analyze-alert") return void mutate(`/api/observe/alerts/${encodeURIComponent(target.dataset.id)}/analyze`, {});
  if (act === "ticket-from-analysis") return void mutate(`/api/aiops/analyses/${encodeURIComponent(target.dataset.id)}/ticket`, {});
  if (act === "postmortem") {
    const picked = state.postmortemId || document.querySelector("[data-field='pm-id']")?.value;
    if (!picked) return;
    return void mutate("/api/aiops/postmortem", { kind: state.postmortemKind, id: picked });
  }
  if (act === "accept-lesson") return void mutate(`/api/aiops/postmortems/${encodeURIComponent(target.dataset.id)}/lesson`, {});
  if (act === "add-lesson") return void mutate("/api/standards/lessons", { heading: state.lessonHeading, body: state.lessonBody });
  if (act === "import-lessons") return void mutate("/api/standards/import", { markdown: state.lessonImport });
  if (act === "wpf-check") {
    return void mutate("/api/wpf/check", {
      repoPath: state.wpfRepo,
      xaml: state.wpfXaml,
      codeBehind: state.wpfCode,
      viewModel: state.wpfVm,
    });
  }
  if (act === "wpf-catalog") return void mutate("/api/wpf/catalog", { repoPath: state.wpfRepo });
  if (act === "guardrails-check") {
    return void mutate("/api/guardrails/check", {
      repoPath: state.guardrailsRepo,
      snippet: state.guardrailsSnippet,
      filename: state.guardrailsFile,
    });
  }
});

document.getElementById("scrim").addEventListener("click", () => {
  state.selected = null;
  render();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && state.selected) {
    state.selected = null;
    render();
  }
});

async function runGuard() {
  state.busy = true;
  render();
  try {
    const data = await api("/api/guard", {
      method: "POST",
      body: { tool: state.guard.tool, command: state.guard.command, path: state.guard.path },
    });
    state.guardResult = data.ok === false ? { allowed: false, exitCode: 2, explanation: data.error, reason: data.error } : data;
  } catch (error) {
    state.guardResult = { allowed: false, exitCode: 2, explanation: error.message, reason: error.message };
  } finally {
    state.busy = false;
    render();
  }
}

async function openSkill(name, source) {
  state.busy = true;
  render();
  try {
    const data = await api(`/api/skills/${encodeURIComponent(name)}?source=${encodeURIComponent(source)}`);
    state.skill = data.ok ? data : { name, error: data.error || "读不到技能" };
  } catch (error) {
    state.skill = { name, error: error.message };
  } finally {
    state.busy = false;
    render();
  }
}

refresh().catch((error) => {
  setBanner("err", error instanceof Error ? error.message : String(error));
  render();
});
