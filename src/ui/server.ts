import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { loadRunner, runnerPath } from "../config.ts";
import { initRepo } from "../init.ts";
import { importIssues } from "../issues.ts";
import { packageRoot } from "../root.ts";
import { addLesson, importLessonMarkdown } from "../standards.ts";
import { extractUnionResCatalog } from "../wpf/catalog.ts";
import { checkGuardrails, checkGuardrailsSnippet } from "../guardrails/check.ts";
import { checkWpf, checkWpfSnippet } from "../wpf/check.ts";
import { tickRoutines } from "../scheduler.ts";
import { resumeEnvironmentServers, stopHealthServers } from "../release.ts";
import { performAction, probeGuard } from "./actions.ts";
import { platformAction } from "./platform-routes.ts";
import { buildSnapshot, readSkill } from "./snapshot.ts";
import { canResetDemo, ensureBunOnPath, resetDemoWorkspace, runScriptedDemo } from "./workspace.ts";

export interface UiServerOptions {
  repo: string;
  host?: string;
  port?: number;
  managedDemo?: boolean;
}

export interface UiServer {
  host: string;
  port: number;
  repo: string;
  close(): Promise<void>;
}

const STATIC: Record<string, string> = {
  "/": "index.html",
  "/index.html": "index.html",
  "/styles.css": "styles.css",
  "/app.js": "app.js",
};

const STATIC_TYPE: Record<string, string> = {
  "index.html": "text/html; charset=utf-8",
  "styles.css": "text/css; charset=utf-8",
  "app.js": "text/javascript; charset=utf-8",
};

function send(res: http.ServerResponse, status: number, body: unknown, contentType = "application/json; charset=utf-8"): void {
  const payload = Buffer.isBuffer(body)
    ? body
    : Buffer.from(contentType.startsWith("application/json") ? JSON.stringify(body) : String(body));
  res.writeHead(status, {
    "content-type": contentType,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(payload);
}

function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 1_000_000) {
        reject(new Error("请求体过大"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (!text) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(text) as unknown;
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
          reject(new Error("请求体必须是 JSON 对象"));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(new Error("请求体不是合法 JSON"));
      }
    });
    req.on("error", reject);
  });
}

function stringField(body: Record<string, unknown>, key: string): string | undefined {
  const value = body[key];
  return typeof value === "string" ? value : undefined;
}

function snapshotBody(repo: string, managedDemo: boolean, extra: object, status = 200): { status: number; body: unknown } {
  return { status, body: { ...extra, snapshot: buildSnapshot(repo, { managedDemo }) } };
}

function initMessage(repo: string): string {
  const existed = fs.existsSync(runnerPath(repo));
  const charterExisted = fs.existsSync(path.join(repo, ".factory", "charter.md"));
  initRepo(repo);
  const config = loadRunner(repo);
  const gates = config.gates.map((gate) => gate.name).join("、") || "(无)";
  if (existed) return `运行器已在，未覆盖 runner.json。门禁：${gates}。`;
  return `已初始化。门禁：${gates}。${charterExisted ? "章程原文件保留。" : "已从模板写入章程。"}`;
}

async function route(repo: string, managedDemo: boolean, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const pathname = decodeURIComponent(url.pathname);
  const method = req.method ?? "GET";

  const file = STATIC[pathname];
  if (method === "GET" && file) {
    const abs = path.join(packageRoot(), "ui", file);
    send(res, 200, fs.readFileSync(abs), STATIC_TYPE[file]);
    return;
  }

  if (method === "GET" && pathname === "/api/health") {
    send(res, 200, { ok: true, repo, managedDemo });
    return;
  }
  if (method === "GET" && pathname === "/api/snapshot") {
    send(res, 200, buildSnapshot(repo, { managedDemo }));
    return;
  }

  if (method === "GET" && pathname === "/api/design-file") {
    const rel = url.searchParams.get("path") ?? "";
    const norm = rel.replace(/\\/g, "/");
    if (!norm.startsWith("docs/designs/") || norm.includes("..") || !/\.(png|jpe?g|webp|gif)$/i.test(norm)) {
      send(res, 400, { ok: false, error: "只能读取设计包里的图片。" });
      return;
    }
    const root = fs.realpathSync(path.join(repo, "docs", "designs"));
    const abs = path.resolve(repo, norm);
    if (!fs.existsSync(abs)) {
      send(res, 404, { ok: false, error: "没有这张图。" });
      return;
    }
    const real = fs.realpathSync(abs);
    if (real !== root && !real.startsWith(root + path.sep)) {
      send(res, 400, { ok: false, error: "只能读取设计包里的图片。" });
      return;
    }
    const type = norm.endsWith(".png")
      ? "image/png"
      : norm.endsWith(".webp")
        ? "image/webp"
        : norm.endsWith(".gif")
          ? "image/gif"
          : "image/jpeg";
    send(res, 200, fs.readFileSync(real), type);
    return;
  }

  const skill = pathname.match(/^\/api\/skills\/([^/]+)$/);
  if (method === "GET" && skill) {
    const source = url.searchParams.get("source") === "repo" ? "repo" : "factory";
    const found = readSkill(repo, skill[1] ?? "", source);
    if (!found) {
      send(res, 404, { ok: false, error: "没有这份技能，或名称不合法。" });
      return;
    }
    send(res, 200, { ok: true, ...found });
    return;
  }

  if (method !== "POST") {
    send(res, 404, { ok: false, error: "没有这个地址。" });
    return;
  }

  const body = await readBody(req);
  const platform = await platformAction(repo, pathname, body);
  if (platform) {
    const packed = snapshotBody(repo, managedDemo, platform.extra, platform.status);
    send(res, packed.status, packed.body);
    return;
  }

  if (pathname === "/api/workspace/init") {
    const message = initMessage(repo);
    const packed = snapshotBody(repo, managedDemo, { ok: true, message });
    send(res, packed.status, packed.body);
    return;
  }
  if (pathname === "/api/workspace/import") {
    const ids = importIssues(repo);
    const message = ids.length ? `已导入：${ids.join("、")}。已存在的工单不会覆盖。` : "没有找到 .factory/issues/*.md。";
    const packed = snapshotBody(repo, managedDemo, { ok: true, message, ids });
    send(res, packed.status, packed.body);
    return;
  }
  if (pathname === "/api/workspace/demo") {
    const demo = runScriptedDemo(repo);
    const lines = demo.steps.map((step) => step.error ? `${step.id}：${step.error}` : `${step.id}：${step.state ?? "未知"}`);
    const merge = demo.merge ? `合并检查返回 merged: false。` : "没有对 03 做合并检查。";
    const message = ["演示已跑完。已经不在收件箱的工单不会被重置。", ...lines, merge].join("\n");
    const packed = snapshotBody(repo, managedDemo, { ok: true, message, demo });
    send(res, packed.status, packed.body);
    return;
  }
  if (pathname === "/api/workspace/reset") {
    if (!canResetDemo(repo, managedDemo)) {
      send(res, 400, { ok: false, error: "当前工作区不是界面托管的演示副本，不会删除。" });
      return;
    }
    const prepared = resetDemoWorkspace();
    const message = `已重新准备演示工作区，导入 ${prepared.imported.join("、") || "（无）"}。${prepared.install.detail}`;
    const packed = snapshotBody(repo, managedDemo, { ok: true, message, prepared: { fresh: prepared.fresh, imported: prepared.imported, install: prepared.install } });
    send(res, packed.status, packed.body);
    return;
  }
  if (pathname === "/api/standards/lessons") {
    const heading = stringField(body, "heading") ?? "";
    const lesson = stringField(body, "body") ?? "";
    const saved = addLesson(repo, heading, lesson);
    const message = saved.added ? `已写入教训「${saved.heading}」。` : `教训「${saved.heading}」已经存在，没有重复写入。`;
    const packed = snapshotBody(repo, managedDemo, { ok: true, message, lesson: saved });
    send(res, packed.status, packed.body);
    return;
  }
  if (pathname === "/api/standards/import") {
    const markdown = stringField(body, "markdown") ?? "";
    const imported = importLessonMarkdown(repo, markdown);
    const message = imported.added.length
      ? `已导入 ${imported.added.length} 条教训。`
      : "这些标题已经在教训里，没有新增。";
    const packed = snapshotBody(repo, managedDemo, { ok: true, message, imported });
    send(res, packed.status, packed.body);
    return;
  }
  if (pathname === "/api/wpf/catalog") {
    const repoPath = stringField(body, "repoPath")?.trim();
    const target = repoPath ? path.resolve(repoPath) : repo;
    if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) throw new Error("仓库路径不存在。");
    const catalog = extractUnionResCatalog(target);
    const packed = snapshotBody(repo, managedDemo, {
      ok: true,
      message: `已提取 ${catalog.entries.length} 个 UnionRes 键。`,
      catalog,
    });
    send(res, packed.status, packed.body);
    return;
  }
  if (pathname === "/api/guardrails/check") {
    const snippet = stringField(body, "snippet") ?? "";
    const filename = stringField(body, "filename") ?? "";
    const repoPath = stringField(body, "repoPath")?.trim();
    let guardrails;
    if (snippet.trim()) {
      guardrails = checkGuardrailsSnippet({ filename, source: snippet });
    } else {
      const target = repoPath ? path.resolve(repoPath) : repo;
      if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) throw new Error("仓库路径不存在。");
      guardrails = checkGuardrails(target);
    }
    const message = guardrails.ok
      ? `工程红线通过。${guardrails.note}`
      : `工程红线未通过。${guardrails.note}`;
    const packed = snapshotBody(repo, managedDemo, { ok: guardrails.ok, message, guardrails });
    send(res, packed.status, packed.body);
    return;
  }
  if (pathname === "/api/wpf/check") {
    const xaml = stringField(body, "xaml") ?? "";
    const codeBehind = stringField(body, "codeBehind") ?? "";
    const viewModel = stringField(body, "viewModel") ?? "";
    const repoPath = stringField(body, "repoPath")?.trim();
    const snippet = Boolean(xaml.trim() || codeBehind.trim() || viewModel.trim());
    let wpf;
    if (snippet) {
      const target = repoPath ? path.resolve(repoPath) : "";
      const catalog = target && fs.existsSync(target) && fs.statSync(target).isDirectory()
        ? extractUnionResCatalog(target)
        : undefined;
      wpf = checkWpfSnippet({ xaml, codeBehind, viewModel, catalog });
    } else {
      const target = repoPath ? path.resolve(repoPath) : repo;
      if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) throw new Error("仓库路径不存在。");
      wpf = checkWpf(target);
    }
    const message = wpf.ok ? `静态检查通过。${wpf.note}` : `静态检查未通过。${wpf.note}`;
    const packed = snapshotBody(repo, managedDemo, { ok: wpf.ok, message, wpf });
    send(res, packed.status, packed.body);
    return;
  }
  if (pathname === "/api/guard") {
    const probe = probeGuard(repo, {
      tool: stringField(body, "tool"),
      command: stringField(body, "command"),
      path: stringField(body, "path"),
    });
    send(res, 200, probe);
    return;
  }
  if (pathname === "/api/routines/tick") {
    const nowText = stringField(body, "now");
    const now = nowText ? new Date(nowText) : new Date();
    if (Number.isNaN(now.getTime())) {
      send(res, 400, { ok: false, error: "模拟时间不是合法的 ISO 时间。" });
      return;
    }
    const result = tickRoutines(repo, now);
    const message = result.ran.length
      ? `本次触发：${result.ran.join("、")}。领取了 ${result.started.join("、") || "（无）"}。`
      : "没有例程到期，队列没有动。";
    const packed = snapshotBody(repo, managedDemo, { ok: true, message, result, now: now.toISOString() });
    send(res, packed.status, packed.body);
    return;
  }

  const action = pathname.match(/^\/api\/tickets\/([^/]+)\/actions$/);
  if (action) {
    const command = stringField(body, "command");
    if (!command) {
      send(res, 400, { ok: false, error: "缺少 command。" });
      return;
    }
    const outcome = performAction(repo, action[1] ?? "", command);
    const packed = snapshotBody(repo, managedDemo, outcome, outcome.ok ? 200 : 400);
    send(res, packed.status, packed.body);
    return;
  }

  send(res, 404, { ok: false, error: "没有这个地址。" });
}

export function startUiServer(options: UiServerOptions): Promise<UiServer> {
  ensureBunOnPath();
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 4173;
  const repo = path.resolve(options.repo);
  const managedDemo = Boolean(options.managedDemo);
  if (!Number.isInteger(port) || port < 0 || port > 65535) return Promise.reject(new Error(`bad port ${port}`));

  const server = http.createServer((req, res) => {
    route(repo, managedDemo, req, res).catch((error: unknown) => {
      if (res.headersSent) return;
      const message = error instanceof Error ? error.message : String(error);
      send(res, 400, { ok: false, error: message });
    });
  });
  server.requestTimeout = 0;

  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => reject(error);
    server.once("error", onError);
    server.listen(port, host, () => {
      server.off("error", onError);
      const address = server.address();
      const actual = typeof address === "object" && address ? address.port : port;
      const ui: UiServer = {
        host,
        port: actual,
        repo,
        close: async () => {
          await stopHealthServers(repo);
          await new Promise<void>((done, fail) => {
            server.close((error) => error ? fail(error) : done());
          });
        },
      };
      resumeEnvironmentServers(repo).then(() => resolve(ui), () => resolve(ui));
    });
  });
}
