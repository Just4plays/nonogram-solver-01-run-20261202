# Nonogram solver

Solves a whole set of nonograms in one run (Node 22, no dependencies,
single file `main.ts`, erasable TypeScript only).

## Method

1. **Line propagation.** Each row and column is solved on its own with
   forward/backward DP over block placements (gap-aware prefix `g` +
   feasibility prefix `f` + suffix `suff`): a cell is forced filled when
   every placement consistent with the known cells fills it, forced
   empty when no such placement fills it. Lines are re-solved to a
   fixpoint through a dirty-line queue, and propagation is seeded with
   only the lines a change affects (a placed line dirties the
   perpendicular lines; a set cell dirties its row and column).
2. **Backtracking.** The puzzles are built so line solving alone cannot
   finish them, so when propagation stalls the solver branches on the
   row/column with the fewest consistent placements (enumerated,
   capped at 48) and tries each placement in deterministic order,
   recursing. When no line has a countable placement set it probes a
   batch of cells (both values, line propagation only) for forced
   values, then branches on the most constrained probed cell.
3. **Work budget, not wall clock.** The search is cut off by a counted
   operation budget (1.8B DP cell operations for the whole set).
   Puzzles are propagated first, then solved branchable-first (a
   puzzle with a countable line goes first, so a hard puzzle cannot
   starve it), each with a fair share of the remaining budget; a
   puzzle with no countable line gets only a small exact budget.
   No clock, no randomness in the exact search, so two runs on the
   same set are byte-identical. A puzzle whose budget runs out is
   still answered with its best partial grid (unknowns as `.`).
4. **Local-search fallback.** Puzzles the exact search could not crack
   get a bounded min-conflicts search (fixed 5,000 moves, seeded
   PRNG): cost = sum over rows and columns of the min flips needed to
   match the clue, moves flip the best cell inside a violated line,
   with big kicks on stalls. A result is used only when its cost is 0
   and it passes an independent block-by-block verification.

## Layout

- `main.ts` — the solver (the entry).
- `LICENSE` — MIT, byte-identical to the kit starter's LICENSE (counts 0
  toward the entry size).
- `README.md` — this file.

## Local validation (practice set, own harness, not kit code)

- **5/10 solved** (i001–i004, i006), total run **~6.2 s** on this
  machine (limit 60 s), output **byte-identical across two runs**.
- The 4 small puzzles solve by propagation + a few guesses; i006
  (49x40) solves by exact search (~200M work units) because one of
  its columns has only 28 placements.
- i005, i007–i010 (44x43 and 60–70) are not solved: line propagation
  determines almost nothing on them (e.g. i007: 2 of 4,026 cells) and
  no line has ≤200 placements, so exact search has no foothold;
  min-conflicts local search reaches cost ~25 (from ~360) but not 0
  in the tested budgets, and an LNS repair attempt failed because
  the violations are spread over nearly all lines.
- Robustness check on two freshly generated random sets of the same
  size mix: 4/10 each (the four small puzzles). So on the scored set
  (a different draw) expect **4–5 solved**; the practice 5/10 owes
  one puzzle to i006 having a branchable line.
- Repo size: ~36 KB, far under the 1 MiB cap.
