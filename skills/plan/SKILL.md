# Plan

Write a plan another process can reject.

- List every file the build will touch.
- Give each acceptance check an id and a command the verifier can run.
- Say how tests will notice a regression. A command that stays green after the fix is withdrawn is not a check.
- Read `memory/lessons.md` (the runner passes the headings) and name the ones you used.
- Do not grade the eventual diff. You are not the verifier.

A separate critic process reads this plan. It checks protected paths, the command allow-list, acceptance commands, and whether the risk is lower than the charter's.
