import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { extractUnionResCatalog, isResourceDictionaryPath, resolveCatalog, type UnionResCatalog } from "./catalog.ts";
import { inspectOsgi } from "./osgi.ts";

export type WpfRule = "hardcoded-color" | "missing-resource" | "code-behind" | "mvvm" | "osgi";

export interface WpfFinding {
  rule: WpfRule;
  severity: "error" | "warning";
  file: string;
  line: number;
  message: string;
}

export interface WpfCheckResult {
  ok: boolean;
  exitCode: number;
  line: string;
  filesScanned: number;
  catalogKeys: number;
  findings: WpfFinding[];
  note: string;
  osgiUsed: boolean;
}

export interface WpfCheckOptions {
  catalog?: UnionResCatalog;
  catalogPath?: string;
  include?: readonly string[];
}

const SKIP = new Set(["bin", "obj", "node_modules", ".git", ".factory-runner", "dist", "out"]);
const HEX_RE = /#(?:[0-9A-Fa-f]{8}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{3})\b/g;
const RESOURCE_RE = /\{(?:StaticResource|DynamicResource)\s+(?:ResourceKey\s*=\s*)?([A-Za-z_][A-Za-z0-9_.-]*)\s*\}/g;

function walk(dir: string, rel: string, files: string[]): void {
  if (!fs.existsSync(dir) || files.length > 4000) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || SKIP.has(entry.name)) continue;
    const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(abs, nextRel, files);
    else if (entry.isFile() && (/\.(xaml|cs|csproj)$/.test(entry.name) || /^manifest\.xml$/i.test(entry.name))) {
      files.push(nextRel.replace(/\\/g, "/"));
    }
  }
}

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === "\n") line++;
  return line;
}

function stripXmlComments(text: string): string {
  return text.replace(/<!--[\s\S]*?-->/g, (block) => block.replace(/[^\n]/g, " "));
}

function stripCsComments(text: string): string {
  let out = "";
  let i = 0;
  let mode: "code" | "line" | "block" | "string" | "char" = "code";
  while (i < text.length) {
    const c = text[i]!;
    const n = text[i + 1];
    if (mode === "code") {
      if (c === "/" && n === "/") {
        mode = "line";
        out += "  ";
        i += 2;
        continue;
      }
      if (c === "/" && n === "*") {
        mode = "block";
        out += "  ";
        i += 2;
        continue;
      }
      if (c === '"') {
        mode = "string";
        out += '"';
        i++;
        continue;
      }
      if (c === "'") {
        mode = "char";
        out += "'";
        i++;
        continue;
      }
      out += c;
      i++;
      continue;
    }
    if (mode === "line") {
      if (c === "\n") {
        mode = "code";
        out += "\n";
      } else out += " ";
      i++;
      continue;
    }
    if (mode === "block") {
      if (c === "*" && n === "/") {
        mode = "code";
        out += "  ";
        i += 2;
        continue;
      }
      out += c === "\n" ? "\n" : " ";
      i++;
      continue;
    }
    out += c === "\n" ? "\n" : " ";
    if (c === "\\") {
      if (text[i + 1] === "\n") out += "\n";
      i += 2;
      continue;
    }
    if ((mode === "string" && c === '"') || (mode === "char" && c === "'")) mode = "code";
    i++;
  }
  return out;
}

function braceBody(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return text.slice(open + 1, i);
    }
  }
  return text.slice(open + 1);
}

function isViewXaml(text: string): boolean {
  return /<(?:[\w.]+:)?(?:UserControl|Window|Page)\b/.test(text);
}

function viewClassFromXaml(text: string): string | null {
  const match = text.match(/\bx:Class\s*=\s*"([^"]+)"/);
  if (!match) return null;
  const parts = match[1]!.split(".");
  return parts[parts.length - 1] ?? null;
}

function checkXaml(rel: string, text: string, keys: Set<string>, findings: WpfFinding[]): void {
  const visible = stripXmlComments(text);
  const dictionary = isResourceDictionaryPath(rel, text);
  if (!dictionary) {
    for (const match of visible.matchAll(HEX_RE)) {
      findings.push({
        rule: "hardcoded-color",
        severity: "error",
        file: rel,
        line: lineOf(visible, match.index ?? 0),
        message: `硬编码颜色 ${match[0]}，应改用 {StaticResource} 或 {DynamicResource}`,
      });
    }
  }
  if (keys.size) {
    for (const match of visible.matchAll(RESOURCE_RE)) {
      const key = match[1]!;
      if (keys.has(key)) continue;
      findings.push({
        rule: "missing-resource",
        severity: "error",
        file: rel,
        line: lineOf(visible, match.index ?? 0),
        message: `资源键 ${key} 不在 UnionRes 目录里`,
      });
    }
  }
  if (!dictionary && isViewXaml(text) && !/ViewModelLocator\.AutoWireViewModel\s*=\s*"True"/i.test(text)) {
    findings.push({
      rule: "mvvm",
      severity: "error",
      file: rel,
      line: 1,
      message: "视图没有设置 prism:ViewModelLocator.AutoWireViewModel=\"True\"",
    });
  }
}

function checkCodeBehind(rel: string, text: string, findings: WpfFinding[]): void {
  if (/(^|\/)App\.xaml\.cs$/.test(rel)) return;
  const stripped = stripCsComments(text);
  const className = stripped.match(/\bclass\s+(\w+)/)?.[1] ?? "";
  if (className) {
    const ctorRe = new RegExp(`\\b${className}\\s*\\([^)]*\\)\\s*\\{`, "g");
    for (const match of stripped.matchAll(ctorRe)) {
      const open = (match.index ?? 0) + match[0].length - 1;
      const compact = braceBody(stripped, open).replace(/\s+/g, " ").trim();
      if (compact === "InitializeComponent();") continue;
      findings.push({
        rule: "code-behind",
        severity: "error",
        file: rel,
        line: lineOf(stripped, match.index ?? 0),
        message: "代码隐藏构造函数里有 InitializeComponent() 以外的逻辑",
      });
    }
  }
  const methodRe = /\b(?:public|private|protected|internal)\s+(?:(?:static|async|override|virtual|sealed|partial|new)\s+)*[\w.<>,\[\]?]+\s+(\w+)\s*\([^;]*\)\s*\{/g;
  for (const match of stripped.matchAll(methodRe)) {
    const name = match[1]!;
    if (className && name === className) continue;
    if (name === "InitializeComponent") continue;
    findings.push({
      rule: "code-behind",
      severity: "error",
      file: rel,
      line: lineOf(stripped, match.index ?? 0),
      message: `代码隐藏包含非样板方法 ${name}`,
    });
  }
}

function checkViewModel(rel: string, text: string, findings: WpfFinding[]): void {
  const bindable = /\bBindableBase\b/.test(text) || /\bINotifyPropertyChanged\b/.test(text);
  if (!bindable) {
    findings.push({
      rule: "mvvm",
      severity: "error",
      file: rel,
      line: 1,
      message: "ViewModel 应继承 BindableBase，或实现 INotifyPropertyChanged",
    });
  } else if (/\bBindableBase\b/.test(text) && !/\bSetProperty\b/.test(text)) {
    findings.push({
      rule: "mvvm",
      severity: "warning",
      file: rel,
      line: 1,
      message: "BindableBase 的属性应通过 SetProperty 赋值",
    });
  }
  if (!/\bDelegateCommand\b/.test(text) && !/\bICommand\b/.test(text)) {
    findings.push({
      rule: "mvvm",
      severity: "error",
      file: rel,
      line: 1,
      message: "ViewModel 应使用 DelegateCommand 或 ICommand",
    });
  }
}

function moduleText(repo: string, files: readonly string[]): string {
  return files
    .filter((rel) => /Module\.cs$/.test(rel) || /(^|\/)App\.xaml\.cs$/.test(rel))
    .map((rel) => fs.readFileSync(path.join(repo, rel), "utf8"))
    .join("\n");
}

function gateLine(errors: number, scanned: number): { line: string; exitCode: number; ok: boolean } {
  if (!scanned) {
    return { ok: true, exitCode: 0, line: "FACTORY_GATES: status=GREEN passed=0 failed=0 skipped=1 failed_gates=-" };
  }
  if (errors > 0) {
    return { ok: false, exitCode: 1, line: "FACTORY_GATES: status=RED passed=0 failed=1 skipped=0 failed_gates=wpf-static" };
  }
  return { ok: true, exitCode: 0, line: "FACTORY_GATES: status=GREEN passed=1 failed=0 skipped=0 failed_gates=-" };
}

export function checkWpf(repo: string, options: WpfCheckOptions = {}): WpfCheckResult {
  const root = path.resolve(repo);
  const catalog = options.catalog ?? resolveCatalog(root, options.catalogPath);
  const keys = new Set(catalog.entries.map((entry) => entry.key));
  const allFiles: string[] = [];
  walk(root, "", allFiles);
  let files = allFiles;
  if (options.include?.length) {
    const allow = new Set(options.include.map((file) => file.replace(/\\/g, "/").replace(/^\.\//, "")));
    files = allFiles.filter((file) => allow.has(file));
  }
  const findings: WpfFinding[] = [];
  const modules = moduleText(root, allFiles);
  const viewNames: { name: string; file: string }[] = [];
  for (const rel of files) {
    const text = fs.readFileSync(path.join(root, rel), "utf8");
    if (rel.endsWith(".xaml")) {
      checkXaml(rel, text, keys, findings);
      if (isViewXaml(text) && !isResourceDictionaryPath(rel, text)) {
        const name = viewClassFromXaml(text);
        if (name) viewNames.push({ name, file: rel });
      }
    } else if (rel.endsWith(".xaml.cs")) checkCodeBehind(rel, text, findings);
    else if (/ViewModel\.cs$/.test(rel)) checkViewModel(rel, text, findings);
  }
  for (const view of viewNames) {
    const registered = new RegExp(`\\b${view.name}\\b`).test(modules);
    if (!registered) {
      findings.push({
        rule: "mvvm",
        severity: "warning",
        file: view.file,
        line: 1,
        message: `${view.name} 没有出现在 IModule.RegisterTypes / RegisterForNavigation 中`,
      });
    }
  }
  const osgi = inspectOsgi(root, allFiles);
  const allow = options.include?.length
    ? new Set(options.include.map((file) => file.replace(/\\/g, "/").replace(/^\.\//, "")))
    : null;
  for (const finding of osgi.findings) {
    if (allow && !allow.has(finding.file)) continue;
    findings.push(finding);
  }
  const errors = findings.filter((item) => item.severity === "error").length;
  const gate = gateLine(errors, files.length);
  const osgiNote = osgi.detection.used ? "已识别 UIShell.OSGi。" : "未使用 UIShell.OSGi。";
  const note = files.length
    ? `扫描 ${files.length} 个文件，目录 ${keys.size} 个键，${errors} 个错误。${osgiNote}`
    : "没有扫描到 XAML 或 C# 文件。";
  return {
    ok: gate.ok,
    exitCode: gate.exitCode,
    line: gate.line,
    filesScanned: files.length,
    catalogKeys: keys.size,
    findings,
    note,
    osgiUsed: osgi.detection.used,
  };
}

export function checkWpfSnippet(input: { xaml?: string; codeBehind?: string; viewModel?: string; catalog?: UnionResCatalog }): WpfCheckResult {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "factory-wpf-"));
  try {
    if (input.xaml?.trim()) fs.writeFileSync(path.join(dir, "Snippet.xaml"), input.xaml);
    if (input.codeBehind?.trim()) fs.writeFileSync(path.join(dir, "Snippet.xaml.cs"), input.codeBehind);
    if (input.viewModel?.trim()) fs.writeFileSync(path.join(dir, "SnippetViewModel.cs"), input.viewModel);
    const catalog = input.catalog ?? extractUnionResCatalog(dir);
    return checkWpf(dir, { catalog });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
