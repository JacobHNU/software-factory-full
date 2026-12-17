import fs from "node:fs";
import path from "node:path";
import { ALWAYS_PROTECTED } from "../charter.ts";
import { loadChecklist } from "../checklist.ts";
import { STATUS_COLUMNS } from "../dashboard.ts";
import { readPause } from "../commands.ts";
import { loadRunner, runnerDir, type RunnerConfig } from "../config.ts";
import { skillNamesFor, routesFor } from "../context.ts";
import { standardsSnapshot, type StandardsSnapshot } from "../standards.ts";
import { splitFrontmatter } from "../yaml.ts";
import { git } from "../exec.ts";
import { lessonHeadings, readLessons } from "../memory.ts";
import { RunPool } from "../pool.ts";
import { packageRoot } from "../root.ts";
import { listTickets } from "../store.ts";
import type { Ticket, TicketState } from "../types.ts";
import { readJson } from "../util.ts";
import { parseWorkflow } from "../workflows.ts";
import { commandOffers, type CommandOffer } from "./availability.ts";
import { STATE_LABEL } from "./labels.ts";
import { buildPlatform, type PlatformView } from "./platform.ts";

export interface SkillMeta {
  name: string;
  title: string;
  summary: string;
  kind: "stage" | "domain";
  origin: "factory" | "repo";
}

export interface TicketView extends Ticket {
  commands: CommandOffer[];
  domainSkillNames: string[];
  skillRoutes: { glob: string; skill: string | null; protected: boolean }[];
  stageSkill: string | null;
  limits: { questions: number; rejects: number } | null;
  reportMarkdown: string | null;
  judgeNote: string;
}

export interface UiSnapshot {
  repo: string;
  initialized: boolean;
  initError: string | null;
  managedDemo: boolean;
  pause: string | null;
  generatedAt: string;
  charter: { source: string; text: string } | null;
  risk: {
    autoApproveLowRisk: boolean;
    autoMerge: false;
    maxOpenFactoryPrs: number;
    concurrency: number;
    protectedPaths: string[];
    alwaysProtected: string[];
    upstreamNote: string;
    rules: { tier: string; text: string }[];
  };
  gates: { name: string; cmd: string; required: boolean }[];
  routes: Record<string, string>;
  openReview: number;
  tickets: TicketView[];
  columns: { state: TicketState; label: string; count: number }[];
  skills: { factory: SkillMeta[]; repo: SkillMeta[] };
  workflows: {
    name: string;
    file: string;
    questions: number;
    rejects: number;
    steps: { name: string; uses: string; label: string; next: string | null; reject: string | null; revise: string | null }[];
  }[];
  worktrees: { path: string; head: string; branch: string | null }[];
  ports: Record<string, number>;
  pool: { limit: number; holders: string[] };
  checklists: Record<string, string[]>;
  routines: { name: string; everySeconds: number; action: string; lastRun: string | null }[];
  lessons: { markdown: string; headings: string[] };
  standards: StandardsSnapshot;
  health: { bun: boolean; nodeModules: boolean; hasIssues: boolean };
  platform: PlatformView;
}

type BoardCoversStates = Exclude<TicketState, (typeof STATUS_COLUMNS)[number]> extends never ? true : false;
const _boardCoversStates: BoardCoversStates = true;
void _boardCoversStates;

const STAGE_SKILLS = new Set(["triage", "plan", "build", "verify", "pr", "comment"]);

const JUDGE_NOTE = "父进程按记录下来的退出码判定。建造者响应里的 claimedGreen，以及验证者口头的 verdict，都不参与这个结论。";

const RISK_RULES = [
  { tier: "拒绝", text: "路径命中受保护清单。分诊结束，状态是已拒绝，不建 worktree，也不进入计划。" },
  { tier: "高", text: "依赖的主版本升级，或计划者置信度低。必须等人。确定性建造者不会自己做主版本迁移。" },
  { tier: "中", text: "改了不止一个模块、动了 API 路由或数据库，或依赖的次版本 / 补丁。等人批准。" },
  { tier: "低", text: "文档、测试，或单个非受保护模块。只有 autoApproveLowRisk 打开且置信度高时才自动批准。" },
];

function stageSkillFor(state: TicketState): string | null {
  if (state === "triage") return "triage";
  if (state === "plan" || state === "awaiting-approval") return "plan";
  if (state === "build") return "build";
  if (state === "verify") return "verify";
  if (state === "pr") return "pr";
  return null;
}

function skillKind(name: string): "stage" | "domain" {
  const bare = name.replace(/^factory-/, "");
  return STAGE_SKILLS.has(bare) ? "stage" : "domain";
}

function skillMeta(file: string, origin: SkillMeta["origin"]): SkillMeta {
  const name = path.basename(path.dirname(file));
  const parsed = splitFrontmatter(fs.readFileSync(file, "utf8"));
  const text = parsed.body;
  const described = typeof parsed.data.description === "string" ? parsed.data.description.trim() : "";
  const title = text.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? name;
  const summary = described || text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#") && !line.startsWith("```"))
    .slice(0, 2)
    .join(" ");
  return { name, title, summary, kind: skillKind(name), origin };
}

function listSkillDir(dir: string, origin: SkillMeta["origin"]): SkillMeta[] {
  if (!fs.existsSync(dir)) return [];
  const found: SkillMeta[] = [];
  for (const name of fs.readdirSync(dir).sort()) {
    const file = path.join(dir, name, "SKILL.md");
    if (fs.existsSync(file)) found.push(skillMeta(file, origin));
  }
  return found;
}

export function readSkill(repo: string, name: string, source: "factory" | "repo"): { name: string; source: "factory" | "repo"; markdown: string } | null {
  if (!/^[a-z0-9-]+$/.test(name)) return null;
  const root = source === "repo" ? path.join(repo, ".claude", "skills") : path.join(packageRoot(), "skills");
  const file = path.join(root, name, "SKILL.md");
  if (!fs.existsSync(file)) return null;
  const resolved = fs.realpathSync(file);
  const allowed = fs.realpathSync(root);
  if (resolved !== allowed && !resolved.startsWith(allowed + path.sep)) return null;
  return { name, source, markdown: fs.readFileSync(resolved, "utf8") };
}

function loadWorkflowViews(): UiSnapshot["workflows"] {
  const dir = path.join(packageRoot(), "workflows");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((name) => name.endsWith(".yml")).sort().map((file) => {
    const workflow = parseWorkflow(fs.readFileSync(path.join(dir, file), "utf8"));
    return {
      name: workflow.name,
      file,
      questions: workflow.questions,
      rejects: workflow.rejects,
      steps: workflow.order.map((step) => {
        const spec = workflow.steps[step]!;
        return {
          name: step,
          uses: spec.uses,
          label: spec.label,
          next: spec.next ?? null,
          reject: spec.reject ?? null,
          revise: spec.revise ?? null,
        };
      }),
    };
  });
}

function limitsFor(ticket: Ticket, workflows: UiSnapshot["workflows"]): { questions: number; rejects: number } | null {
  if (!ticket.workflow) return null;
  const found = workflows.find((workflow) => workflow.name === ticket.workflow);
  if (!found) return null;
  return { questions: found.questions, rejects: found.rejects };
}

function presentTicket(ticket: Ticket, workflows: UiSnapshot["workflows"], repo: string): TicketView {
  const paths = ticket.plan?.files?.length ? ticket.plan.files : ticket.paths;
  let reportMarkdown: string | null = null;
  if (ticket.reportPath && fs.existsSync(ticket.reportPath)) reportMarkdown = fs.readFileSync(ticket.reportPath, "utf8");
  return {
    ...ticket,
    commands: commandOffers(ticket.state),
    domainSkillNames: skillNamesFor(paths, repo),
    skillRoutes: routesFor(paths, repo).map((route) => ({ glob: route.glob, skill: route.skill, protected: Boolean(route.protected) })),
    stageSkill: stageSkillFor(ticket.state),
    limits: limitsFor(ticket, workflows),
    reportMarkdown,
    judgeNote: JUDGE_NOTE,
  };
}

function listWorktrees(repo: string): UiSnapshot["worktrees"] {
  if (!fs.existsSync(path.join(repo, ".git"))) return [];
  const result = git(repo, ["worktree", "list", "--porcelain"]);
  if (result.exitCode !== 0) return [];
  const items: UiSnapshot["worktrees"] = [];
  let current: UiSnapshot["worktrees"][number] | null = null;
  const push = (): void => {
    if (current) items.push(current);
    current = null;
  };
  for (const line of result.stdout.split("\n")) {
    if (line.startsWith("worktree ")) {
      push();
      current = { path: line.slice("worktree ".length), head: "", branch: null };
    } else if (current && line.startsWith("HEAD ")) current.head = line.slice("HEAD ".length);
    else if (current && line.startsWith("branch ")) current.branch = line.slice("branch ".length).replace(/^refs\/heads\//, "");
    else if (current && line === "detached") current.branch = null;
    else if (line === "") push();
  }
  push();
  return items;
}

function readPorts(repo: string): Record<string, number> {
  const file = path.join(runnerDir(repo), "ports.json");
  if (!fs.existsSync(file)) return {};
  const table = readJson<Record<string, number>>(file);
  return table && typeof table === "object" ? table : {};
}

function readRoutineState(repo: string): Record<string, string> {
  const file = path.join(runnerDir(repo), "routines.json");
  if (!fs.existsSync(file)) return {};
  return readJson<Record<string, string>>(file);
}

function charterText(repo: string): { source: string; text: string } | null {
  const local = path.join(repo, ".factory", "charter.md");
  if (fs.existsSync(local)) return { source: ".factory/charter.md", text: fs.readFileSync(local, "utf8") };
  const template = path.join(packageRoot(), "template", "charter.md");
  if (fs.existsSync(template)) return { source: "template/charter.md", text: fs.readFileSync(template, "utf8") };
  return null;
}

function bunOnPath(): boolean {
  return (process.env.PATH ?? "").split(path.delimiter).some((dir) => fs.existsSync(path.join(dir, "bun")));
}

function riskView(config: RunnerConfig | null): UiSnapshot["risk"] {
  return {
    autoApproveLowRisk: config?.autoApproveLowRisk ?? true,
    autoMerge: false,
    maxOpenFactoryPrs: config?.maxOpenFactoryPrs ?? 3,
    concurrency: config?.concurrency ?? 3,
    protectedPaths: config?.protectedPaths ?? [...ALWAYS_PROTECTED],
    alwaysProtected: [...ALWAYS_PROTECTED],
    upstreamNote: config?.upstreamNote ?? "",
    rules: RISK_RULES,
  };
}

export function buildSnapshot(repo: string, options: { managedDemo?: boolean } = {}): UiSnapshot {
  const resolved = path.resolve(repo);
  let config: RunnerConfig | null = null;
  let initError: string | null = null;
  try {
    config = loadRunner(resolved);
  } catch (error) {
    initError = error instanceof Error ? error.message : String(error);
  }
  const workflows = loadWorkflowViews();
  const tickets = listTickets(resolved).map((ticket) => presentTicket(ticket, workflows, resolved));
  const lessons = readLessons(resolved);
  const routineState = readRoutineState(resolved);
  const poolLimit = config?.concurrency ?? 3;
  return {
    repo: resolved,
    initialized: config !== null,
    initError,
    managedDemo: Boolean(options.managedDemo),
    pause: readPause(resolved),
    generatedAt: new Date().toISOString(),
    charter: charterText(resolved),
    risk: riskView(config),
    gates: config?.gates ?? [],
    routes: config?.routes ?? {},
    openReview: tickets.filter((ticket) => ticket.state === "pr").length,
    tickets,
    columns: STATUS_COLUMNS.map((state) => ({
      state,
      label: STATE_LABEL[state],
      count: tickets.filter((ticket) => ticket.state === state).length,
    })),
    skills: {
      factory: listSkillDir(path.join(packageRoot(), "skills"), "factory"),
      repo: listSkillDir(path.join(resolved, ".claude", "skills"), "repo"),
    },
    workflows,
    worktrees: listWorktrees(resolved),
    ports: readPorts(resolved),
    pool: { limit: poolLimit, holders: new RunPool(resolved, poolLimit).holders() },
    checklists: loadChecklist(),
    routines: (config?.routines ?? []).map((routine) => ({
      name: routine.name,
      everySeconds: routine.everySeconds,
      action: routine.action,
      lastRun: routineState[routine.name] ?? null,
    })),
    lessons: { markdown: lessons, headings: lessonHeadings(lessons) },
    standards: standardsSnapshot(resolved),
    platform: buildPlatform(resolved),
    health: {
      bun: bunOnPath(),
      nodeModules: fs.existsSync(path.join(resolved, "node_modules")),
      hasIssues: fs.existsSync(path.join(resolved, ".factory", "issues")),
    },
  };
}
