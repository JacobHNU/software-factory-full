# Triage

Decide whether this ticket may enter the factory.

1. Restate the failure in one sentence and name the command that shows it.
2. Name the files a fix would edit. Do not list a file merely because the issue mentions it.
3. Compare those files with the charter's protected globs. A hit is a refusal, not a plan.
4. Mark dependency major bumps and low confidence as high risk.

The runner classifies again from the file list. Your label is not the decision.

Script: the runner calls `classifyChange` in `src/charter.ts`. Do not reimplement the globs in prose.
