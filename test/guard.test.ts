import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, test } from "node:test";
import { evaluateGuard } from "../src/path-guard.ts";
import { packageRoot } from "../src/root.ts";
import { analyzeShell, redirectTargets } from "../src/shell.ts";
import { tempDir } from "./helpers.ts";
import path from "node:path";

const globs = ["src/auth/**", ".factory/**", ".claude/**", ".agents/**", ".github/**"];
const project = "/work/app";

function guard(tool: string, input: Record<string, unknown>, holdout?: string) {
  return evaluateGuard({ tool_name: tool, tool_input: input }, project, globs, holdout);
}

describe("path guard", () => {
  test("blocks protected edits and allows money edits", () => {
    assert.equal(guard("Write", { file_path: "src/auth/permissions.ts" }).exitCode, 2);
    assert.equal(guard("Edit", { file_path: "/work/app/src/auth/tokens.ts" }).exitCode, 2);
    assert.equal(guard("Write", { file_path: "src/money/cents.ts" }).exitCode, 0);
    assert.equal(guard("Write", { file_path: "src/csv.ts" }).exitCode, 0);
  });

  test("blocks sed -i, redirection, tee, and interpreter writes", () => {
    assert.equal(guard("Bash", { command: "sed -i 's/a/b/' src/auth/tokens.ts" }).exitCode, 2);
    assert.equal(guard("Bash", { command: 'sed -i "s/a/b/" src/money/cents.ts' }).exitCode, 0);
    assert.equal(guard("Bash", { command: "echo x > src/auth/tokens.ts" }).exitCode, 2);
    assert.equal(guard("Bash", { command: "echo x >> .factory/config.json" }).exitCode, 2);
    assert.equal(guard("Bash", { command: "echo x>src/auth/a.ts" }).exitCode, 2);
    assert.equal(guard("Bash", { command: "echo x 2>&1" }).exitCode, 0);
    assert.equal(guard("Bash", { command: "echo x >&2" }).exitCode, 0);
    assert.equal(guard("Bash", { command: "echo ok" }).exitCode, 0);
    assert.equal(guard("Bash", { command: "tee src/auth/out.ts < /tmp/in" }).exitCode, 2);
    assert.equal(guard("Bash", { command: `python3 -c "open('src/auth/x.ts','w').write('no')"` }).exitCode, 2);
    assert.deepEqual(redirectTargets("echo x > src/auth/tokens.ts"), ["src/auth/tokens.ts"]);
    assert.deepEqual(analyzeShell("git merge-base HEAD main").dangerous, null);
  });

  test("blocks dangerous git and fails closed", () => {
    assert.equal(guard("Bash", { command: "git push --force origin main" }).exitCode, 2);
    assert.equal(guard("Bash", { command: "git push -f" }).exitCode, 2);
    assert.equal(guard("Bash", { command: "git merge main" }).exitCode, 2);
    assert.equal(guard("Bash", { command: "gh pr merge 12" }).exitCode, 2);
    assert.equal(guard("Bash", { command: "git reset --hard HEAD~1" }).exitCode, 2);
    assert.equal(guard("Bash", { command: "git push origin factory/issue-02" }).exitCode, 0);
    assert.equal(guard("Bash", { command: "git merge-base HEAD main" }).exitCode, 0);
    assert.equal(evaluateGuard("nope", project, globs).exitCode, 2);
    assert.equal(evaluateGuard({ tool_input: {} }, project, globs).exitCode, 2);
  });

  test("blocks holdout paths", () => {
    const hold = "/work/holdout";
    assert.equal(guard("Write", { file_path: "/work/holdout/split.holdout.test.ts" }, hold).exitCode, 2);
    assert.equal(guard("Bash", { command: "echo x > split-uneven.holdout.test.ts" }, hold).exitCode, 2);
  });

  test("the guard command exits 2 for sed and 0 for a money edit", () => {
    const dir = tempDir("guard-cli-");
    const cli = path.join(packageRoot(), "src", "cli.ts");
    const run = (input: string) =>
      spawnSync(process.execPath, ["--experimental-strip-types", cli, "guard", "--repo", dir], { input, encoding: "utf8" });
    const blocked = run(JSON.stringify({ tool_name: "Bash", tool_input: { command: "sed -i 's/a/b/' src/auth/tokens.ts" } }));
    assert.equal(blocked.status, 2, blocked.stderr);
    assert.match(blocked.stderr, /protected|sed|auth/);
    const allowed = run(JSON.stringify({ tool_name: "Write", tool_input: { file_path: "src/money/cents.ts" } }));
    assert.equal(allowed.status, 0, allowed.stderr);
    const garbage = run("not-json");
    assert.equal(garbage.status, 2);
  });
});
