# Rubik's Cube solver

[![make.fun bounty](https://img.shields.io/badge/make.fun-bounty-7c5cff)](https://make.fun/c/rubiks-cube-solver-01-run-20261206)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22-brightgreen)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A from-scratch implementation of Herbert Kociemba's two-phase algorithm in a
single TypeScript file (`main.ts`, no dependencies). It solves a whole set of
10 cubes in one run and writes one move string per cube. Built for the
make.fun bounty
[Build the best Rubik's Cube solver, 6 December 2026](https://make.fun/c/rubiks-cube-solver-01-run-20261206).

## How to run

```sh
node main.ts
```

It reads `/input/<id>/cube.txt` (a 54-letter facelet string in Kociemba order,
faces U, R, F, D, L, B) and writes `/output/<id>/solution.txt` (moves
separated by spaces, e.g. `U R2 F'`). For local runs the directories can be
overridden:

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Node 22 or later. One run takes about 30 seconds for 10 cubes on one CPU,
inside the 60-second budget. The search is budgeted by node counts, never by
the wall clock, so two runs write byte-identical output.

## How it works

Two-phase search (Kociemba): phase 1 orients all corners and edges and puts
the slice edges in the slice, reaching the subgroup `<U, D, R2, F2, L2, B2>`;
phase 2 finishes inside that subgroup. Coordinates are corner/edge orientation
(twist 2187, flip 2048), the slice (495), and permutation coordinates
(URFtoDLF, URtoDF, URtoUL, UBtoDF, FRtoBR). Move tables and pruning tables
(slice+flip, slice+twist, and the two phase-2 tables with corner parity) are
generated at start-up by breadth-first search, then the search is iterative
deepening over phase-1 depths with the pruning tables as the heuristic.

Three things push the solutions shorter than a plain first-solution two-phase
search:

1. **All three phase-1 axes.** The same cube is solved with U/D, with R/L and
   with F/B as the "up" axis (whole-cube rotations, built from 3D coordinates),
   and the shortest solution wins. Rotations inside one axis give the same
   optimum, so one rotation per axis is enough.
2. **The inverse cube.** A solution for the inverse cube, inverted, solves the
   original cube — and its two-phase optimum often differs by a move or two,
   so both are tried and the shorter wins.
3. **Phase-1 depth 12.** Stage 1 enumerates phase-1 depths up to 11 completely
   (on the cube and its inverse, all three axes); stage 2 then tries phase-1
   depth exactly 12 on the original cube under all three axes, looking only
   for something shorter than the best so far. On the practice set the
   inverse's depth-12 search never improved anything, so only the original is
   extended.

Every solution is verified by replaying it on the cube before it is written;
if verification ever failed, the program falls back to the first solution the
search finds. If a cube cannot be parsed, its answer is left empty rather
than aborting the run.

## Results (practice set, kit scorer)

| | score | lengths |
|---|---|---|
| house baseline (two-phase 1.0.0) | 585,405 | 20–22 |
| this solver | **716,323** | 19, 20, 19, 19, 19, 19, 20, 18, 19, 16 |

## Layout

- `main.ts` — the whole solver (cube model, coordinates, tables, search,
  rotations, driver).
- `LICENSE` — MIT.
- `.makefun/owner.json` — the make.fun account wallet that owns this entry.

No network, no secrets, no personal information, no files outside the
repository. Everything the program runs is in this file.
