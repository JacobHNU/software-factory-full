#!/usr/bin/env bash
# PreToolUse entry. Exit 2 blocks the tool call. Exit 0 allows it.
# Fail closed: unreadable input, a missing runtime, or a protected write all exit 2.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="${HOME}/.bun/bin:${PATH}"
if ! command -v node >/dev/null 2>&1; then
  echo "guard-paths: blocked — node is not on PATH, so protected paths cannot be checked" >&2
  exit 2
fi
exec node --experimental-strip-types "$ROOT/src/cli.ts" guard
