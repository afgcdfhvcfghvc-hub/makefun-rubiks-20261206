[![make.fun competition](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/afgcdfhvcfghvc-hub/makefun-rubiks-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/afgcdfhvcfghvc-hub/makefun-rubiks-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

# Two-phase Kociemba solver

A fresh implementation of Herbert Kociemba's two-phase algorithm for the 3x3x3 cube.
One run answers all 10 cubes of a set. `main.ts` (Node 22, standard library only) reads
`/input/<id>/cube.txt` and writes `/output/<id>/solution.txt` for each instance.

Phase 1 drives a cube into the subgroup H = <U, D, R2, F2, L2, B2> (edges and corners
oriented, UD-slice edges in the slice); phase 2 finishes it inside H. Both phases are
iterative-deepening searches over exact depths, pruned by pair pruning tables built once at
start-up by breadth-first search (slice/flip, slice/twist, corner-perm/slice-perm,
edge-perm/slice-perm). The search keeps going after its first solution and only accepts
strictly shorter totals, until a fixed per-cube node budget is spent, so answers are
usually 19-21 moves. Nothing is precomputed for any particular cube: the program only
ever solves the cubes it is handed, and every search is budgeted by nodes counted, never
by the wall clock, so two runs write the same bytes.

Practice set (kit): score 646,294 / 1,000,000 (house baseline two-phase 1.0.0: 585,405).
Solution lengths on the practice set: 21, 20, 20, 21, 19, 21, 21, 18, 20, 21.
