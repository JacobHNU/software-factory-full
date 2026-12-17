import fs from "node:fs";
import path from "node:path";
import { defaultRunner, ensureGitExclude, runnerDir, saveRunner, type RunnerConfig } from "./config.ts";
import { detectLanguages, gatesForDetected } from "./languages.ts";
import { packageRoot } from "./root.ts";
import type { GateSpec } from "./types.ts";
import { ensureDir } from "./util.ts";

export function initRepo(repo: string, options: { gates?: GateSpec[]; force?: boolean } = {}): RunnerConfig {
  const resolved = path.resolve(repo);
  if (!fs.existsSync(resolved)) throw new Error(`repo does not exist: ${resolved}`);
  ensureDir(runnerDir(resolved));
  ensureDir(path.join(runnerDir(resolved), "memory"));
  ensureDir(path.join(runnerDir(resolved), "reports"));
  ensureDir(path.join(runnerDir(resolved), "holdout"));
  ensureGitExclude(resolved);
  const charter = path.join(resolved, ".factory", "charter.md");
  if (!fs.existsSync(charter)) {
    ensureDir(path.dirname(charter));
    const template = path.join(packageRoot(), "template", "charter.md");
    fs.copyFileSync(template, charter);
  }
  const config = defaultRunner();
  const pkgPath = path.join(resolved, "package.json");
  let gates: GateSpec[] | null = options.gates ?? null;
  if (!gates && fs.existsSync(pkgPath)) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { scripts?: Record<string, string> };
    const fromPackage: GateSpec[] = [];
    if (pkg.scripts?.typecheck) fromPackage.push({ name: "typecheck", cmd: "bun run typecheck", required: true });
    if (pkg.scripts?.test) fromPackage.push({ name: "test", cmd: "bun test", required: true });
    if (fromPackage.length) gates = fromPackage;
  }
  if (!gates) {
    const languages = detectLanguages(resolved);
    const detected = gatesForDetected(languages);
    gates = detected.length ? detected : [{ name: "true", cmd: "true", required: true }];
    const netfx = languages.find((item) => item.flavor === "netfx");
    if (netfx) {
      config.upstreamNote = `识别为 .NET Framework ${netfx.framework ?? "4.x"}。nuget、msbuild、vstest 需要 Windows runner（template/workflows/wpf-netfx472-windows.yml）。factory wpf-check 在 Linux、macOS、Windows 上都会跑。`;
    }
  }
  config.gates = gates;
  const dest = path.join(runnerDir(resolved), "runner.json");
  if (!fs.existsSync(dest) || options.force) saveRunner(resolved, config);
  return config;
}
