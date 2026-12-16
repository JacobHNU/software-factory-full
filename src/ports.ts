import fs from "node:fs";
import path from "node:path";
import { runnerDir } from "./config.ts";
import { ensureDir, readJson, writeJson } from "./util.ts";

/**
 * FNV-1a, 32-bit. Stable across processes.
 * Python's hash() is not: CPython randomizes it per process unless PYTHONHASHSEED is fixed.
 * A port derived from hash() would change every time a new factory process started.
 */
export function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function preferredPort(ticketId: string): number {
  return 4000 + (fnv1a(ticketId) % 1000);
}

export function choosePort(ticketId: string, used: ReadonlySet<number>): number {
  const start = fnv1a(ticketId);
  for (let offset = 0; offset < 1000; offset++) {
    const port = 4000 + ((start + offset) % 1000);
    if (!used.has(port)) return port;
  }
  throw new Error(`no free port for ${ticketId}`);
}

function withLock(dir: string, fn: () => void): void {
  ensureDir(dir);
  const lock = path.join(dir, "ports.lock");
  for (let attempt = 0; attempt < 200; attempt++) {
    try {
      fs.mkdirSync(lock);
      try {
        fn();
      } finally {
        fs.rmdirSync(lock);
      }
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }
  throw new Error("port lock timeout");
}

/** Same ticket id always receives the same port, recorded in ports.json so later processes agree. */
export function rememberPort(repo: string, ticketId: string): number {
  const dir = runnerDir(repo);
  const file = path.join(dir, "ports.json");
  let assigned = 0;
  withLock(dir, () => {
    const table = fs.existsSync(file) ? readJson<Record<string, number>>(file) : {};
    const existing = table[ticketId];
    if (typeof existing === "number") {
      assigned = existing;
      return;
    }
    const used = new Set(Object.values(table));
    assigned = choosePort(ticketId, used);
    table[ticketId] = assigned;
    writeJson(file, table);
  });
  return assigned;
}

export function writePortFile(worktree: string, port: number): void {
  fs.writeFileSync(path.join(worktree, ".factory-port"), `${port}\n`);
}
