import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type GuardrailsRule =
  | "empty-catch"
  | "hardcoded-secret"
  | "sql-injection"
  | "debugger-statement"
  | "unsafe-eval"
  | "missing-timeout";

export interface GuardrailsFinding {
  rule: GuardrailsRule;
  severity: "error" | "warning";
  file: string;
  line: number;
  message: string;
  checklistId: string;
}

export interface GuardrailsResult {
  ok: boolean;
  exitCode: number;
  line: string;
  filesScanned: number;
  findings: GuardrailsFinding[];
  note: string;
  blockers: number;
  warnings: number;
}

export interface GuardrailsOptions {
  include?: readonly string[];
}

type Lang = "js" | "cs" | "java" | "cpp" | "py";

interface Part {
  kind: "text" | "interp";
  text: string;
}

interface Literal {
  line: number;
  start: number;
  end: number;
  parts: Part[];
  interpolated: boolean;
}

const SKIP = new Set([
  "bin",
  "obj",
  "node_modules",
  ".git",
  ".factory-runner",
  ".factory-ui",
  "dist",
  "out",
  "build",
  "target",
  "coverage",
  "vendor",
  "__pycache__",
  ".venv",
  "venv",
]);

const CHECKLIST: Record<GuardrailsRule, string> = {
  "empty-catch": "ai-errors",
  "hardcoded-secret": "sec-secrets",
  "sql-injection": "sec-parameterized",
  "debugger-statement": "ai-errors",
  "unsafe-eval": "ai-errors",
  "missing-timeout": "rel-timeout",
};

const SECRET_KEY = /(?:api[_-]?key|apisecret|secret|password|passwd|access[_-]?key|private[_-]?key|client[_-]?secret|auth[_-]?token)\s*["']?\s*[:=]\s*$/i;
const SECRET_PREFIX = /\b(?:sk-(?:live-|proj-|test-)?[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/;
const PRIVATE_KEY = /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/;
const PLACEHOLDER = /example|changeme|placeholder|dummy|sample|redacted|your[-_ ]|todo|x{3,}|fake|demo|insert[-_ ]|replace[-_ ]me|not[-_ ]?a[-_ ]?real|<|>|\$\{|%[sd]|process\.env|environ/i;
const SQL_START = /^(?:SELECT|INSERT|UPDATE|DELETE|WITH)\b/i;
const SQL_WORD = /\b(?:SELECT|INSERT|UPDATE|DELETE|WITH|WHERE|LIKE|FROM)\b/i;
const SQL_STATEMENT = /\b(?:SELECT|INSERT|UPDATE|DELETE)\b/i;

function langOf(file: string): Lang | null {
  switch (path.extname(file).toLowerCase()) {
    case ".ts":
    case ".tsx":
    case ".js":
    case ".jsx":
    case ".mjs":
    case ".cjs":
      return "js";
    case ".cs":
      return "cs";
    case ".java":
      return "java";
    case ".c":
    case ".cpp":
    case ".cc":
    case ".cxx":
    case ".h":
    case ".hpp":
      return "cpp";
    case ".py":
      return "py";
    default:
      return null;
  }
}

function isTestFile(rel: string): boolean {
  const base = (rel.split("/").pop() ?? rel).toLowerCase();
  return /\.(test|spec)\.[cm]?[jt]sx?$/.test(base)
    || /tests?\.cs$/.test(base)
    || /spec\.cs$/.test(base)
    || /^test_.+\.py$/.test(base)
    || /_test\.py$/.test(base);
}

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === "\n") line++;
  return line;
}

function spaceRange(chars: string[], from: number, to: number): void {
  for (let k = from; k < to && k < chars.length; k++) {
    if (chars[k] !== "\n") chars[k] = " ";
  }
}

function readBalanced(text: string, i: number, open: string, close: string): number {
  let depth = 1;
  let j = i;
  while (j < text.length) {
    const c = text[j]!;
    const n1 = text[j + 1];
    if (c === "/" && n1 === "/") {
      while (j < text.length && text[j] !== "\n") j++;
      continue;
    }
    if (c === "/" && n1 === "*") {
      j += 2;
      while (j + 1 < text.length && !(text[j] === "*" && text[j + 1] === "/")) j++;
      j = Math.min(text.length, j + 2);
      continue;
    }
    if (c === "'" || c === '"' || c === "`") {
      const lit = readJsString(text, j);
      if (lit) {
        j = lit.end;
        continue;
      }
    }
    if (c === open) depth++;
    else if (c === close) {
      depth--;
      if (depth === 0) return j;
    }
    j++;
  }
  return -1;
}

function readJsString(text: string, i: number): { end: number; parts: Part[]; interpolated: boolean } | null {
  const q = text[i];
  if (q !== "'" && q !== '"' && q !== "`") return null;
  const parts: Part[] = [];
  let buf = "";
  const flush = (): void => {
    if (!buf) return;
    parts.push({ kind: "text", text: buf });
    buf = "";
  };
  let j = i + 1;
  while (j < text.length) {
    const c = text[j]!;
    if (c === "\\") {
      buf += c + (text[j + 1] ?? "");
      j += 2;
      continue;
    }
    if (q === "`" && c === "$" && text[j + 1] === "{") {
      flush();
      const exprEnd = readBalanced(text, j + 2, "{", "}");
      const expr = text.slice(j + 2, exprEnd < 0 ? text.length : exprEnd);
      parts.push({ kind: "interp", text: expr });
      j = exprEnd < 0 ? text.length : exprEnd + 1;
      continue;
    }
    if (c === q) {
      flush();
      return { end: j + 1, parts, interpolated: q === "`" && parts.some((part) => part.kind === "interp") };
    }
    buf += c;
    j++;
  }
  flush();
  return { end: text.length, parts, interpolated: false };
}

function readCsString(text: string, i: number): { start: number; end: number; parts: Part[]; interpolated: boolean } | null {
  let j = i;
  let interpolated = false;
  let verbatim = false;
  if (text.startsWith("$@\"", i) || text.startsWith("@$\"", i)) {
    interpolated = true;
    verbatim = true;
    j = i + 3;
  } else if (text.startsWith("$\"", i)) {
    interpolated = true;
    j = i + 2;
  } else if (text.startsWith("@\"", i)) {
    verbatim = true;
    j = i + 2;
  } else if (text[i] === "'" || text[i] === '"') {
    j = i + 1;
  } else {
    return null;
  }
  const quote = text[i] === "'" && !interpolated && !verbatim ? "'" : '"';
  const parts: Part[] = [];
  let buf = "";
  const flush = (): void => {
    if (!buf) return;
    parts.push({ kind: "text", text: buf });
    buf = "";
  };
  while (j < text.length) {
    const c = text[j]!;
    if (interpolated && c === "{") {
      if (text[j + 1] === "{") {
        buf += "{";
        j += 2;
        continue;
      }
      flush();
      const exprEnd = readBalanced(text, j + 1, "{", "}");
      parts.push({ kind: "interp", text: text.slice(j + 1, exprEnd < 0 ? text.length : exprEnd) });
      j = exprEnd < 0 ? text.length : exprEnd + 1;
      continue;
    }
    if (verbatim && c === '"') {
      if (text[j + 1] === '"') {
        buf += '"';
        j += 2;
        continue;
      }
      flush();
      return { start: i, end: j + 1, parts, interpolated: parts.some((part) => part.kind === "interp") };
    }
    if (!verbatim && c === "\\") {
      buf += c + (text[j + 1] ?? "");
      j += 2;
      continue;
    }
    if (!verbatim && c === quote) {
      flush();
      return { start: i, end: j + 1, parts, interpolated: parts.some((part) => part.kind === "interp") };
    }
    buf += c;
    j++;
  }
  flush();
  return { start: i, end: text.length, parts, interpolated: parts.some((part) => part.kind === "interp") };
}

function pythonPrefix(text: string, quoteAt: number): { start: number; interpolated: boolean } | null {
  let k = quoteAt - 1;
  let raw = "";
  while (k >= 0 && /[rRuUbBfF]/.test(text[k]!)) {
    raw = text[k]! + raw;
    k--;
  }
  if (raw.length > 3) return null;
  if (k >= 0 && /[A-Za-z0-9_]/.test(text[k]!)) return null;
  if (raw && !/^[rRuUbBfF]{1,2}$/.test(raw)) return null;
  return { start: k + 1, interpolated: /f/i.test(raw) };
}

function readPythonString(text: string, i: number): { start: number; end: number; parts: Part[]; interpolated: boolean } | null {
  const q = text[i];
  if (q !== "'" && q !== '"') return null;
  const prefix = pythonPrefix(text, i);
  if (!prefix) return null;
  const triple = text.startsWith(q + q + q, i);
  const fence = triple ? q + q + q : q;
  const parts: Part[] = [];
  let buf = "";
  const flush = (): void => {
    if (!buf) return;
    parts.push({ kind: "text", text: buf });
    buf = "";
  };
  let j = i + fence.length;
  while (j < text.length) {
    const c = text[j]!;
    if (prefix.interpolated && c === "{") {
      if (text[j + 1] === "{") {
        buf += "{";
        j += 2;
        continue;
      }
      flush();
      const exprEnd = readBalanced(text, j + 1, "{", "}");
      parts.push({ kind: "interp", text: text.slice(j + 1, exprEnd < 0 ? text.length : exprEnd) });
      j = exprEnd < 0 ? text.length : exprEnd + 1;
      continue;
    }
    if (prefix.interpolated && c === "}" && text[j + 1] === "}") {
      buf += "}";
      j += 2;
      continue;
    }
    if (!triple && c === "\\") {
      buf += c + (text[j + 1] ?? "");
      j += 2;
      continue;
    }
    if (text.startsWith(fence, j)) {
      flush();
      return { start: prefix.start, end: j + fence.length, parts, interpolated: parts.some((part) => part.kind === "interp") };
    }
    buf += c;
    j++;
  }
  flush();
  return { start: prefix.start, end: text.length, parts, interpolated: parts.some((part) => part.kind === "interp") };
}

function readPlainString(text: string, i: number): { end: number; parts: Part[] } | null {
  const q = text[i];
  if (q !== "'" && q !== '"') return null;
  if (text.startsWith('"""', i)) {
    const end = text.indexOf('"""', i + 3);
    const stop = end < 0 ? text.length : end + 3;
    return { end: stop, parts: [{ kind: "text", text: text.slice(i + 3, end < 0 ? text.length : end) }] };
  }
  let buf = "";
  let j = i + 1;
  while (j < text.length) {
    const c = text[j]!;
    if (c === "\\") {
      buf += c + (text[j + 1] ?? "");
      j += 2;
      continue;
    }
    if (c === q) return { end: j + 1, parts: buf ? [{ kind: "text", text: buf }] : [] };
    if (c === "\n") break;
    buf += c;
    j++;
  }
  return { end: j, parts: buf ? [{ kind: "text", text: buf }] : [] };
}

function scan(text: string, lang: Lang): { blank: string; literals: Literal[] } {
  const chars = text.split("");
  const literals: Literal[] = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    const c = text[i]!;
    const n1 = text[i + 1];
    if (lang !== "py" && c === "/" && n1 === "/") {
      const start = i;
      i += 2;
      while (i < n && text[i] !== "\n") i++;
      spaceRange(chars, start, i);
      continue;
    }
    if (lang === "py" && c === "#") {
      const start = i;
      i += 1;
      while (i < n && text[i] !== "\n") i++;
      spaceRange(chars, start, i);
      continue;
    }
    if (lang !== "py" && c === "/" && n1 === "*") {
      const start = i;
      i += 2;
      while (i + 1 < n && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i = Math.min(n, i + 2);
      spaceRange(chars, start, i);
      continue;
    }
    let found: { start: number; end: number; parts: Part[]; interpolated: boolean } | null = null;
    if (lang === "js") {
      const js = readJsString(text, i);
      if (js) found = { start: i, end: js.end, parts: js.parts, interpolated: js.interpolated };
    } else if (lang === "cs") {
      found = readCsString(text, i);
    } else if (lang === "py") {
      found = readPythonString(text, i);
    } else {
      const plain = readPlainString(text, i);
      if (plain) found = { start: i, end: plain.end, parts: plain.parts, interpolated: false };
    }
    if (found) {
      literals.push({ ...found, line: lineOf(text, found.start) });
      spaceRange(chars, found.start, found.end);
      i = Math.max(found.end, i + 1);
      continue;
    }
    i++;
  }
  return { blank: chars.join(""), literals };
}

function skipSpace(text: string, i: number): number {
  let j = i;
  while (j < text.length && /\s/.test(text[j]!)) j++;
  return j;
}

function groupEnd(text: string, openAt: number, open: string, close: string): number {
  if (text[openAt] !== open) return -1;
  const end = readBalanced(text, openAt + 1, open, close);
  return end < 0 ? -1 : end + 1;
}

function isValueInterp(expr: string): boolean {
  const trimmed = expr.trim();
  if (!trimmed || trimmed.includes("(") || trimmed.includes(")")) return false;
  if (/^['"`\d]/.test(trimmed)) return false;
  return /^[A-Za-z_][\w.]*$/.test(trimmed);
}

function literalText(lit: Literal): string {
  return lit.parts.filter((part) => part.kind === "text").map((part) => part.text).join("");
}

function pushFinding(
  findings: GuardrailsFinding[],
  rule: GuardrailsRule,
  severity: "error" | "warning",
  file: string,
  line: number,
  message: string,
): void {
  findings.push({ rule, severity, file, line, message, checklistId: CHECKLIST[rule] });
}

function checkEmptyCatch(rel: string, lang: Lang, text: string, blank: string, findings: GuardrailsFinding[]): void {
  if (lang === "py") {
    const lines = blank.split("\n");
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index] ?? "";
      const inline = line.match(/^(\s*)except\b[^:\n]*:\s*(pass|\.\.\.)\s*(?:#.*)?$/);
      if (inline) {
        pushFinding(findings, "empty-catch", isTestFile(rel) ? "warning" : "error", rel, index + 1, "except 分支只有 pass，异常被吞掉");
        continue;
      }
      const header = line.match(/^(\s*)except\b[^:\n]*:\s*$/);
      if (!header) continue;
      const indent = header[1]!.length;
      const body: string[] = [];
      let cursor = index + 1;
      for (; cursor < lines.length; cursor++) {
        const next = lines[cursor] ?? "";
        if (!next.trim()) continue;
        const nextIndent = next.match(/^\s*/)?.[0].length ?? 0;
        if (nextIndent <= indent) break;
        body.push(next.trim());
      }
      if (body.length && body.every((item) => item === "pass" || item === "..." || item.startsWith("#"))) {
        pushFinding(findings, "empty-catch", isTestFile(rel) ? "warning" : "error", rel, index + 1, "except 分支只有 pass，异常被吞掉");
      }
    }
    return;
  }
  const re = /\bcatch\b/g;
  for (const match of blank.matchAll(re)) {
    let j = skipSpace(blank, (match.index ?? 0) + match[0].length);
    if (blank[j] === "(") {
      j = groupEnd(blank, j, "(", ")");
      if (j < 0) continue;
      j = skipSpace(blank, j);
    }
    if (blank.startsWith("when", j) && !/\w/.test(blank[j + 4] ?? "")) {
      j = skipSpace(blank, j + 4);
      if (blank[j] === "(") {
        j = groupEnd(blank, j, "(", ")");
        if (j < 0) continue;
        j = skipSpace(blank, j);
      }
    }
    if (blank[j] !== "{") continue;
    const close = readBalanced(blank, j + 1, "{", "}");
    if (close < 0) continue;
    if (blank.slice(j + 1, close).trim() !== "") continue;
    const original = text.slice(j + 1, close).trim();
    const commented = original.length > 0;
    pushFinding(
      findings,
      "empty-catch",
      commented || isTestFile(rel) ? "warning" : "error",
      rel,
      lineOf(text, match.index ?? 0),
      commented ? "catch 里只有注释，异常仍然被吞掉" : "空的 catch 把异常吞掉了",
    );
  }
}

function checkSecrets(rel: string, text: string, literals: readonly Literal[], findings: GuardrailsFinding[]): void {
  for (const lit of literals) {
    const value = literalText(lit).trim();
    if (!value || value.length > 4000) continue;
    const prefixed = SECRET_PREFIX.test(value) || PRIVATE_KEY.test(value);
    const before = text.slice(Math.max(0, lit.start - 80), lit.start);
    const assigned = SECRET_KEY.test(before) && value.length >= 12;
    if (!prefixed && !assigned) continue;
    if (PLACEHOLDER.test(value)) continue;
    if (/^(?:https?:|\/|~\/|\.\.?\/)/.test(value)) continue;
    if (/^[\d.]+$/.test(value)) continue;
    pushFinding(findings, "hardcoded-secret", "error", rel, lit.line, "源码里出现了密钥、令牌或私钥字面量，应改到环境变量");
  }
}

function quoteBeforeInterp(parts: readonly Part[]): boolean {
  let previous = "";
  for (const part of parts) {
    if (part.kind === "text") {
      previous = part.text;
      continue;
    }
    if (isValueInterp(part.text) && /['"`%]$/.test(previous.trimEnd())) return true;
  }
  return false;
}

function checkSql(rel: string, text: string, literals: readonly Literal[], findings: GuardrailsFinding[]): void {
  for (const lit of literals) {
    const body = literalText(lit);
    const values = lit.parts.filter((part) => part.kind === "interp" && isValueInterp(part.text));
    if (values.length && SQL_START.test(body.trim()) && SQL_STATEMENT.test(body)) {
      pushFinding(findings, "sql-injection", "error", rel, lit.line, "SQL 语句把值插进了字面量，应改为参数绑定");
      continue;
    }
    if (values.length && SQL_WORD.test(body) && quoteBeforeInterp(lit.parts)) {
      pushFinding(findings, "sql-injection", "warning", rel, lit.line, "SQL 片段把值插进了引号。完整语句会阻断；这种拼装先记为警告，评审时改为参数绑定");
    }
    if (!SQL_STATEMENT.test(body)) continue;
    const tail = text.slice(lit.end, lit.end + 80);
    if (/^\s*\+\s*[A-Za-z_(]/.test(tail) && (/\bFROM\b|\bWHERE\b|\bINTO\b|\bVALUES\b|\bSET\b/i.test(body) || /SELECT\s*$/i.test(body) || /^(?:INSERT|UPDATE|DELETE)\b/i.test(body.trim()))) {
      pushFinding(findings, "sql-injection", "error", rel, lit.line, "SQL 用字符串拼接了变量，应改为参数绑定");
    }
  }
}

function checkDebug(rel: string, lang: Lang, blank: string, findings: GuardrailsFinding[]): void {
  const rules: { re: RegExp; message: string }[] = [];
  if (lang === "js") {
    rules.push({ re: /\bdebugger\s*;/g, message: "留下了 debugger 语句" });
    rules.push({ re: /\beval\s*\(/g, message: "使用了 eval" });
  } else if (lang === "py") {
    rules.push({ re: /\bbreakpoint\s*\(/g, message: "留下了 breakpoint()" });
    rules.push({ re: /\bpdb\s*\.\s*set_trace\s*\(/g, message: "留下了 pdb.set_trace()" });
    rules.push({ re: /\beval\s*\(/g, message: "使用了 eval" });
  } else if (lang === "cs") {
    rules.push({ re: /\bDebugger\s*\.\s*Break\s*\(/g, message: "留下了 Debugger.Break()" });
  }
  for (const rule of rules) {
    for (const match of blank.matchAll(rule.re)) {
      const ruleId = rule.message.includes("eval") ? "unsafe-eval" : "debugger-statement";
      pushFinding(findings, ruleId, "warning", rel, lineOf(blank, match.index ?? 0), rule.message);
    }
  }
}

function checkTimeouts(rel: string, lang: Lang, text: string, blank: string, findings: GuardrailsFinding[]): void {
  if (isTestFile(rel)) return;
  if (lang === "py") {
    const re = /\brequests\s*\.\s*(?:get|post|put|patch|delete|head|request)\s*\(/g;
    for (const match of blank.matchAll(re)) {
      const open = (match.index ?? 0) + match[0].length - 1;
      const close = readBalanced(blank, open + 1, "(", ")");
      const call = blank.slice(open, close < 0 ? Math.min(blank.length, open + 400) : close);
      if (/\btimeout\b/.test(call)) continue;
      pushFinding(findings, "missing-timeout", "warning", rel, lineOf(blank, match.index ?? 0), "requests 调用没有 timeout");
    }
  }
  if (lang === "cs" && /\bnew\s+HttpClient\b/.test(blank) && !/\bTimeout\b/.test(blank)) {
    const at = blank.search(/\bnew\s+HttpClient\b/);
    pushFinding(findings, "missing-timeout", "warning", rel, lineOf(blank, at), "HttpClient 看不出 Timeout");
  }
  if (lang === "java") {
    const re = /\bHttpRequest\s*\.\s*newBuilder\s*\(/g;
    for (const match of blank.matchAll(re)) {
      const window = blank.slice(match.index ?? 0, (match.index ?? 0) + 500);
      if (/\.timeout\s*\(/.test(window)) continue;
      pushFinding(findings, "missing-timeout", "warning", rel, lineOf(blank, match.index ?? 0), "HttpRequest 这一段看不出 timeout");
    }
  }
  if (lang === "js") {
    const re = /\bfetch\s*\(\s*(['"`])(https?:\/\/[^'"`]+)\1/g;
    for (const match of text.matchAll(re)) {
      const url = match[2] ?? "";
      if (/localhost|127\.0\.0\.1|0\.0\.0\.0/.test(url)) continue;
      const window = text.slice(match.index ?? 0, (match.index ?? 0) + 500);
      if (/\b(?:signal|timeout|AbortSignal)\b/.test(window)) continue;
      pushFinding(findings, "missing-timeout", "warning", rel, lineOf(text, match.index ?? 0), "fetch 了外部地址，附近看不出超时或 AbortSignal");
    }
  }
}

function checkSource(rel: string, text: string): GuardrailsFinding[] {
  const lang = langOf(rel);
  if (!lang) return [];
  if (text.includes("\0")) return [];
  const { blank, literals } = scan(text, lang);
  const findings: GuardrailsFinding[] = [];
  checkEmptyCatch(rel, lang, text, blank, findings);
  checkSecrets(rel, text, literals, findings);
  checkSql(rel, text, literals, findings);
  checkDebug(rel, lang, blank, findings);
  checkTimeouts(rel, lang, text, blank, findings);
  return findings;
}

function walk(dir: string, rel: string, files: string[]): void {
  if (!fs.existsSync(dir) || files.length > 4000) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".") || SKIP.has(entry.name)) continue;
    const next = rel ? `${rel}/${entry.name}` : entry.name;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(abs, next, files);
      continue;
    }
    if (!entry.isFile()) continue;
    if (entry.name.endsWith(".min.js")) continue;
    if (!langOf(entry.name)) continue;
    files.push(next.replace(/\\/g, "/"));
    if (files.length > 4000) return;
  }
}

function gateLine(blockers: number, scanned: number): { line: string; exitCode: number; ok: boolean } {
  if (!scanned) {
    return { ok: true, exitCode: 0, line: "FACTORY_GATES: status=GREEN passed=0 failed=0 skipped=1 failed_gates=-" };
  }
  if (blockers > 0) {
    return { ok: false, exitCode: 1, line: "FACTORY_GATES: status=RED passed=0 failed=1 skipped=0 failed_gates=engineering-guardrails" };
  }
  return { ok: true, exitCode: 0, line: "FACTORY_GATES: status=GREEN passed=1 failed=0 skipped=0 failed_gates=-" };
}

export function checkGuardrails(repo: string, options: GuardrailsOptions = {}): GuardrailsResult {
  const root = path.resolve(repo);
  const all: string[] = [];
  walk(root, "", all);
  let files = all;
  if (options.include?.length) {
    const allow = new Set(options.include.map((file) => file.replace(/\\/g, "/").replace(/^\.\//, "")));
    files = all.filter((file) => allow.has(file));
  }
  const findings: GuardrailsFinding[] = [];
  for (const rel of files) {
    const abs = path.join(root, rel);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(abs);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size > 1_000_000) continue;
    let text = "";
    try {
      text = fs.readFileSync(abs, "utf8");
    } catch {
      continue;
    }
    findings.push(...checkSource(rel, text));
  }
  const blockers = findings.filter((item) => item.severity === "error").length;
  const warnings = findings.filter((item) => item.severity === "warning").length;
  const gate = gateLine(blockers, files.length);
  const note = files.length
    ? `扫描 ${files.length} 个源文件，${blockers} 个阻断，${warnings} 个警告。`
    : "没有扫描到源文件。";
  return {
    ok: gate.ok,
    exitCode: gate.exitCode,
    line: gate.line,
    filesScanned: files.length,
    findings,
    note,
    blockers,
    warnings,
  };
}

export function checkGuardrailsSnippet(input: { filename?: string; source: string }): GuardrailsResult {
  const raw = (input.filename || "Snippet.ts").replace(/\\/g, "/").replace(/^\/+/, "");
  const safe = !raw.includes("..") && langOf(raw) ? raw : "Snippet.ts";
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "factory-guardrails-"));
  try {
    const abs = path.join(dir, safe);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, input.source);
    const result = checkGuardrails(dir, { include: [safe] });
    return result;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
