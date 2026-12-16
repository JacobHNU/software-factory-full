import fs from "node:fs";
import path from "node:path";
import { runnerDir } from "./config.ts";
import { ensureDir, readJson, writeJson } from "./util.ts";

/**
 * Cross-process concurrency cap. The slot list lives in a file guarded by an exclusive directory lock,
 * so two factory processes cannot both pass the limit.
 */
export class RunPool {
  private readonly repo: string;
  private readonly limit: number;
  constructor(repo: string, limit: number) {
    this.repo = repo;
    this.limit = limit;
  }

  private file(): string {
    return path.join(runnerDir(this.repo), "pool.json");
  }

  private lockDir(): string {
    return path.join(runnerDir(this.repo), "pool.lock");
  }

  private withLock<T>(fn: (slots: string[]) => T): T {
    ensureDir(runnerDir(this.repo));
    const lock = this.lockDir();
    for (let attempt = 0; attempt < 200; attempt++) {
      try {
        fs.mkdirSync(lock);
        try {
          const slots = fs.existsSync(this.file()) ? readJson<string[]>(this.file()) : [];
          const result = fn(slots);
          writeJson(this.file(), slots);
          return result;
        } finally {
          fs.rmdirSync(lock);
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
      }
    }
    throw new Error("pool lock timeout");
  }

  tryAcquire(ticketId: string): boolean {
    return this.withLock((slots) => {
      if (slots.includes(ticketId)) return true;
      if (slots.length >= this.limit) return false;
      slots.push(ticketId);
      return true;
    });
  }

  release(ticketId: string): void {
    this.withLock((slots) => {
      const next = slots.filter((id) => id !== ticketId);
      slots.splice(0, slots.length, ...next);
    });
  }

  holders(): string[] {
    const file = this.file();
    if (!fs.existsSync(file)) return [];
    return readJson<string[]>(file);
  }
}
