import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { choosePort, fnv1a, preferredPort, rememberPort } from "../src/ports.ts";
import { RunPool } from "../src/pool.ts";
import { packageRoot } from "../src/root.ts";
import { tempDir } from "./helpers.ts";

describe("ports and pool", () => {
  test("the port is a stable FNV value, not a per-process hash", () => {
    const id = "issue-02";
    assert.equal(preferredPort(id), 4000 + (fnv1a(id) % 1000));
    assert.equal(choosePort("b", new Set([preferredPort("b")])), 4000 + ((fnv1a("b") + 1) % 1000));
    const script = path.join(tempDir("port-script-"), "port.ts");
    fs.writeFileSync(
      script,
      `import { preferredPort } from ${JSON.stringify(path.join(packageRoot(), "src/ports.ts"))};\nconsole.log(preferredPort(process.argv[2]));\n`,
    );
    const once = spawnSync(process.execPath, ["--experimental-strip-types", script, id], { encoding: "utf8" });
    const twice = spawnSync(process.execPath, ["--experimental-strip-types", script, id], { encoding: "utf8" });
    assert.equal(once.status, 0, once.stderr);
    assert.equal(once.stdout.trim(), twice.stdout.trim());
    assert.equal(Number(once.stdout.trim()), preferredPort(id));
    const repo = tempDir("ports-");
    fs.mkdirSync(path.join(repo, ".factory-runner"), { recursive: true });
    const first = rememberPort(repo, "a");
    const again = rememberPort(repo, "a");
    const other = rememberPort(repo, "b");
    assert.equal(first, again);
    assert.notEqual(first, other);
  });

  test("the pool limit holds across processes", () => {
    const repo = tempDir("pool-");
    fs.mkdirSync(repo, { recursive: true });
    const pool = new RunPool(repo, 1);
    assert.equal(pool.tryAcquire("holder"), true);
    assert.equal(pool.tryAcquire("other"), false);
    const script = path.join(repo, "acquire.ts");
    fs.writeFileSync(
      script,
      `import { RunPool } from ${JSON.stringify(path.join(packageRoot(), "src/pool.ts"))};\nconst pool = new RunPool(process.argv[2]!, 1);\nconsole.log(pool.tryAcquire(process.argv[3]!) ? "yes" : "no");\n`,
    );
    const denied = spawnSync(process.execPath, ["--experimental-strip-types", script, repo, "child"], { encoding: "utf8" });
    assert.equal(denied.stdout.trim(), "no", denied.stderr);
    pool.release("holder");
    const allowed = spawnSync(process.execPath, ["--experimental-strip-types", script, repo, "child"], { encoding: "utf8" });
    assert.equal(allowed.stdout.trim(), "yes", allowed.stderr);
  });
});
