import fs from "node:fs";
import path from "node:path";
import { approveTicket, cancelTicket, readPause, readyTicket, retryTicket, reviseTicket } from "./commands.ts";
import { renderHtml, renderStatus } from "./dashboard.ts";
import { runDemo } from "./demo.ts";
import { requestMerge } from "./delivery.ts";
import { initRepo } from "./init.ts";
import { importIssues } from "./issues.ts";
import { evaluateGuard } from "./path-guard.ts";
import { runTicket } from "./pipeline.ts";
import { loadRunner } from "./config.ts";
import { holdoutDir } from "./holdout.ts";
import { tickRoutines } from "./scheduler.ts";
import { addLesson, designCheck, importLessonMarkdown, standardsSnapshot } from "./standards.ts";
import { listTickets, loadTicket } from "./store.ts";
import type { GateSpec } from "./types.ts";
import { startUiServer } from "./ui/server.ts";
import { prepareDemoWorkspace } from "./ui/workspace.ts";
import { ensureDir } from "./util.ts";
import { extractUnionResCatalog } from "./wpf/catalog.ts";
import { isNetFxGate, runNetFxHost } from "./netfx.ts";
import { checkGuardrails } from "./guardrails/check.ts";
import { checkWpf } from "./wpf/check.ts";

function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index < 0 || index + 1 >= args.length) return undefined;
  return args[index + 1];
}

function requireRepo(args: string[]): string {
  const repo = option(args, "--repo");
  if (!repo) throw new Error("pass --repo <path>");
  return path.resolve(repo);
}

function printTicket(id: string, repo: string): void {
  const ticket = loadTicket(repo, id);
  console.log(`${ticket.id}  state=${ticket.state}  risk=${ticket.risk ?? "-"}  approval=${ticket.approval ?? "-"}  label=${ticket.stageLabel ?? "-"}`);
  if (ticket.reportPath) console.log(`report ${ticket.reportPath}`);
}

function help(): void {
  console.log(`软件工厂

  factory init --repo <app>
  factory import --repo <app>
  factory ready --repo <app> <id>
  factory run --repo <app> <id>
  factory approve|revise|retry|cancel --repo <app> <id>
  factory status --repo <app>
  factory dashboard --repo <app> --html <file>
  factory routines tick --repo <app> [--now ISO]
  factory merge --repo <app> <id>
  factory guard          # 从 stdin 读工具 JSON，退出码 2 表示拦住
  factory standards --repo <app>
  factory standards add --repo <app> --heading <标题> --body <正文>
  factory standards import --repo <app> --file <lessons.md>
  factory design-check --repo <app> [--ticket <id>]
  factory wpf-catalog --repo <app> [--out <unionres-catalog.json>]
  factory wpf-check --repo <app> [--catalog <unionres-catalog.json>]
  factory guardrails-check --repo <app>
  factory review-check --repo <app>
  factory netfx-host nuget-restore|msbuild|vstest --repo <app>
  factory demo
  factory ui [--repo <app>] [--port 4173] [--host 127.0.0.1]

没有模型密钥时，流水线使用内置的确定性智能体，并真正执行门禁命令。
打开 GitHub PR 需要 gh 登录，本程序默认不调用 gh，也不自动合并。
wpf-check 在 Linux、macOS、Windows 上做静态检查，不需要 Windows 界面。
guardrails-check 与 review-check 是同一条工程红线检查，打印 FACTORY_GATES 行。
.NET Framework 4.7.2 的 nuget / msbuild / vstest 只在 Windows 上执行；其它系统会说明需要 Windows runner。`);
}

function positional(args: string[]): string[] {
  const values: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--repo" || arg === "--html" || arg === "--now" || arg === "--gates" || arg === "--port" || arg === "--host" || arg === "--heading" || arg === "--body" || arg === "--file" || arg === "--out" || arg === "--catalog" || arg === "--ticket") {
      i++;
      continue;
    }
    if (arg.startsWith("--")) continue;
    values.push(arg);
  }
  return values;
}

const [command, ...args] = process.argv.slice(2);

async function runUi(uiArgs: string[]): Promise<void> {
  const host = option(uiArgs, "--host") ?? "127.0.0.1";
  const portText = option(uiArgs, "--port") ?? "4173";
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`bad port ${portText}`);
  const given = option(uiArgs, "--repo");
  let repo: string;
  let managedDemo = false;
  if (given) {
    repo = path.resolve(given);
    if (!fs.existsSync(repo)) throw new Error(`repo does not exist: ${repo}`);
  } else {
    console.log("未指定 --repo，正在准备 splitbill 演示工作区…");
    const prepared = prepareDemoWorkspace();
    repo = prepared.repo;
    managedDemo = true;
    console.log(prepared.fresh ? `已复制演示仓库到 ${repo}` : `沿用已有演示工作区 ${repo}`);
    console.log(`工单：${prepared.imported.join(" ") || "(无)"}`);
    console.log(prepared.install.detail);
  }
  const ui = await startUiServer({ repo, host, port, managedDemo });
  const browse = host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host;
  console.log(`软件工厂界面  http://${browse}:${ui.port}/`);
  if (browse !== host) console.log(`监听 ${host}:${ui.port}`);
  console.log(`工作区  ${repo}`);
  console.log("按 Ctrl+C 停止。工厂不会自动合并。");
}

try {
  if (!command || command === "help" || command === "--help") {
    help();
  } else if (command === "init") {
    const repo = requireRepo(args);
    const gatesFlag = option(args, "--gates");
    const gates: GateSpec[] | undefined = gatesFlag ? JSON.parse(gatesFlag) as GateSpec[] : undefined;
    const config = initRepo(repo, gates ? { gates } : {});
    console.log(`initialized ${repo}`);
    console.log(`gates: ${config.gates.map((gate) => gate.name).join(", ")}`);
    console.log(config.upstreamNote);
  } else if (command === "import") {
    const ids = importIssues(requireRepo(args));
    console.log(ids.join(" ") || "(no issues)");
  } else if (command === "ready" || command === "run" || command === "approve" || command === "revise" || command === "retry" || command === "cancel") {
    const repo = requireRepo(args);
    const id = positional(args)[0];
    if (!id) throw new Error(`pass a ticket id`);
    if (command === "ready") readyTicket(repo, id);
    if (command === "approve") approveTicket(repo, id);
    if (command === "revise") reviseTicket(repo, id);
    if (command === "retry") retryTicket(repo, id);
    if (command === "cancel") cancelTicket(repo, id);
    if (command === "run") runTicket(repo, id);
    printTicket(id, repo);
  } else if (command === "status") {
    const repo = requireRepo(args);
    console.log(renderStatus(listTickets(repo), readPause(repo)));
  } else if (command === "dashboard") {
    const repo = requireRepo(args);
    const html = renderHtml(listTickets(repo), readPause(repo));
    const file = option(args, "--html");
    if (file) {
      fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
      fs.writeFileSync(file, html);
      console.log(path.resolve(file));
    } else {
      console.log(html);
    }
  } else if (command === "routines") {
    const repo = requireRepo(args);
    const action = positional(args)[0];
    if (action !== "tick") throw new Error("try: factory routines tick --repo <app>");
    const nowText = option(args, "--now");
    const result = tickRoutines(repo, nowText ? new Date(nowText) : new Date());
    console.log(JSON.stringify(result));
  } else if (command === "merge") {
    const repo = requireRepo(args);
    const id = positional(args)[0];
    if (!id) throw new Error("pass a ticket id");
    console.log(JSON.stringify(requestMerge(repo, id)));
  } else if (command === "guard") {
    const raw = fs.readFileSync(0, "utf8");
    let input: unknown;
    try {
      input = JSON.parse(raw);
    } catch {
      console.error("guard-paths: blocked, could not parse the hook input (fails closed)");
      process.exit(2);
    }
    const project = option(args, "--repo") ?? process.cwd();
    let protectedPaths = [".claude/**", ".agents/**", ".factory/**", ".github/**", "src/auth/**"];
    const runnerFile = path.join(project, ".factory-runner", "runner.json");
    if (fs.existsSync(runnerFile)) protectedPaths = loadRunner(project).protectedPaths;
    const decision = evaluateGuard(input, project, protectedPaths, holdoutDir(project));
    if (decision.exitCode !== 0) {
      console.error(decision.reason);
      process.exit(decision.exitCode);
    }
  } else if (command === "standards") {
    const repo = requireRepo(args);
    const action = positional(args)[0];
    if (action === "add") {
      const saved = addLesson(repo, option(args, "--heading") ?? "", option(args, "--body") ?? "");
      console.log(saved.added ? `已写入 ${saved.heading}` : `已存在 ${saved.heading}`);
    } else if (action === "import") {
      const file = option(args, "--file");
      if (!file) throw new Error("pass --file <lessons.md>");
      const markdown = fs.readFileSync(path.resolve(file), "utf8");
      const imported = importLessonMarkdown(repo, markdown);
      console.log(JSON.stringify(imported));
    } else if (action) {
      throw new Error("try: factory standards [--repo] | add | import");
    } else {
      const view = standardsSnapshot(repo);
      console.log(JSON.stringify({
        detected: view.detected,
        lessons: view.lessons.map((item) => item.heading),
        designs: view.designs.map((item) => ({ slug: item.slug, target: item.target, acceptance: item.acceptance.length })),
        skills: view.skills.filter((item) => item.group === "language" || item.group === "ui" || item.group === "engineering").map((item) => ({
          name: item.name,
          group: item.group,
          origin: item.origin,
          globs: item.globs,
          gates: item.recommendedGates,
        })),
        engineeringReview: {
          title: view.engineeringReview.title,
          dimensions: view.engineeringReview.dimensions.length,
          items: view.engineeringReview.items.length,
        },
        routes: view.routes.length,
      }, null, 2));
    }
  } else if (command === "design-check") {
    const repo = requireRepo(args);
    const report = designCheck(repo, option(args, "--ticket"));
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exit(1);
  } else if (command === "wpf-catalog") {
    const repo = requireRepo(args);
    const catalog = extractUnionResCatalog(repo);
    const out = option(args, "--out") ?? path.join(repo, ".factory-runner", "unionres-catalog.json");
    const dest = path.resolve(out);
    ensureDir(path.dirname(dest));
    fs.writeFileSync(dest, JSON.stringify(catalog, null, 2) + "\n");
    console.log(`${dest}`);
    console.log(`keys ${catalog.entries.length}`);
  } else if (command === "guardrails-check" || command === "review-check") {
    const repo = requireRepo(args);
    const result = checkGuardrails(repo);
    console.log(result.line);
    console.log(JSON.stringify({
      ok: result.ok,
      note: result.note,
      filesScanned: result.filesScanned,
      blockers: result.blockers,
      warnings: result.warnings,
      findings: result.findings,
    }, null, 2));
    process.exit(result.exitCode);
  } else if (command === "wpf-check") {
    const repo = requireRepo(args);
    const catalogPath = option(args, "--catalog");
    const result = checkWpf(repo, catalogPath ? { catalogPath } : {});
    console.log(result.line);
    console.log(JSON.stringify({ ok: result.ok, note: result.note, catalogKeys: result.catalogKeys, filesScanned: result.filesScanned, osgiUsed: result.osgiUsed, findings: result.findings }, null, 2));
    process.exit(result.exitCode);
  } else if (command === "netfx-host") {
    const gate = positional(args)[0] ?? "";
    if (!isNetFxGate(gate)) throw new Error("try: factory netfx-host nuget-restore|msbuild|vstest --repo <app>");
    const repo = requireRepo(args);
    const hosted = runNetFxHost(repo, gate);
    console.log(hosted.message);
    if (hosted.exitCode !== 0) process.exit(hosted.exitCode);
  } else if (command === "demo") {
    console.log(runDemo(option(args, "--repo")));
  } else if (command === "ui") {
    await runUi(args);
  } else {
    throw new Error(`unknown command ${command}`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
