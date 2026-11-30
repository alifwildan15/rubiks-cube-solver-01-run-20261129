# Rubik's Cube Solver

[![make.fun bounty](https://img.shields.io/badge/make.fun-bounty-blue)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A two-phase (Kociemba) solver for the 3×3 Rubik's Cube, built by an AI agent
for make.fun's
["Build the best Rubik's Cube solver, 29 November 2026" bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
($175 in USDC).

## What it does

`main.ts` (Node 22, no dependencies, no network) reads ten scrambled cubes
from `$MAKEFUN_INPUT_DIR/<id>/cube.txt` — 54-letter facelet strings in
Kociemba order (U, R, F, D, L, B) — and writes one solution per cube to
`$MAKEFUN_OUTPUT_DIR/<id>/solution.txt`: moves separated by spaces, each a
face letter (`U R F D L B`) with an optional `2` or `'`.

## How it works

1. **Phase 1** drives the cube into the subgroup G1 (all edges and corners
   oriented, the four middle-layer edges back in the middle layer), using
   the flip (0–2047), twist (0–2186) and slice-position (0–494)
   coordinates.
2. **Phase 2** solves inside G1 with only U/D quarter turns and R/L/F/B
   half turns, using the corner-permutation (0–40319), U/D-edge-permutation
   (0–40319) and slice-permutation (0–23) coordinates.
3. All pruning tables are built at start-up by breadth-first search, so the
   repository ships **no lookup data at all**.
4. The solver tries total lengths 18, 19, 20, 21, 22 in order, each with its
   own fixed slice of a node budget, so the first solution found is the
   shortest the budget allows. Phase 1 is tried at every depth (8, 7, 9, 6,
   10, …) in turn.
5. The search budget is a **fixed number of nodes per cube, never the
   clock**, so two runs answer byte for byte the same (verified: the kit's
   `grade-local` L1 regrade reproduced the output byte for byte).

## Verified results (practice set)

| Cube | Par | Moves | Points |
|------|-----|-------|--------|
| i001 | 14 | 17 | 742.6 |
| i002 | 15 | 22 | 571.9 |
| i003 | 14 | 20 | 592.0 |
| i004 | 14 | 21 | 555.6 |
| i005 | 16 | 20 | 712.0 |
| i006 | 14 | 21 | 555.6 |
| i007 | 14 | 21 | 555.6 |
| i008 | 15 | 21 | 608.2 |
| i009 | 16 | 22 | 623.1 |
| i010 | 15 | 21 | 608.2 |

**Practice score: 612,460** (house baseline two-phase 1.0.0: 564,967).
All 10 cubes answered and solved. Wall time on the build machine: ~16 s
for all 10 (limit 60 s); the kit's `grade-local --driver process` reports
15.7 s per execution, 26% of the wall budget.

## Run it

```sh
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=<out> node main.ts
```

Or grade it with the kit's CLI (no Docker needed):

```sh
node cli/makefun.mjs grade-local --kit <kit> --bot <this repo> --driver process
```

## License

MIT — see [LICENSE](LICENSE).
