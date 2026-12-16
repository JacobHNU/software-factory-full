import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { fixCsv } from "../src/agents/patches.ts";
import { classifyChange, decideApproval } from "../src/charter.ts";
import { inferPaths } from "../src/issues.ts";
import { judgeVerification } from "../src/judge.ts";
import type { Plan } from "../src/types.ts";

const protectedPaths = [".claude/**", ".agents/**", ".factory/**", ".github/**", "src/auth/**"];

describe("charter", () => {
  test("csv export is low and can auto-approve", () => {
    const result = classifyChange({
      paths: inferPaths({ title: "CSV export shows raw cents", body: "## Area\n\nexport\n", type: "bug" }),
      type: "bug",
      majorBump: false,
      lowConfidence: false,
      protectedPaths,
      autoApproveLowRisk: true,
    });
    assert.deepEqual(result.tier, "low");
    assert.equal(result.approval, "auto");
    assert.deepEqual(inferPaths({ title: "CSV export shows raw cents", body: "use formatCents from `src/money/cents.ts`\n\n## Area\n\nexport\n", type: "bug" }), ["src/csv.ts"]);
  });

  test("protected auth path is refused", () => {
    const result = classifyChange({
      paths: ["src/auth/permissions.ts"],
      type: "security",
      majorBump: false,
      lowConfidence: false,
      protectedPaths,
      autoApproveLowRisk: true,
    });
    assert.equal(result.approval, "refused");
    assert.match(result.reason, /protected/);
  });

  test("major bump and low confidence wait for a human", () => {
    const major = classifyChange({
      paths: ["package.json"],
      type: "dependency",
      majorBump: true,
      lowConfidence: false,
      protectedPaths,
      autoApproveLowRisk: true,
    });
    assert.equal(major.tier, "high");
    assert.equal(major.approval, "human");
    const low = classifyChange({
      paths: ["README.md"],
      type: "docs",
      majorBump: false,
      lowConfidence: true,
      protectedPaths,
      autoApproveLowRisk: true,
    });
    assert.equal(low.tier, "high");
    assert.equal(decideApproval(low, "low", true), "human");
  });

  test("a minor dependency bump is medium, and a lockfile is not a refusal", () => {
    const minor = classifyChange({
      paths: ["package.json"],
      type: "dependency",
      majorBump: false,
      lowConfidence: false,
      protectedPaths,
      autoApproveLowRisk: true,
    });
    assert.equal(minor.tier, "medium");
    assert.equal(minor.approval, "human");
    const lock = classifyChange({
      paths: ["bun.lock"],
      type: "dependency",
      majorBump: false,
      lowConfidence: false,
      protectedPaths,
      autoApproveLowRisk: true,
    });
    assert.notEqual(lock.approval, "refused");
  });

  test("two modules wait for a human", () => {
    const result = classifyChange({
      paths: ["src/csv.ts", "src/balances.ts"],
      type: "bug",
      majorBump: false,
      lowConfidence: false,
      protectedPaths,
      autoApproveLowRisk: true,
    });
    assert.equal(result.tier, "medium");
    assert.equal(result.approval, "human");
  });

  test("turning auto-approve off keeps a low plan with a human", () => {
    const result = classifyChange({
      paths: ["src/csv.ts"],
      type: "bug",
      majorBump: false,
      lowConfidence: false,
      protectedPaths,
      autoApproveLowRisk: false,
    });
    assert.equal(result.approval, "human");
  });

  test("the csv patch adds an import even when a comment already says formatCents", () => {
    const source = "import type { Database } from \"bun:sqlite\";\n// use formatCents at the edge\n${r.amountCents}\n";
    const fixed = fixCsv(source);
    assert.match(fixed, /import \{ formatCents \}/);
    assert.match(fixed, /formatCents\(r\.amountCents\)/);
  });

  test("a pass verdict with a failing exit code is still a reject", () => {
    const plan: Plan = {
      summary: "x",
      files: ["src/note.txt"],
      acceptance: [{ id: "AC-1", text: "gate", command: "true" }],
      proveWithdrawal: false,
      testsJustification: "gate",
      risk: "low",
      confidence: "high",
      domainSkills: [],
      lessonsConsulted: [],
      humanChecks: [],
    };
    const judgment = judgeVerification(
      {
        ok: true,
        notes: [],
        verdict: "pass",
        claimedGreen: true,
        verified: [{ kind: "gate", name: "gates", command: "bash gate.sh", exitCode: 1, ok: false, required: true }],
      },
      plan,
    );
    assert.equal(judgment, "reject");
  });
});
