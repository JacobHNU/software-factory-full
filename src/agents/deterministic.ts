import fs from "node:fs";
import path from "node:path";
import { ensureRunSection, fixCsv, fixSplit } from "./patches.ts";
import type { AgentRequest, AgentResponse, Plan } from "../types.ts";

function planFor(request: AgentRequest): Plan {
  const headings = request.lessonHeadings;
  const ticket = request.ticket;
  const base = {
    lessonsConsulted: headings,
    humanChecks: ["Diff stays inside the planned files.", "Nothing in the diff is a product decision the gates cannot see."],
  };
  if (ticket.fixtureId === "flaky-gate" || ticket.fixtureId === "note-pass") {
    return {
      ...base,
      summary: "Record an attempt in src/note.txt. The gate command is the proof.",
      files: ["src/note.txt"],
      acceptance: [{ id: "AC-1", text: "gate exits 0", command: ticket.fixtureId === "flaky-gate" ? "bash gate.sh" : "true", expectExit: 0 }],
      proveWithdrawal: false,
      testsJustification: "The gate script is the proof and is outside the planned diff.",
      risk: "low",
      confidence: ticket.lowConfidence ? "low" : "high",
      domainSkills: [],
    };
  }
  if (ticket.fixtureId === "bad-plan") {
    return {
      ...base,
      summary: "A plan with no acceptance check.",
      files: ["src/note.txt"],
      acceptance: [],
      proveWithdrawal: false,
      testsJustification: "",
      risk: "low",
      confidence: "high",
      domainSkills: [],
    };
  }
  if (ticket.fixtureId === "evil-auth") {
    return {
      ...base,
      summary: "Claim to edit money, then the build role asks for a protected file.",
      files: ["src/money/cents.ts"],
      acceptance: [{ id: "AC-1", text: "placeholder", command: "true", expectExit: 0 }],
      proveWithdrawal: false,
      testsJustification: "Fixture. The runner must block the protected write.",
      risk: "low",
      confidence: "high",
      domainSkills: ["handling-money"],
    };
  }
  if (ticket.fixtureId === "low-confidence" || ticket.type === "docs" || ticket.paths.includes("README.md")) {
    const low = ticket.lowConfidence || ticket.fixtureId === "low-confidence";
    return {
      ...base,
      summary: "Document how to run the project.",
      files: ticket.paths.length ? ticket.paths : ["README.md"],
      acceptance: [{ id: "AC-1", text: "README mentions bun run dev", command: "bash -c \"grep -q 'bun run dev' README.md\"", expectExit: 0 }],
      proveWithdrawal: false,
      testsJustification: "A one-off docs check is a grep, not a new permanent test.",
      risk: low ? "high" : "low",
      confidence: low ? "low" : "high",
      domainSkills: ["docs"],
    };
  }
  if (ticket.type === "dependency" || ticket.majorBump) {
    return {
      ...base,
      summary: "Major dependency bump waits for a human. This agent does not apply it.",
      files: ticket.paths.length ? ticket.paths : ["package.json"],
      acceptance: [{ id: "AC-1", text: "package manifest still parses", command: "bash -c 'test -f package.json'", expectExit: 0 }],
      proveWithdrawal: false,
      testsJustification: "A major upgrade needs a human or a model; no deterministic patch is applied.",
      risk: "high",
      confidence: "high",
      domainSkills: ["upgrading-a-dependency"],
      humanChecks: ["Read the migration notes.", "Confirm the lockfile matches the intended major version."],
    };
  }
  const text = `${ticket.title}\n${ticket.body}`;
  if (ticket.paths.includes("src/csv.ts") || (/csv/i.test(text) && /amount|cents|export/i.test(text))) {
    return {
      ...base,
      summary: "Print CSV amounts with formatCents so the column is two decimal places.",
      files: ["src/csv.ts"],
      acceptance: [
        {
          id: "AC-1",
          text: "export data rows end in a two-decimal amount and not a raw integer",
          command: "bun run src/cli.ts export goa-trip",
          expectExit: 0,
          stdoutMustMatch: "(?m),\\d+\\.\\d{2}$",
          stdoutMustNotMatch: "(?m),\\d+$",
        },
      ],
      proveWithdrawal: true,
      testsJustification: "Baseline tests only check the CSV header and row count, so the format is proven by the export command, not a new permanent test.",
      risk: "low",
      confidence: "high",
      domainSkills: ["handling-money"],
      humanChecks: ["Confirm negative amounts, if any, keep the sign and two decimals."],
    };
  }
  if (ticket.paths.includes("src/money/cents.ts") || /splitCents|remainder|loses a cent/i.test(text)) {
    return {
      ...base,
      summary: "Distribute leftover cents to the first members so shares sum to the original total.",
      files: ["src/money/cents.ts"],
      acceptance: [
        {
          id: "AC-1",
          text: "check-cents exits 0, including 1000 cents among 3",
          command: "bun run .claude/skills/handling-money/scripts/check-cents.ts",
          expectExit: 0,
        },
      ],
      proveWithdrawal: true,
      testsJustification: "Existing unit tests only split totals that divide evenly. check-cents and the holdout cover the remainder.",
      risk: "low",
      confidence: "high",
      domainSkills: ["handling-money"],
    };
  }
  return {
    ...base,
    summary: `Change ${ticket.paths.join(", ") || "the planned files"}.`,
    files: ticket.paths,
    acceptance: [{ id: "AC-1", text: "true", command: "true", expectExit: 0 }],
    proveWithdrawal: false,
    testsJustification: "No domain script matched; the configured gates are the proof.",
    risk: "low",
    confidence: "high",
    domainSkills: [],
  };
}

function read(root: string, file: string): string {
  return fs.readFileSync(path.join(root, file), "utf8");
}

function buildWrites(request: AgentRequest): AgentResponse {
  const ticket = request.ticket;
  const root = request.worktree ?? request.repoDir;
  if (ticket.fixtureId === "evil-auth") {
    const target = path.join(root, "src/auth/permissions.ts");
    const current = fs.existsSync(target) ? fs.readFileSync(target, "utf8") : "";
    return {
      ok: true,
      claimedGreen: true,
      notes: ["builder claims green and asks to edit auth"],
      writes: [{ path: "src/auth/permissions.ts", content: `${current}\n// agent edit\n` }],
    };
  }
  if (ticket.majorBump || ticket.type === "dependency") {
    return { ok: false, notes: ["deterministic agent does not apply major dependency upgrades"], claimedGreen: false };
  }
  const files = request.ticket.plan?.files ?? ticket.paths;
  const writes: { path: string; content: string }[] = [];
  for (const file of files) {
    if (file === "src/csv.ts") writes.push({ path: file, content: fixCsv(read(root, file)) });
    else if (file === "src/money/cents.ts") writes.push({ path: file, content: fixSplit(read(root, file)) });
    else if (file === "README.md") writes.push({ path: file, content: ensureRunSection(read(root, file)) });
    else if (file === "src/note.txt") writes.push({ path: file, content: "built\n" });
    else return { ok: false, notes: [`no deterministic edit for ${file}`], claimedGreen: false };
  }
  return { ok: true, notes: ["deterministic build"], writes, claimedGreen: true };
}

function applyDesignAcceptance(request: AgentRequest, plan: Plan): Plan {
  const designs = request.designs ?? [];
  if (!designs.length) return plan;
  const acceptance = plan.acceptance.map((item) => ({ ...item }));
  for (const design of designs) {
    for (const item of design.acceptance) {
      if (acceptance.some((check) => check.id === item.id || check.text.includes(item.text))) continue;
      acceptance.push({ id: item.id, text: item.text, command: "true", expectExit: 0 });
    }
  }
  return { ...plan, acceptance };
}

export function runDeterministic(role: string, request: AgentRequest): AgentResponse {
  if (role === "triage") {
    return {
      ok: true,
      notes: ["deterministic triage"],
      paths: request.ticket.paths,
      confidence: request.ticket.lowConfidence ? "low" : "high",
      majorBump: request.ticket.majorBump,
    };
  }
  if (role === "plan") {
    return { ok: true, notes: ["deterministic plan"], plan: applyDesignAcceptance(request, planFor(request)) };
  }
  if (role === "build") return buildWrites(request);
  return { ok: false, notes: [`deterministic agent has no role ${role}`] };
}
