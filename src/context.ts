import fs from "node:fs";
import path from "node:path";
import { designContextBlock, designsForRefs, designRefsFromText } from "./design.ts";
import { globMatch } from "./glob.ts";
import { lessonEntries, readLessons } from "./memory.ts";
import { packageRoot } from "./root.ts";
import { readRouteFile } from "./route-file.ts";
import { listSkillDocuments, loadSkillDocument } from "./skills.ts";

export interface SkillRoute {
  glob: string;
  skill: string | null;
  protected?: boolean;
  source?: "builtin" | "repo" | "skill";
}

export const DOMAIN_ROUTES: SkillRoute[] = [
  { glob: "src/auth/**", skill: null, protected: true, source: "builtin" },
  { glob: "src/money/**", skill: "handling-money", source: "builtin" },
  { glob: "src/csv.ts", skill: "handling-money", source: "builtin" },
  { glob: "package.json", skill: "upgrading-a-dependency", source: "builtin" },
  { glob: "README.md", skill: "docs", source: "builtin" },
  { glob: "**/*.md", skill: "docs", source: "builtin" },
];

export const LANGUAGE_ROUTES: SkillRoute[] = [
  { glob: "**/*.cs", skill: "lang-csharp", source: "builtin" },
  { glob: "**/*.csproj", skill: "lang-csharp", source: "builtin" },
  { glob: "**/*.xaml", skill: "lang-csharp", source: "builtin" },
  { glob: "**/*.c", skill: "lang-cpp", source: "builtin" },
  { glob: "**/*.cpp", skill: "lang-cpp", source: "builtin" },
  { glob: "**/*.cc", skill: "lang-cpp", source: "builtin" },
  { glob: "**/*.cxx", skill: "lang-cpp", source: "builtin" },
  { glob: "**/*.h", skill: "lang-cpp", source: "builtin" },
  { glob: "**/*.hpp", skill: "lang-cpp", source: "builtin" },
  { glob: "CMakeLists.txt", skill: "lang-cpp", source: "builtin" },
  { glob: "**/CMakeLists.txt", skill: "lang-cpp", source: "builtin" },
  { glob: "**/*.java", skill: "lang-java", source: "builtin" },
  { glob: "pom.xml", skill: "lang-java", source: "builtin" },
  { glob: "**/pom.xml", skill: "lang-java", source: "builtin" },
  { glob: "build.gradle", skill: "lang-java", source: "builtin" },
  { glob: "build.gradle.kts", skill: "lang-java", source: "builtin" },
  { glob: "**/build.gradle", skill: "lang-java", source: "builtin" },
  { glob: "**/build.gradle.kts", skill: "lang-java", source: "builtin" },
  { glob: "**/build.gradle*", skill: "lang-java", source: "builtin" },
  { glob: "**/*.py", skill: "lang-python", source: "builtin" },
  { glob: "pyproject.toml", skill: "lang-python", source: "builtin" },
  { glob: "**/pyproject.toml", skill: "lang-python", source: "builtin" },
];

export const UI_ROUTES: SkillRoute[] = [
  { glob: "**/*.xaml", skill: "ui-wpf", source: "builtin" },
  { glob: "**/*.xaml.cs", skill: "ui-wpf", source: "builtin" },
  { glob: "**/*ViewModel.cs", skill: "ui-wpf", source: "builtin" },
  { glob: "**/Manifest.xml", skill: "ui-wpf", source: "builtin" },
  { glob: "**/*.html", skill: "ui-web", source: "builtin" },
  { glob: "**/*.css", skill: "ui-web", source: "builtin" },
  { glob: "**/*.tsx", skill: "ui-web", source: "builtin" },
  { glob: "**/*.jsx", skill: "ui-web", source: "builtin" },
];

export interface ContextExtra {
  ticketBody?: string;
  designPack?: string | null;
  designDocs?: readonly string[];
}

function routeKey(route: SkillRoute): string {
  return `${route.glob}\0${route.skill ?? ""}\0${route.protected ? "1" : "0"}`;
}

export function loadEffectiveRoutes(repo?: string, factoryRoot = packageRoot()): SkillRoute[] {
  const routes: SkillRoute[] = [];
  const seen = new Set<string>();
  const replaced = new Set<string>();
  const add = (route: SkillRoute): void => {
    const key = routeKey(route);
    if (seen.has(key)) return;
    seen.add(key);
    routes.push(route);
  };
  const file = repo ? readRouteFile(repo) : null;
  if (file) {
    for (const route of file.routes) {
      add({ ...route, source: "repo" });
      if (!route.protected) replaced.add(route.glob);
    }
    for (const glob of file.protected) {
      add({ glob, skill: null, protected: true, source: "repo" });
    }
  }
  const documents = repo ? listSkillDocuments(repo, factoryRoot) : listSkillDocuments(factoryRoot, factoryRoot);
  const ordered = [
    ...documents.filter((doc) => doc.origin === "repo"),
    ...documents.filter((doc) => doc.origin === "factory"),
  ];
  for (const doc of ordered) {
    for (const glob of doc.globs) {
      if (replaced.has(glob)) continue;
      add({ glob, skill: doc.name, source: "skill" });
    }
  }
  for (const route of [...DOMAIN_ROUTES, ...LANGUAGE_ROUTES, ...UI_ROUTES]) {
    if (route.protected) {
      add(route);
      continue;
    }
    if (replaced.has(route.glob)) continue;
    add(route);
  }
  return routes;
}

export function skillFile(repo: string, name: string, factoryRoot = packageRoot()): string | null {
  return loadSkillDocument(repo, name, factoryRoot)?.file ?? null;
}

/**
 * `engineering-guardrails` is the fallback for source files that matched nothing else.
 * A repo route that names it explicitly (`source: "repo"`) still loads beside other skills.
 * `security-and-reliability` is not a fallback: its own globs always apply.
 */
const FALLBACK_SKILL = "engineering-guardrails";

export function routesFor(paths: readonly string[], repo?: string, factoryRoot = packageRoot()): SkillRoute[] {
  const table = loadEffectiveRoutes(repo, factoryRoot);
  const matched: SkillRoute[] = [];
  for (const file of paths) {
    const protectedHit = table.find((route) => route.protected && globMatch(file, route.glob));
    if (protectedHit) {
      matched.push(protectedHit);
      continue;
    }
    const skills = new Set<string>();
    const hits: SkillRoute[] = [];
    for (const route of table) {
      if (route.protected || !route.skill) continue;
      if (!globMatch(file, route.glob)) continue;
      if (skills.has(route.skill)) continue;
      skills.add(route.skill);
      hits.push(route);
    }
    const fallback = hits.filter((route) => route.skill === FALLBACK_SKILL && route.source !== "repo");
    const concrete = hits.filter((route) => !fallback.includes(route));
    const chosen = concrete.length ? concrete : hits;
    for (const route of chosen) matched.push(route);
  }
  return matched;
}

export function skillNamesFor(paths: readonly string[], repo?: string, factoryRoot = packageRoot()): string[] {
  const names = new Set<string>();
  for (const route of routesFor(paths, repo, factoryRoot)) {
    if (route.skill) names.add(route.skill);
  }
  return [...names];
}

function lessonBlock(repo: string): string {
  const entries = lessonEntries(readLessons(repo)).slice(-12);
  if (!entries.length) return "";
  const body = entries
    .map((entry) => `## ${entry.heading}\n\n${entry.body}`.trim())
    .join("\n\n");
  return `# Team experience\n\n${body}`;
}

/** Lean context: the factory entry, the stage skill, and only the domain skills the paths selected. */
export function buildContext(
  repo: string,
  stage: string,
  paths: readonly string[],
  factoryRoot = packageRoot(),
  extra: ContextExtra = {},
): { text: string; skillPaths: string[] } {
  const parts: string[] = [];
  const skillPaths: string[] = [];
  const agents = path.join(factoryRoot, "AGENTS.md");
  if (fs.existsSync(agents)) parts.push(fs.readFileSync(agents, "utf8"));
  const stageDoc = loadSkillDocument(repo, stage, factoryRoot);
  if (stageDoc) {
    skillPaths.push(stageDoc.file);
    parts.push(`\n# Stage skill: ${stage}\n\n${stageDoc.body}`);
  }
  for (const name of skillNamesFor(paths, repo, factoryRoot)) {
    const doc = loadSkillDocument(repo, name, factoryRoot);
    if (!doc || skillPaths.includes(doc.file)) continue;
    skillPaths.push(doc.file);
    const intro = doc.description ? `${doc.description}\n\n` : "";
    parts.push(`\n# Domain skill: ${name}\n\n${intro}${doc.body}`);
  }
  if (stage === "triage" || stage === "plan") {
    const lessons = lessonBlock(repo);
    if (lessons) parts.push(`\n${lessons}`);
    const refs = designRefsFromText({
      body: extra.ticketBody,
      designPack: extra.designPack,
      designDocs: extra.designDocs,
    });
    for (const file of paths) {
      if (file.includes("docs/designs/")) refs.push(file);
    }
    const packs = designsForRefs(repo, refs);
    const block = designContextBlock(packs);
    if (block) parts.push(`\n${block}`);
  }
  const targetAgents = path.join(repo, "AGENTS.md");
  if (fs.existsSync(targetAgents) && path.resolve(targetAgents) !== path.resolve(agents)) {
    parts.push(`\n# Target entry (path only)\n\nRead ${targetAgents} for stack, commands, and protected paths. It is not inlined here.\n`);
  }
  return { text: parts.join("\n"), skillPaths };
}
