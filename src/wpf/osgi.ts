import fs from "node:fs";
import path from "node:path";

export interface OsgiFinding {
  rule: "osgi";
  severity: "error" | "warning";
  file: string;
  line: number;
  message: string;
}

export interface OsgiDetection {
  used: boolean;
  evidence: string[];
}

interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  line: number;
}

interface XmlParse {
  root: XmlNode | null;
  error: string | null;
  line: number;
}

const VERSION_RE = /^\d+(?:\.\d+){1,3}$/;

function localName(name: string): string {
  const index = name.lastIndexOf(":");
  return index >= 0 ? name.slice(index + 1) : name;
}

function readAttrs(source: string): Record<string, string> | null {
  const attrs: Record<string, string> = {};
  const re = /([:\w.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  const stripped = source.replace(re, (_match, name: string, _quoted: string, double: string | undefined, single: string | undefined) => {
    attrs[name] = double ?? single ?? "";
    return " ";
  });
  if (stripped.trim()) return null;
  return attrs;
}

/** A small well-formedness check. Enough for Bundle manifests, not a general XML library. */
export function parseXml(text: string): XmlParse {
  const roots: XmlNode[] = [];
  const stack: XmlNode[] = [];
  let i = 0;
  let line = 1;
  const bump = (start: number, end: number): void => {
    for (let k = start; k < end; k++) if (text[k] === "\n") line++;
  };
  while (i < text.length) {
    if (text[i] === "\n") {
      line++;
      i++;
      continue;
    }
    if (/\s/.test(text[i]!)) {
      i++;
      continue;
    }
    if (text.startsWith("<" + "!--", i)) {
      const end = text.indexOf("--" + ">", i + 4);
      if (end < 0) return { root: null, error: "注释没有结束", line };
      bump(i, end + 3);
      i = end + 3;
      continue;
    }
    if (text.startsWith("<" + "?", i)) {
      const end = text.indexOf("?" + ">", i + 2);
      if (end < 0) return { root: null, error: "XML 声明没有结束", line };
      bump(i, end + 2);
      i = end + 2;
      continue;
    }
    const lt = "<";
    const gt = ">";
    if (text[i] !== lt) {
      while (i < text.length && text[i] !== lt) {
        if (text[i] === "\n") line++;
        i++;
      }
      continue;
    }
    const startLine = line;
    if (text.startsWith(lt + "/", i)) {
      const close = text.indexOf(gt, i);
      if (close < 0) return { root: null, error: "结束标签没有收尾", line };
      const name = text.slice(i + 2, close).trim();
      bump(i, close + 1);
      i = close + 1;
      const open = stack.pop();
      if (!open) return { root: null, error: "多余的结束标签 " + name, line: startLine };
      if (localName(open.name) !== localName(name)) return { root: null, error: "结束标签 " + name + " 与 " + open.name + " 不匹配", line: startLine };
      continue;
    }
    let j = i + 1;
    let quote: string | null = null;
    while (j < text.length) {
      const cur = text[j]!;
      if (quote) {
        if (cur === quote) quote = null;
      } else if (cur === '"' || cur === "'") quote = cur;
      else if (cur === gt) break;
      j++;
    }
    if (j >= text.length || quote) return { root: null, error: "开始标签没有收尾", line: startLine };
    const raw = text.slice(i + 1, j);
    bump(i, j + 1);
    i = j + 1;
    const selfClosing = /\/\s*$/.test(raw);
    const body = selfClosing ? raw.replace(/\/\s*$/, "") : raw;
    const name = body.match(/^([:\w.-]+)/)?.[1];
    if (!name) return { root: null, error: "标签名不合法", line: startLine };
    const attrs = readAttrs(body.slice(name.length));
    if (!attrs) return { root: null, error: "标签 " + name + " 的属性不合法", line: startLine };
    const node: XmlNode = { name, attrs, children: [], line: startLine };
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(node);
    else roots.push(node);
    if (!selfClosing) stack.push(node);
  }
  if (stack.length) return { root: null, error: "tag open", line: 1 };
  if (roots.length !== 1) return { root: null, error: "need one root", line: 1 };
  const only = roots[0];
  if (!only) return { root: null, error: "need one root", line: 1 };
  return { root: only, error: null, line: 1 };
}

function isManifest(rel: string): boolean {
  return /(^|\/)Manifest\.xml$/i.test(rel);
}

const OSGI_REFERENCE = new RegExp(String.raw`<Reference\b[^>]*\bInclude\s*=\s*"UIShell\.OSGi(?:\s*,[^"]*)?"`, "i");
const OSGI_HINT = new RegExp(String.raw`<HintPath>\s*[^<]*UIShell\.OSGi\.dll\s*</HintPath>`, "i");

function referencesOsgi(csproj: string): boolean {
  return OSGI_REFERENCE.test(csproj);
}

function cleanOsgiReference(csproj: string): boolean {
  return referencesOsgi(csproj) && OSGI_HINT.test(csproj);
}

function looksLikeBundle(text: string): boolean {
  return /<Bundle\b/.test(text) || /UIShell\.OSGi/.test(text) || /bundle-manifest/i.test(text);
}

function classExists(fullName: string, sources: readonly { rel: string; text: string }[]): boolean {
  const short = fullName.split(".").pop() ?? fullName;
  const ns = fullName.includes(".") ? fullName.slice(0, fullName.lastIndexOf(".")) : "";
  for (const source of sources) {
    if (source.rel.endsWith(".xaml") && source.text.includes(`x:Class="${fullName}"`)) return true;
    if (!source.rel.endsWith(".cs")) continue;
    if (!new RegExp(`\\bclass\\s+${short}\\b`).test(source.text)) continue;
    if (!ns || new RegExp(`namespace\\s+${ns.replace(/\./g, "\\.")}\\b`).test(source.text)) return true;
  }
  return false;
}

function projectDir(rel: string): string {
  return rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
}

function csprojInDir(dir: string, csprojs: readonly string[]): string | null {
  return csprojs.find((file) => projectDir(file) === dir) ?? null;
}

function nearestCsproj(rel: string, csprojs: readonly string[]): string | null {
  let dir = projectDir(rel);
  for (;;) {
    const found = csprojInDir(dir, csprojs);
    if (found) return found;
    if (!dir) return null;
    const slash = dir.lastIndexOf("/");
    dir = slash >= 0 ? dir.slice(0, slash) : "";
  }
}

function push(findings: OsgiFinding[], file: string, line: number, message: string, severity: OsgiFinding["severity"] = "error"): void {
  findings.push({ rule: "osgi", severity, file, line, message });
}

function elements(node: XmlNode, name: string): XmlNode[] {
  const found: XmlNode[] = [];
  const visit = (current: XmlNode): void => {
    if (localName(current.name) === name) found.push(current);
    for (const child of current.children) visit(child);
  };
  visit(node);
  return found;
}

function checkActivatorSource(rel: string, text: string, className: string, findings: OsgiFinding[]): void {
  const short = className.split(".").pop() ?? className;
  if (!new RegExp(`\\bclass\\s+${short}\\b`).test(text)) return;
  if (!/\bIBundleActivator\b/.test(text)) push(findings, rel, 1, `${short} 应实现 IBundleActivator`);
  if (!/\bStart\s*\(\s*IBundleContext\b/.test(text)) push(findings, rel, 1, `${short} 缺少 Start(IBundleContext)`);
  if (!/\bStop\s*\(\s*IBundleContext\b/.test(text)) push(findings, rel, 1, `${short} 缺少 Stop(IBundleContext)`);
  const start = text.match(/\bStart\s*\(\s*IBundleContext\b[^)]*\)\s*\{([\s\S]*?)\n\s*\}/);
  const body = start?.[1] ?? "";
  if (/\bnew\s+\w*View\b/.test(body) || /InitializeComponent\s*\(/.test(body)) {
    push(findings, rel, 1, "插件 Start/Stop 只做服务注册，不要在生命周期里创建视图", "warning");
  }
}

function checkBundle(rel: string, parsed: XmlParse, sources: readonly { rel: string; text: string }[], findings: OsgiFinding[]): void {
  if (!parsed.root || parsed.error) {
    push(findings, rel, parsed.line, `Manifest.xml 不是合法 XML：${parsed.error ?? "无法解析"}`);
    return;
  }
  const root = parsed.root;
  if (localName(root.name) !== "Bundle") {
    push(findings, rel, root.line, "Manifest.xml 的根元素必须是 Bundle");
    return;
  }
  const symbolic = root.attrs.SymbolicName?.trim() ?? "";
  const version = root.attrs.Version?.trim() ?? "";
  if (!symbolic) push(findings, rel, root.line, "Bundle 缺少 SymbolicName");
  if (!version || !VERSION_RE.test(version)) push(findings, rel, root.line, "Bundle 缺少合法的 Version（例如 1.0.0.0）");
  const activatorNode = root.children.find((child) => localName(child.name) === "Activator");
  const activatorName = activatorNode?.attrs.Type?.trim() || root.attrs.Activator?.trim() || "";
  if (activatorName && !classExists(activatorName, sources)) {
    push(findings, rel, activatorNode?.line ?? root.line, `Activator ${activatorName} 在仓库里不存在`);
  }
  for (const runtime of elements(root, "Assembly")) {
    const assemblyPath = runtime.attrs.Path?.trim() ?? "";
    if (!assemblyPath.toLowerCase().endsWith(".dll")) {
      push(findings, rel, runtime.line, "Runtime/Assembly 的 Path 必须指向一个 .dll");
    }
  }
  const points = new Set(elements(root, "ExtensionPoint").map((node) => (node.attrs.Path || node.attrs.Point || "").trim()).filter(Boolean));
  for (const point of elements(root, "ExtensionPoint")) {
    const id = (point.attrs.Path || point.attrs.Point || "").trim();
    if (!id) push(findings, rel, point.line, "ExtensionPoint 缺少 Path");
  }
  for (const extension of elements(root, "Extension")) {
    const point = extension.attrs.Point?.trim() ?? "";
    if (!point) {
      push(findings, rel, extension.line, "Extension 缺少 Point");
      continue;
    }
    if (points.size && !points.has(point) && !point.includes(".")) {
      push(findings, rel, extension.line, `Extension 的 Point「${point}」没有对应的 ExtensionPoint`);
    }
    for (const child of extension.children) {
      const named = child.attrs.ClassName || child.attrs.Class || child.attrs.Type || "";
      if (!named.trim()) continue;
      if (!classExists(named.trim(), sources)) {
        push(findings, rel, child.line, `扩展类 ${named.trim()} 在仓库里不存在，无法和 Manifest.xml 对齐`);
      }
    }
  }
  if (activatorName) {
    const short = activatorName.split(".").pop() ?? activatorName;
    const source = sources.find((item) => item.rel.endsWith(".cs") && new RegExp(`\\bclass\\s+${short}\\b`).test(item.text));
    if (source) checkActivatorSource(source.rel, source.text, activatorName, findings);
  }
}

export function inspectOsgi(repo: string, files: readonly string[]): { detection: OsgiDetection; findings: OsgiFinding[] } {
  const sources = files.map((rel) => ({ rel, text: fs.readFileSync(path.join(repo, rel), "utf8") }));
  const evidence: string[] = [];
  for (const source of sources) {
    if (source.rel.endsWith(".csproj") && referencesOsgi(source.text)) evidence.push(source.rel);
    else if (source.rel.endsWith(".cs") && /\busing\s+UIShell\.OSGi\b/.test(source.text)) evidence.push(source.rel);
    else if (isManifest(source.rel) && looksLikeBundle(source.text)) evidence.push(source.rel);
  }
  const detection: OsgiDetection = { used: evidence.length > 0, evidence };
  if (!detection.used) return { detection, findings: [] };

  const findings: OsgiFinding[] = [];
  const csprojs = sources.filter((item) => item.rel.endsWith(".csproj")).map((item) => item.rel);
  for (const source of sources) {
    if (!isManifest(source.rel) || !looksLikeBundle(source.text)) continue;
    checkBundle(source.rel, parseXml(source.text), sources, findings);
    const project = csprojInDir(projectDir(source.rel), csprojs);
    if (!project) {
      push(findings, source.rel, 1, "插件目录没有引用 UIShell.OSGi 的 csproj");
      continue;
    }
    const projectText = sources.find((item) => item.rel === project)?.text ?? "";
    if (!referencesOsgi(projectText)) push(findings, project, 1, "csproj 使用了插件清单，但没有 <Reference Include=\"UIShell.OSGi\">");
    else if (!cleanOsgiReference(projectText)) push(findings, project, 1, "UIShell.OSGi 引用应通过 HintPath 指向 UIShell.OSGi.dll", "warning");
  }
  for (const source of sources) {
    if (!source.rel.endsWith(".cs") || !/\busing\s+UIShell\.OSGi\b/.test(source.text)) continue;
    const project = nearestCsproj(source.rel, csprojs);
    const projectText = project ? sources.find((item) => item.rel === project)?.text ?? "" : "";
    if (!project || !referencesOsgi(projectText)) {
      push(findings, source.rel, 1, "使用了 UIShell.OSGi，但所在工程没有引用 UIShell.OSGi.dll");
    }
    if (/\bIBundleActivator\b/.test(source.text)) checkActivatorSource(source.rel, source.text, source.text.match(/\bclass\s+(\w+)/)?.[1] ?? "Activator", findings);
  }
  const unique: OsgiFinding[] = [];
  const seen = new Set<string>();
  for (const finding of findings) {
    const key = `${finding.file}\0${finding.line}\0${finding.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(finding);
  }
  return { detection, findings: unique };
}
