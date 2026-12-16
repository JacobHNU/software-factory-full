import path from "node:path";

export interface ScannedCommand {
  argv: string[];
  redirects: string[];
}

/** Split a shell script into simple commands. Quotes suppress separators. */
export function splitSimple(command: string): string[] {
  const parts: string[] = [];
  let cur = "";
  let quote: string | null = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (quote) {
      cur += c;
      if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      cur += c;
      continue;
    }
    if (c === "\n" || c === ";") {
      parts.push(cur);
      cur = "";
      continue;
    }
    if ((c === "&" && command[i + 1] === "&") || (c === "|" && command[i + 1] === "|")) {
      parts.push(cur);
      cur = "";
      i++;
      continue;
    }
    if (c === "|") {
      parts.push(cur);
      cur = "";
      continue;
    }
    cur += c;
  }
  if (cur.trim()) parts.push(cur);
  return parts.map((s) => s.trim()).filter(Boolean);
}

/**
 * Tokenize one simple command the way the path guard needs:
 * redirections become file targets, words become argv.
 * A `>` ends the current word. A word that is only digits is an fd, not an argument.
 * `>&1` and `>&-` are fd copies and produce no file target.
 */
export function scanSimple(command: string): ScannedCommand {
  const argv: string[] = [];
  const redirects: string[] = [];
  let i = 0;
  let cur = "";
  let quote: string | null = null;

  const flushWord = (): void => {
    if (cur.length) {
      argv.push(cur);
      cur = "";
    }
  };

  while (i < command.length) {
    const c = command[i]!;
    if (quote) {
      if (c === quote) quote = null;
      else cur += c;
      i++;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      i++;
      continue;
    }
    if (c === "\\") {
      if (command[i + 1]) cur += command[i + 1];
      i += 2;
      continue;
    }
    if (c === " " || c === "\t" || c === "\n") {
      flushWord();
      i++;
      continue;
    }
    if (c === ">" || (c === "&" && command[i + 1] === ">")) {
      if (/^\d+$/.test(cur)) cur = "";
      else flushWord();
      if (c === "&") i++;
      i++;
      if (command[i] === ">") i++;
      if (command[i] === "&") {
        i++;
        if (command[i] === "-") i++;
        else while (/\d/.test(command[i] ?? "")) i++;
        continue;
      }
      if (command[i] === "|") i++;
      while (command[i] === " " || command[i] === "\t") i++;
      let target = "";
      if (command[i] === "'" || command[i] === '"') {
        const q = command[i]!;
        i++;
        while (i < command.length && command[i] !== q) {
          target += command[i];
          i++;
        }
        if (command[i] === q) i++;
      } else {
        while (i < command.length && !/[\s;&|<>]/.test(command[i]!)) {
          target += command[i];
          i++;
        }
      }
      if (target && target !== "&" && target !== "-" && !/^\d+$/.test(target)) redirects.push(target);
      continue;
    }
    cur += c;
    i++;
  }
  flushWord();
  return { argv, redirects };
}

export function redirectTargets(command: string): string[] {
  return splitSimple(command).flatMap((part) => scanSimple(part).redirects);
}

function flagIsInPlace(bin: string, arg: string): boolean {
  if (bin === "sed") return arg === "-i" || arg === "--in-place" || arg.startsWith("--in-place=") || /^-i./.test(arg);
  if (bin === "perl") return arg === "-i" || /^-i(\.|$)/.test(arg) || /^-[A-Za-z]*i[A-Za-z]*$/.test(arg);
  if (bin === "ruby") return arg === "-i" || arg.startsWith("-i");
  return false;
}

/** Files an in-place sed/perl/ruby edit would rewrite. */
export function inplaceTargets(argv: string[]): string[] {
  if (!argv.length) return [];
  const bin = path.basename(argv[0]!);
  if (!["sed", "perl", "ruby"].includes(bin)) return [];
  let inplace = false;
  let sawExpression = false;
  const positional: string[] = [];
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if ((bin === "sed" && (arg === "-e" || arg === "-f")) || (bin === "perl" && (arg === "-e" || arg === "-E"))) {
      sawExpression = true;
      i++;
      continue;
    }
    if (flagIsInPlace(bin, arg)) {
      inplace = true;
      continue;
    }
    if (arg.startsWith("-")) continue;
    positional.push(arg);
  }
  if (!inplace) return [];
  if (bin === "sed" && !sawExpression) return positional.slice(1);
  return positional;
}

const COPY_BINS = new Set(["cp", "mv", "ln", "install"]);
const EVAL_BINS = new Set(["python", "python3", "node", "bun", "ruby", "perl", "deno"]);

export interface ShellWrite {
  dangerous: string | null;
  writes: string[];
  dynamic: boolean;
}

export function analyzeSimple(command: string): ShellWrite {
  const { argv, redirects } = scanSimple(command);
  const writes = [...redirects];
  let dangerous: string | null = null;
  let dynamic = false;
  if (!argv.length) return { dangerous, writes, dynamic };

  const bin = path.basename(argv[0]!);
  writes.push(...inplaceTargets(argv));

  if (bin === "tee") {
    for (let i = 1; i < argv.length; i++) {
      const arg = argv[i]!;
      if (arg === "--") {
        writes.push(...argv.slice(i + 1));
        break;
      }
      if (arg === "-a" || arg === "--append") continue;
      if (arg.startsWith("-")) continue;
      writes.push(arg);
    }
  }

  if (COPY_BINS.has(bin)) {
    let dest: string | null = null;
    const positional: string[] = [];
    for (let i = 1; i < argv.length; i++) {
      const arg = argv[i]!;
      if (arg === "-t" || arg === "--target-directory") {
        dest = argv[i + 1] ?? null;
        i++;
        continue;
      }
      if (arg.startsWith("--target-directory=")) {
        dest = arg.slice("--target-directory=".length);
        continue;
      }
      if (arg.startsWith("-")) continue;
      positional.push(arg);
    }
    if (!dest && positional.length >= 2) dest = positional[positional.length - 1] ?? null;
    if (dest) writes.push(dest);
  }

  if (bin === "rm" || bin === "truncate") {
    for (const arg of argv.slice(1)) {
      if (!arg.startsWith("-")) writes.push(arg);
    }
  }

  for (const arg of argv) {
    if (arg.startsWith("of=")) writes.push(arg.slice(3));
  }

  if (EVAL_BINS.has(bin) && argv.some((arg) => arg === "-e" || arg === "-c" || arg === "--eval" || arg === "-E")) {
    dynamic = true;
  }

  const gitAt = argv.findIndex((t) => t === "git" || t.endsWith("/git"));
  if (gitAt >= 0) {
    let j = gitAt + 1;
    let sub: string | null = null;
    while (j < argv.length) {
      const token = argv[j]!;
      if (token === "--") {
        j++;
        break;
      }
      if (token === "-C" || token === "-c" || token === "--git-dir" || token === "--work-tree") {
        j += 2;
        continue;
      }
      if (token.startsWith("-")) {
        j++;
        continue;
      }
      sub = token;
      break;
    }
    const rest = argv.slice(gitAt);
    if (sub === "push" && rest.some((t) => t === "-f" || t === "--force" || t === "--force-with-lease" || t.startsWith("--force="))) {
      dangerous = "git push --force";
    } else if (sub === "merge") {
      dangerous = "git merge";
    } else if (sub === "reset" && rest.includes("--hard")) {
      dangerous = "git reset --hard";
    }
  }

  const ghAt = argv.findIndex((t) => t === "gh" || t.endsWith("/gh"));
  if (ghAt >= 0) {
    const rest = argv.slice(ghAt + 1).filter((t) => !t.startsWith("-"));
    if (rest[0] === "pr" && rest[1] === "merge") dangerous = "gh pr merge";
  }

  return { dangerous, writes, dynamic };
}

export function analyzeShell(script: string): ShellWrite {
  const dangerous: string[] = [];
  const writes: string[] = [];
  let dynamic = false;
  for (const part of splitSimple(script)) {
    const one = analyzeSimple(part);
    if (one.dangerous) dangerous.push(one.dangerous);
    writes.push(...one.writes);
    dynamic = dynamic || one.dynamic;
  }
  return { dangerous: dangerous[0] ?? null, writes, dynamic };
}
