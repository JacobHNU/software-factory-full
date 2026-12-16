import fs from "node:fs";
import path from "node:path";
import { packageRoot } from "./root.ts";
import { parseYamlMaps } from "./yaml.ts";

export interface WorkflowStep {
  uses: string;
  label: string;
  next?: string;
  reject?: string;
  revise?: string;
}

export interface Workflow {
  name: string;
  questions: number;
  rejects: number;
  steps: Record<string, WorkflowStep>;
  order: string[];
}

function asStep(value: unknown): WorkflowStep {
  const record = value as Record<string, unknown>;
  return {
    uses: String(record.uses ?? ""),
    label: String(record.label ?? ""),
    next: record.next ? String(record.next) : undefined,
    reject: record.reject ? String(record.reject) : undefined,
    revise: record.revise ? String(record.revise) : undefined,
  };
}

export function orderSteps(steps: Record<string, WorkflowStep>): string[] {
  const pointed = new Set(Object.values(steps).map((step) => step.next).filter((next): next is string => Boolean(next)));
  const start = Object.keys(steps).find((key) => !pointed.has(key));
  if (!start) throw new Error("workflow has no start step");
  const order: string[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined = start;
  while (cursor && steps[cursor] && !seen.has(cursor)) {
    seen.add(cursor);
    order.push(cursor);
    cursor = steps[cursor]!.next;
  }
  return order;
}

export function parseWorkflow(text: string): Workflow {
  const root = parseYamlMaps(text);
  const stepsRaw = (root.steps ?? {}) as Record<string, unknown>;
  const steps: Record<string, WorkflowStep> = {};
  for (const [name, value] of Object.entries(stepsRaw)) steps[name] = asStep(value);
  const limits = (root.limits ?? {}) as Record<string, unknown>;
  return {
    name: String(root.name ?? ""),
    questions: Number(limits.questions ?? 2),
    rejects: Number(limits.rejects ?? 2),
    steps,
    order: orderSteps(steps),
  };
}

export function loadWorkflow(name: string, root = packageRoot()): Workflow {
  const file = path.join(root, "workflows", `${name}.yml`);
  return parseWorkflow(fs.readFileSync(file, "utf8"));
}

export function nextStage(workflow: Workflow, stage: string): string | null {
  return workflow.steps[stage]?.next ?? null;
}
