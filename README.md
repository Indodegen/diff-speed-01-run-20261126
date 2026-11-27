[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/Indodegen/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/Indodegen/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

# diff-speed-01

A fast drop-in for makefun-diff 1.0.0: `solve.js` returns exactly the patch
makefun-diff 1.0.0 returns for two texts, but faster.

Entry for the [Diff two texts faster](https://make.fun/bounty/diff-speed-01-run-20261126)
bounty on [make.fun](https://make.fun).

## How it works

- Every distinct line is interned once to a small integer id, so the whole
  search compares integers instead of strings.
- Myers's greedy search runs on the interned ids with the same rule as the
  reference (common prefix, then common suffix, then the greedy search from
  the first lines; deletion wins a tie), storing every diagonal's furthest-x
  in one flat `Int32Array` pool so backtracking replays the exact greedy
  choices and rebuilds the same edit script.
- The patch is built from the runs with plain string pushes and one join.

## Layout

- `solve.js` — dependency-free ES module; `run({ old, new })` returns the
  `makefun-diff/1` patch string.
- `main.ts` — the program the harness runs: reads `/input/cases.json`,
  answers each case with `run`, writes `/output/answers.json`.
