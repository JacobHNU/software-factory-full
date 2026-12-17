import fs from "node:fs";
import path from "node:path";
import { expandBraces } from "./glob.ts";
import { packageRoot } from "./root.ts";
import { splitFrontmatter, yamlStrings } from "./yaml.ts";

export interface SkillDocument {
  name: string;
  file: string;
  origin: "repo" | "factory";
  description: string;
  globs: string[];
  languages: string[];
  recommendedGates: string[];
  body: string;
  raw: string;
}

function readSkillFile(file: string, origin: SkillDocument["origin"]): SkillDocument | null {
  if (!fs.existsSync(file)) return null;
  const raw = fs.readFileSync(file, "utf8");
  const name = path.basename(path.dirname(file));
  const { data, body } = splitFrontmatter(raw);
  const declared = typeof data.name === "string" && data.name.trim() ? data.name.trim() : name;
  const description = typeof data.description === "string" ? data.description.trim() : "";
  return {
    name: declared,
    file,
    origin,
    description,
    globs: yamlStrings(data.globs).flatMap((glob) => expandBraces(glob)),
    languages: yamlStrings(data.languages),
    recommendedGates: yamlStrings(data.recommended_gates),
    body,
    raw,
  };
}

function listDir(dir: string, origin: SkillDocument["origin"]): SkillDocument[] {
  if (!fs.existsSync(dir)) return [];
  const found: SkillDocument[] = [];
  for (const name of fs.readdirSync(dir).sort()) {
    const doc = readSkillFile(path.join(dir, name, "SKILL.md"), origin);
    if (doc) found.push(doc);
  }
  return found;
}

export function listSkillDocuments(repo: string, factoryRoot = packageRoot()): SkillDocument[] {
  return [
    ...listDir(path.join(repo, ".claude", "skills"), "repo"),
    ...listDir(path.join(factoryRoot, "skills"), "factory"),
  ];
}

export function loadSkillDocument(repo: string, name: string, factoryRoot = packageRoot()): SkillDocument | null {
  const inRepo = readSkillFile(path.join(repo, ".claude", "skills", name, "SKILL.md"), "repo");
  if (inRepo) return inRepo;
  return readSkillFile(path.join(factoryRoot, "skills", name, "SKILL.md"), "factory");
}
