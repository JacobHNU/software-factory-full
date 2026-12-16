This directory is a snapshot of the public repository `learnwithparam/splitbill` at commit `abc970ae8ad4d27342c75609c18857864ed2e16e`.

Two seeded defects are still in the tree:

- `splitCents` drops the remainder, so 1000 cents split three ways sums to 999.
- CSV export prints raw cents instead of a two-decimal amount.

The factory treats this tree as the demo target. It does not change these files on the baseline commit. Fixes land on `factory/issue-*` branches inside a run directory.
