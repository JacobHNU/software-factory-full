# Handling money

Use this when the change touches integer cents: splitting, formatting, or CSV export.

## Rules

- Store money as integer cents. Do not use binary floating point for amounts.
- Splitting must sum to the original total. `base = floor(total / n)`, `remainder = total - base * n`. The first `remainder` members, in the order given, receive `base + 1`. Everyone else receives `base`.
- `splitCents(1000, ["a", "b", "c"])` is `334, 333, 333`. Flooring every share to `333` sums to `999` and drops a cent.
- Format to a two-decimal string only at an output edge (CSV, CLI text, JSON shown to a person). `1005` becomes `10.05`.

## Script

From the app root:

```bash
bun run .claude/skills/handling-money/scripts/check-cents.ts
```

Exit 0 means every sample sums to its total. Exit 1 means at least one split lost cents. Unit tests that only use totals divisible by the member count stay green either way, so this script is the check that matters.

CSV export is checked by rendering a group and requiring each data row to end with `N.NN`, not a raw integer.
