# Factory charter

The runner enforces this file. Wording in a prompt does not.

## Risk tiers

- **low**: docs, tests, or a change in one module that is not protected and does not change an API or a database shape. Auto-approved only when `riskPolicy.autoApproveLowRisk` is true and planner confidence is high.
- **medium**: more than one module, an API route or database column, or a dependency minor/patch bump. Waits for a human `approve`.
- **high**: a dependency major bump, low planner confidence, or any plan that would edit a protected path. A protected path is not approved later — triage refuses it. Other high-risk plans wait for a human.

## Protected paths

A plan that must edit one of these is refused at triage. An agent does not plan or build it.

- `src/auth/**`
- `.factory/**`
- `.claude/**`
- `.agents/**`
- `.github/**`

Exception: a dependency ticket may update a lockfile (`bun.lock`, `package-lock.json`). That exception does not cover source under `src/auth/**`.

## Stop conditions

- If the number of tickets already in review is at least `maxOpenFactoryPrs` (default 3), pickup pauses. Tickets already running continue.
- Verify may send a ticket back to build at most `rejects` times (default 2). The next failed verify parks the ticket as `needs-human`.
- The runner never merges. A human merges.

## Why

Protected paths are the control surface and the permission boundary. An agent that can edit them can lower the bar it is graded against, or ship an authorization change nobody replayed. High-risk and low-confidence plans stay with a person because a green command is not the same as a product decision.
