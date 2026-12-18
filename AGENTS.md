# Factory entry

Read this file, then the one skill the current stage and the changed paths require. Do not load every skill up front.

## Where things are

- `src/charter.ts` — risk tiers, protected paths, who may approve
- `src/pipeline.ts` — ticket loop
- `src/path-guard.ts` — blocks protected writes, including `sed -i` and redirection
- `src/verifier.ts` — runs gates and acceptance commands; its exit codes decide
- `workflows/` — bug, docs, and protected-refusal
- `skills/` — stage skills and domain skills
- `template/checklists/stages.json` — items required before a stage can advance
- `template/checklists/engineering-review.json` — 12-dimension review checklist
- `src/guardrails/` — static redlines (`factory guardrails-check`)

## Stop

- Do not edit protected paths (`src/auth/**`, `.factory/**`, `.claude/**`, `.agents/**`, `.github/**`).
- Do not merge, force-push, or reset `--hard`.
- Do not treat a green unit-test run as proof of a money or export bug. Run the domain script.
- Do not raise `autoMerge`. This factory does not merge.

## Demo target

`examples/splitbill` is public splitbill at `abc970a`, with the cent-split bug and the raw-cents CSV bug still in place.
