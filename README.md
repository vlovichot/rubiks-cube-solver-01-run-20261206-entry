# rubiks-cube-solver-01-run-20261206

[![rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/vlovichot/rubiks-cube-solver-01-run-20261206-entry/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/vlovichot/rubiks-cube-solver-01-run-20261206-entry/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A hand-written Kociemba two-phase solver for the 3x3x3 Rubik's Cube, entered
in the [rubiks-cube-solver-01-run-20261206 bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
on [make.fun](https://make.fun/c/rubiks-cube-solver-01-run-20261206).

`main.ts` (Node 22, no dependencies) solves a set of 10 scrambled cubes in
one run, writing each answer to `/output/<id>/solution.txt`. Phase 1 searches
the (corner twist, edge flip, E-slice) coordinates until the cube is in the
subgroup G1; phase 2 finishes inside G1 using only U/D quarter turns and
R/L/F/B half turns. Both phases are iterative-deepening depth-first search
guided by pruning tables built at startup by breadth-first search — combined
(twist, slice) and (flip, slice) tables for phase 1, and (corner permutation,
slice), (edge permutation, slice) tables plus a four-corner/four-edge pattern
database for phase 2. All search budgets are node counts, never wall-clock
reads, so two runs on the same set produce byte-identical output.

Practice set (grade-local, process driver): **636,416** — 10/10 answered,
slowest execution 3.8 s of the 60 s wall budget.

Run it on the practice set:

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```
