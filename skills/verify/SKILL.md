# Verify

You did not write the change. Do not trust the builder's green claim.

1. Run the configured gates. Read their exit codes and the `FACTORY_GATES:` summary.
2. Run each acceptance command. Match stdout only when the plan named a pattern.
3. When the plan says `proveWithdrawal`, restore the base version of the implementation files, run the acceptance commands again, and require them to fail. Then restore the fix.
4. Run holdout tests from outside the worktree when the change touches money splitting.

A failed gate or a check that still passes after withdrawal sends the ticket back to build. After the workflow's reject limit, the runner parks it as `needs-human`.
