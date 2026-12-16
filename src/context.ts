import fs from "node:fs";
import path from "node:path";
import { packageRoot } from "./root.ts";
import { globMatch } from "./glob.ts";

export interface SkillRoute {
  glob: string;
  skill: string | null;
  protected?: boolean;
}

export const DOMAIN_ROUTES: SkillRoute[] = [
  { glob: "src/auth/**", skill: null, protected: true },
  { glob: "src/money/**", skill: "handling-money" },
  { glob: "src/csv.ts", skill: "handling-money" },
  { glob: "package.json", skill: "upgrading-a-dependency" },
  { glob: "README.md", skill: "docs" },
  { glob: "**/*.md", skill: "docs" },
];

export function skillFile(repo: string, name: string, factoryRoot = packageRoot()): string | null {
  const inRepo = path.join(repo, ".claude", "skills", name, "SKILL.md");
  if (fs.existsSync(inRepo)) return inRepo;
  const inFactory = path.join(factoryRoot, "skills", name, "SKILL.md");
  if (fs.existsSync(inFactory)) return inFactory;
  return null;
}

export function routesFor(paths: readonly string[]): SkillRoute[] {
  const matched: SkillRoute[] = [];
  for (const file of paths) {
    for (const route of DOMAIN_ROUTES) {
      if (globMatch(file, route.glob)) {
        matched.push(route);
        break;
      }
    }
  }
  return matched;
}

export function skillNamesFor(paths: readonly string[]): string[] {
  const names = new Set<string>();
  for (const route of routesFor(paths)) {
    if (route.skill) names.add(route.skill);
  }
  return [...names];
}

/** Lean context: the factory entry, the stage skill, and only the domain skills the paths selected. */
export function buildContext(repo: string, stage: string, paths: readonly string[], factoryRoot = packageRoot()): { text: string; skillPaths: string[] } {
  const parts: string[] = [];
  const skillPaths: string[] = [];
  const agents = path.join(factoryRoot, "AGENTS.md");
  if (fs.existsSync(agents)) parts.push(fs.readFileSync(agents, "utf8"));
  const stageSkill = skillFile(repo, stage, factoryRoot);
  if (stageSkill) {
    skillPaths.push(stageSkill);
    parts.push(`\n# Stage skill: ${stage}\n\n${fs.readFileSync(stageSkill, "utf8")}`);
  }
  for (const name of skillNamesFor(paths)) {
    const file = skillFile(repo, name, factoryRoot);
    if (!file || skillPaths.includes(file)) continue;
    skillPaths.push(file);
    parts.push(`\n# Domain skill: ${name}\n\n${fs.readFileSync(file, "utf8")}`);
  }
  const targetAgents = path.join(repo, "AGENTS.md");
  if (fs.existsSync(targetAgents)) {
    parts.push(`\n# Target entry (path only)\n\nRead ${targetAgents} for stack, commands, and protected paths. It is not inlined here.\n`);
  }
  return { text: parts.join("\n"), skillPaths };
}
