# Build

Change only the files named in the plan.

- Apply the domain skill for those paths before editing.
- Do not edit protected paths, holdout tests, or factory config.
- Do not claim the work is green. The verifier runs the commands.
- If the change is a major dependency bump, stop and leave it for a human. Do not guess a migration.

Writes go back to the runner. The path guard inspects them before they touch disk. A later diff check catches writes the guard did not see, including `sed -i` done outside the tool channel.
