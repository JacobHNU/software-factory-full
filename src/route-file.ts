import fs from "node:fs";
import path from "node:path";
import { expandBraces } from "./glob.ts";
import { parseSimpleYaml, yamlStrings, type Yaml } from "./yaml.ts";

export interface RouteFileEntry {
  glob: string;
  skill: string | null;
  protected?: boolean;
}

export interface RouteFile {
  path: string;
  routes: RouteFileEntry[];
  protected: string[];
}

function asRecord(value: Yaml): Record<string, Yaml> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value;
}

function asSkill(value: Yaml | undefined): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text === "null") return null;
  return text;
}

function asProtected(value: Yaml | undefined): boolean {
  return value === true || value === "true";
}

export function parseRouteYaml(text: string, file = ".factory/routes.yml"): RouteFile {
  const root = parseSimpleYaml(text);
  const routes: RouteFileEntry[] = [];
  const rawRoutes = root.routes;
  if (Array.isArray(rawRoutes)) {
    for (const item of rawRoutes) {
      const record = asRecord(item);
      if (!record) continue;
      const glob = typeof record.glob === "string" ? record.glob.trim() : "";
      if (!glob) continue;
      const skill = asSkill(record.skill);
      const isProtected = asProtected(record.protected);
      for (const expanded of expandBraces(glob)) {
        routes.push({ glob: expanded, skill: isProtected ? null : skill, protected: isProtected || undefined });
      }
    }
  }
  const protectedPaths = yamlStrings(root.protected).flatMap((glob) => expandBraces(glob));
  return { path: file, routes, protected: protectedPaths };
}

export function readRouteFile(repo: string): RouteFile | null {
  const file = path.join(repo, ".factory", "routes.yml");
  if (!fs.existsSync(file)) return null;
  return parseRouteYaml(fs.readFileSync(file, "utf8"), file);
}
