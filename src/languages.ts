import fs from "node:fs";
import path from "node:path";
import { classifyCSharp, netfxGateSpecs, sdkCSharpGates } from "./netfx.ts";
import type { GateSpec } from "./types.ts";

export type LanguageId = "csharp" | "cpp" | "java" | "python";

export interface DetectedLanguage {
  id: LanguageId;
  flavor?: "sdk" | "netfx" | null;
  framework?: string | null;
  evidence: string[];
  gates: GateSpec[];
}

const SKIP = new Set(["bin", "obj", "node_modules", ".git", ".factory-runner", "dist", "out", "build", "target"]);

function walk(dir: string, rel: string, files: string[], depth: number): void {
  if (depth > 8 || files.length > 4000) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".") || SKIP.has(entry.name)) continue;
    const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walk(path.join(dir, entry.name), nextRel, files, depth + 1);
    else if (entry.isFile()) files.push(nextRel);
    if (files.length > 4000) return;
  }
}

function has(files: readonly string[], pred: (file: string) => boolean): string[] {
  return files.filter(pred).slice(0, 8);
}

export function gatesForLanguage(id: LanguageId, evidence: readonly string[]): GateSpec[] {
  if (id === "csharp") return sdkCSharpGates();
  if (id === "cpp") {
    return [
      { name: "cmake-configure", cmd: "cmake -S . -B build", required: true },
      { name: "cmake-build", cmd: "cmake --build build", required: true },
      { name: "ctest", cmd: "ctest --test-dir build --output-on-failure", required: false },
    ];
  }
  if (id === "java") {
    const gradle = evidence.some((file) => /(^|\/)build\.gradle(\.kts)?$/.test(file));
    const wrapper = evidence.some((file) => /(^|\/)gradlew$/.test(file));
    if (gradle) {
      const cmd = wrapper ? "./gradlew test" : "gradle test";
      return [{ name: "gradle-test", cmd, required: true }];
    }
    return [{ name: "mvn-test", cmd: "mvn -B test", required: true }];
  }
  return [
    { name: "pytest", cmd: "pytest", required: true },
    { name: "ruff", cmd: "ruff check .", required: false },
  ];
}

export function detectLanguages(repo: string): DetectedLanguage[] {
  if (!fs.existsSync(repo)) return [];
  const files: string[] = [];
  walk(repo, "", files, 0);
  const found: DetectedLanguage[] = [];
  const csharp = classifyCSharp(repo, files);
  const cpp = has(files, (file) => /\.(c|cpp|cc|cxx|h|hpp)$/.test(file) || /(^|\/)CMakeLists\.txt$/.test(file));
  const java = has(files, (file) => /\.java$/.test(file) || /(^|\/)pom\.xml$/.test(file) || /(^|\/)build\.gradle(\.kts)?$/.test(file));
  const python = has(files, (file) => /\.py$/.test(file) || /(^|\/)pyproject\.toml$/.test(file) || /(^|\/)requirements\.txt$/.test(file));
  const push = (id: LanguageId, evidence: string[]): void => {
    if (!evidence.length) return;
    found.push({ id, evidence, gates: gatesForLanguage(id, evidence) });
  };
  if (csharp) {
    found.push({
      id: "csharp",
      flavor: csharp.flavor,
      framework: csharp.framework,
      evidence: csharp.evidence,
      gates: csharp.netfx ? netfxGateSpecs(csharp.netfx, process.platform) : sdkCSharpGates(),
    });
  }
  push("cpp", cpp);
  push("java", java);
  push("python", python);
  return found;
}

export function gatesForDetected(languages: readonly DetectedLanguage[]): GateSpec[] {
  const gates: GateSpec[] = [];
  const seen = new Set<string>();
  for (const language of languages) {
    for (const gate of language.gates) {
      if (seen.has(gate.name)) continue;
      seen.add(gate.name);
      gates.push(gate);
    }
  }
  return gates;
}
