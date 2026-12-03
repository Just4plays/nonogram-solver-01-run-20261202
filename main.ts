// Nonogram solver: line propagation (DP over placements) to a fixpoint, then
// recursive backtracking over whole-line placements (or single cells when a
// line has too many placements). Fully deterministic: the search is cut off
// by a counted work budget, never by the wall clock, so two runs on the same
// set produce byte-identical output.
//
// Usage (same contract as the kit starter):
//   MAKEFUN_INPUT_DIR=<dir> MAKEFUN_OUTPUT_DIR=<dir> node main.ts
// Defaults: /input and /output. Input: <id>/puzzle.txt, first line
// "width height", then one clue line per row, then one per column.
// Output: <id>/solution.txt, '#' filled, '.' empty, one line per row.
// A puzzle left unsolved (work budget spent) is still answered with its
// best partial grid, unknowns written as '.'.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Total work budget for the whole set, in counted DP cell operations.
// i006 needs ~200M units to solve; the set's exact search fits in this
// with room for a harder scored set and a slower sandbox.
const TOTAL_WORK = 1800000000;

let work = 0; // counted operations, global across the set
let workLimit = TOTAL_WORK; // hard stop for the current puzzle

function charge(n) {
  work += n;
  return work <= workLimit;
}

// ---------------------------------------------------------------------------
// Line DP: given a clue and the current known cells of one line (length n),
// find every cell forced by all placements consistent with the known cells.
// cells: Int8Array slice, -1 unknown, 0 empty, 1 filled.
// Returns: -1 contradiction, 0 no change, 1 changed (forced cells written).
// Scratch arrays are allocated per call; lines are at most 70 long.
// ---------------------------------------------------------------------------

function solveLine(clue, cells, n) {
  const k = clue.length;
  // canEmpty[j] = cell may be empty.
  // Prefix sums for O(1) "whole block fits" tests.
  let badFill = 0;
  const badFillPref = new Int32Array(n + 1);
  for (let j = 0; j < n; j++) {
    if (cells[j] === 0) badFill++;
    badFillPref[j + 1] = badFill;
  }
  const canEmpty = new Uint8Array(n);
  for (let j = 0; j < n; j++) canEmpty[j] = cells[j] !== 1 ? 1 : 0;
  const fits = (s, e) => badFillPref[e] - badFillPref[s] === 0;

  // g[i][p]: first i blocks fit in the first p cells AND cell p-1 is empty
  // (or p == 0). The gap-aware prefix: a block may only start where the
  // cell before it is empty in the placement itself, not merely unknown.
  // f[i][p]: first i blocks fit in the first p cells (no trailing demand).
  // suff[i][p]: blocks i..k-1 fit in cells [p, n) (gap after a block is
  // checked explicitly where the block is placed, so suff is already safe).
  const W = n + 1;
  const g = new Uint8Array((k + 1) * W);
  const f = new Uint8Array((k + 1) * W);
  const suff = new Uint8Array((k + 1) * W);
  g[0] = 1;
  f[0] = 1;
  for (let p = 1; p <= n; p++) {
    g[p] = g[p - 1] & canEmpty[p - 1];
    f[p] = g[p];
  }
  for (let i = 1; i <= k; i++) {
    const c = clue[i - 1];
    const base = i * W;
    const prev = (i - 1) * W;
    for (let p = 1; p <= n; p++) {
      let gv = g[base + p - 1] & canEmpty[p - 1];
      if (!gv && p - 1 >= c && canEmpty[p - 1]) {
        const s = p - 1 - c;
        if (g[prev + s] && fits(s, p - 1)) gv = 1;
      }
      g[base + p] = gv;
      let fv = f[base + p - 1] & canEmpty[p - 1];
      if (!fv && p >= c) {
        const s = p - c;
        if (g[prev + s] && fits(s, p)) fv = 1;
      }
      f[base + p] = fv;
    }
  }
  suff[k * W + n] = 1;
  for (let p = n - 1; p >= 0; p--) suff[k * W + p] = suff[k * W + p + 1] & canEmpty[p];
  for (let i = k - 1; i >= 0; i--) {
    const c = clue[i];
    const base = i * W;
    const next = (i + 1) * W;
    for (let p = n; p >= 0; p--) {
      let v = 0;
      if (p < n) v = suff[base + p + 1] & canEmpty[p];
      if (!v && p + c <= n) {
        const e = p + c;
        if (fits(p, e) && (e === n ? i === k - 1 : canEmpty[e] && suff[next + e + 1])) v = 1;
      }
      suff[base + p] = v;
    }
  }
  charge((k + 1) * (n + 1) * 6);

  if (!f[k * W + n]) return -1;

  // For each cell, can it be filled / can it be empty in some placement?
  let changed = 0;
  for (let j = 0; j < n; j++) {
    if (cells[j] !== -1) continue;
    // Can be empty: some split of blocks before/after j.
    let canBeEmpty = 0;
    for (let i = 0; i <= k; i++) {
      if (f[i * W + j] && suff[i * W + j + 1]) { canBeEmpty = 1; break; }
    }
    // Can be filled: some block covers j in a feasible placement.
    let canBeFilled = 0;
    for (let i = 0; i < k && !canBeFilled; i++) {
      const c = clue[i];
      const lo = Math.max(0, j - c + 1);
      const hi = Math.min(j, n - c);
      for (let s = lo; s <= hi; s++) {
        const e = s + c;
        if (!g[i * W + s] || !fits(s, e)) continue;
        if (e === n ? i !== k - 1 : !canEmpty[e] || !suff[(i + 1) * W + e + 1]) continue;
        canBeFilled = 1;
        break;
      }
    }
    if (!canBeFilled && !canBeEmpty) return -1; // unreachable, safety net
    if (canBeFilled && !canBeEmpty) { cells[j] = 1; changed++; }
    else if (!canBeFilled && canBeEmpty) { cells[j] = 0; changed++; }
  }
  return changed ? 1 : 0;
}

// Enumerate all placements of a line consistent with its known cells,
// capped at `cap` (returns null when there are more). Each placement is an
// array of block start positions, in deterministic lexicographic order.
function enumPlacements(clue, cells, n, cap) {
  const k = clue.length;
  const canEmpty = new Uint8Array(n);
  let badFill = 0;
  const badFillPref = new Int32Array(n + 1);
  for (let j = 0; j < n; j++) {
    if (cells[j] === 0) badFill++;
    badFillPref[j + 1] = badFill;
    canEmpty[j] = cells[j] !== 1 ? 1 : 0;
  }
  const fits = (s, e) => badFillPref[e] - badFillPref[s] === 0;
  // Prefix sums of known-filled cells: the gap between the previous block
  // (as placed on this recursion path) and the next block must hold no
  // known-filled cell. (The g DP alone cannot check this: it is
  // existential over prefix placements, while the path has committed.)
  let filled = 0;
  const filledPref = new Int32Array(n + 1);
  for (let j = 0; j < n; j++) {
    if (cells[j] === 1) filled++;
    filledPref[j + 1] = filled;
  }
  // Gap-aware prefix g (see solveLine) + feasibility prefix f.
  const W = n + 1;
  const g = new Uint8Array((k + 1) * W);
  const f = new Uint8Array((k + 1) * W);
  const suff = new Uint8Array((k + 1) * W);
  g[0] = 1;
  f[0] = 1;
  for (let p = 1; p <= n; p++) {
    g[p] = g[p - 1] & canEmpty[p - 1];
    f[p] = g[p];
  }
  for (let i = 1; i <= k; i++) {
    const c = clue[i - 1];
    for (let p = 1; p <= n; p++) {
      let gv = g[i * W + p - 1] & canEmpty[p - 1];
      if (!gv && p - 1 >= c && canEmpty[p - 1]) {
        const s = p - 1 - c;
        if (g[(i - 1) * W + s] && fits(s, p - 1)) gv = 1;
      }
      g[i * W + p] = gv;
      let fv = f[i * W + p - 1] & canEmpty[p - 1];
      if (!fv && p >= c) {
        const s = p - c;
        if (g[(i - 1) * W + s] && fits(s, p)) fv = 1;
      }
      f[i * W + p] = fv;
    }
  }
  suff[k * W + n] = 1;
  for (let p = n - 1; p >= 0; p--) suff[k * W + p] = suff[k * W + p + 1] & canEmpty[p];
  for (let i = k - 1; i >= 0; i--) {
    const c = clue[i];
    for (let p = n; p >= 0; p--) {
      let v = 0;
      if (p < n) v = suff[i * W + p + 1] & canEmpty[p];
      if (!v && p + c <= n) {
        const e = p + c;
        if (fits(p, e) && (e === n ? i === k - 1 : canEmpty[e] && suff[(i + 1) * W + e + 1])) v = 1;
      }
      suff[i * W + p] = v;
    }
  }
  if (!f[k * W + n]) return [];
  // Suffix sums of remaining block lengths (with mandatory gaps).
  const rem = new Int32Array(k + 1);
  for (let i = k - 1; i >= 0; i--) rem[i] = rem[i + 1] + clue[i] + 1;
  const out = [];
  const starts = new Int32Array(k);
  let over = false;
  const rec = (i, minS) => {
    if (over) return;
    if (i === k) {
      if (minS > n || suff[k * W + minS]) {
        out.push(Array.from(starts));
        if (out.length > cap) over = true;
      }
      return;
    }
    const c = clue[i];
    const maxS = n - rem[i] + 1;
    for (let s = minS; s <= maxS; s++) {
      const e = s + c;
      if (filledPref[s] - filledPref[minS] !== 0) continue; // gap must be empty
      if (!g[i * W + s] || !fits(s, e)) continue;
      if (e === n ? i !== k - 1 : !canEmpty[e] || !suff[(i + 1) * W + e + 1]) continue;
      starts[i] = s;
      rec(i + 1, e + 1);
      if (over) return;
    }
  };
  rec(0, 0);
  charge((k + 1) * (n + 1) * 2 + out.length * k);
  return over ? null : out;
}

// ---------------------------------------------------------------------------
// Puzzle solver.
// ---------------------------------------------------------------------------

class Puzzle {
  constructor(W, H, rowClues, colClues) {
    this.W = W;
    this.H = H;
    this.rowClues = rowClues;
    this.colClues = colClues;
    this.grid = new Int8Array(W * H).fill(-1);
    this.unknown = W * H;
    this.line = new Int8Array(Math.max(W, H)); // scratch
  }

  clone() {
    const p = new Puzzle(this.W, this.H, this.rowClues, this.colClues);
    p.grid.set(this.grid);
    p.unknown = this.unknown;
    return p;
  }

  // Solve one row/col line in place; returns -1 contradiction, 0 no change,
  // 1 changed. `lineCells` is a scratch copy the caller owns.
  solveRow(r) {
    const { W, grid } = this;
    const off = r * W;
    for (let j = 0; j < W; j++) this.line[j] = grid[off + j];
    const res = solveLine(this.rowClues[r], this.line, W);
    if (res === 1) {
      for (let j = 0; j < W; j++) {
        if (grid[off + j] === -1 && this.line[j] !== -1) {
          grid[off + j] = this.line[j];
          this.unknown--;
        }
      }
    }
    return res;
  }

  solveCol(c) {
    const { W, H, grid } = this;
    for (let i = 0; i < H; i++) this.line[i] = grid[i * W + c];
    const res = solveLine(this.colClues[c], this.line, H);
    if (res === 1) {
      for (let i = 0; i < H; i++) {
        if (grid[i * W + c] === -1 && this.line[i] !== -1) {
          grid[i * W + c] = this.line[i];
          this.unknown--;
        }
      }
    }
    return res;
  }

  // Propagate every line to a fixpoint. Returns false on contradiction.
  // Sets this.hitCap when the loop stopped because the work budget ran
  // out rather than because a fixpoint was reached.
  // dirtyRows/dirtyCols seed the dirty sets (null = all lines dirty, the
  // initial solve). Callers that change only one cell or one line pass
  // just the affected lines: the rest of the grid is already at a
  // fixpoint, so re-solving it would only waste work.
  propagate(dirtyRows = null, dirtyCols = null) {
    this.hitCap = false;
    const { W, H } = this;
    const dirtyR = new Uint8Array(H);
    const dirtyC = new Uint8Array(W);
    if (dirtyRows === null) dirtyR.fill(1);
    else for (const r of dirtyRows) dirtyR[r] = 1;
    if (dirtyCols === null) dirtyC.fill(1);
    else for (const c of dirtyCols) dirtyC[c] = 1;
    for (;;) {
      let changed = false;
      for (let r = 0; r < H; r++) {
        if (!dirtyR[r]) continue;
        dirtyR[r] = 0;
        const res = this.solveRow(r);
        if (res === -1) return false;
        if (res === 1) {
          changed = true;
          for (let c = 0; c < W; c++) dirtyC[c] = 1;
        }
      }
      for (let c = 0; c < W; c++) {
        if (!dirtyC[c]) continue;
        dirtyC[c] = 0;
        const res = this.solveCol(c);
        if (res === -1) return false;
        if (res === 1) {
          changed = true;
          for (let r = 0; r < H; r++) dirtyR[r] = 1;
        }
      }
      if (!changed) return true;
      if (work > workLimit) { this.hitCap = true; return true; } // budget spent: keep partial grid
    }
  }

  // Probing: try both values of a few unknown cells (line propagation
  // only, in clones). Returns { forced: [r, c] } when a value was forced
  // here, or { cell: [r, c] } naming the best cell to branch on (the one whose
  // weaker side still determined the most cells), or null when nothing
  // was probed. Bounded by work: each probe gets PROBE_CAP units.
  probeBatch() {
    const BATCH = 24;
    const PROBE_CAP = 1500000;
    // Candidate cells: unknowns of the row with the most known cells
    // (most constrained first), then the column with the most known
    // cells, then plain row-major order. Deterministic throughout.
    const cand = [];
    const seen = new Uint8Array(this.W * this.H);
    const takeRow = (r) => {
      for (let c = 0; c < this.W && cand.length < BATCH; c++) {
        if (this.grid[r * this.W + c] === -1 && !seen[r * this.W + c]) {
          seen[r * this.W + c] = 1;
          cand.push([r, c]);
        }
      }
    };
    const takeCol = (c) => {
      for (let r = 0; r < this.H && cand.length < BATCH; r++) {
        if (this.grid[r * this.W + c] === -1 && !seen[r * this.W + c]) {
          seen[r * this.W + c] = 1;
          cand.push([r, c]);
        }
      }
    };
    let bestR = -1;
    let bestKnown = -1;
    for (let r = 0; r < this.H; r++) {
      let known = 0;
      for (let c = 0; c < this.W; c++) if (this.grid[r * this.W + c] !== -1) known++;
      if (known > bestKnown) { bestKnown = known; bestR = r; }
    }
    if (bestR >= 0) takeRow(bestR);
    let bestC = -1;
    bestKnown = -1;
    for (let c = 0; c < this.W; c++) {
      let known = 0;
      for (let r = 0; r < this.H; r++) if (this.grid[r * this.W + c] !== -1) known++;
      if (known > bestKnown) { bestKnown = known; bestC = c; }
    }
    if (bestC >= 0) takeCol(bestC);
    for (let r = 0; r < this.H && cand.length < BATCH; r++) takeRow(r);
    if (cand.length === 0) return null;

    let bestCell = null;
    let bestScore = -1;
    const savedLimit = workLimit;
    for (const [r, c] of cand) {
      const pos = r * this.W + c;
      let det1 = -1;
      let det0 = -1;
      for (const v of [1, 0]) {
        workLimit = Math.min(savedLimit, work + PROBE_CAP);
        const child = this.clone();
        child.grid[pos] = v;
        child.unknown--;
        const ok = child.propagate([r], [c]);
        const hitCap = child.hitCap;
        workLimit = savedLimit;
        if (!ok) {
          // This value contradicts: the other one is forced.
          this.grid[pos] = 1 - v;
          this.unknown--;
          return { forced: [r, c] };
        }
        if (!hitCap) {
          if (v === 1) det1 = this.unknown - child.unknown;
          else det0 = this.unknown - child.unknown;
        }
        if (work > savedLimit) return null;
      }
      if (det1 >= 0 && det0 >= 0) {
        const score = Math.min(det1, det0);
        if (score > bestScore) { bestScore = score; bestCell = [r, c]; }
      }
    }
    return bestCell ? { cell: bestCell } : null;
  }

  // Pick the branching line: the row/column with the fewest placements
  // (more than one). Returns {isRow, idx, placements} or null.
  pickBranch() {
    const { W, H } = this;
    let best = null;
    let bestCount = Infinity;
    const cap = 48;
    for (let r = 0; r < H; r++) {
      let hasUnknown = false;
      for (let j = 0; j < W; j++) if (this.grid[r * W + j] === -1) { hasUnknown = true; break; }
      if (!hasUnknown) continue;
      for (let j = 0; j < W; j++) this.line[j] = this.grid[r * W + j];
      const pls = enumPlacements(this.rowClues[r], this.line, W, cap);
      if (pls === null) continue; // too many placements, not a good branch
      if (pls.length > 1 && pls.length < bestCount) {
        best = { isRow: true, idx: r, placements: pls };
        bestCount = pls.length;
        if (bestCount === 2) return best;
      }
    }
    for (let c = 0; c < W; c++) {
      let hasUnknown = false;
      for (let i = 0; i < H; i++) if (this.grid[i * W + c] === -1) { hasUnknown = true; break; }
      if (!hasUnknown) continue;
      for (let i = 0; i < H; i++) this.line[i] = this.grid[i * W + c];
      const pls = enumPlacements(this.colClues[c], this.line, H, cap);
      if (pls === null) continue;
      if (pls.length > 1 && pls.length < bestCount) {
        best = { isRow: false, idx: c, placements: pls };
        bestCount = pls.length;
        if (bestCount === 2) return best;
      }
    }
    return best;
  }

  applyPlacement(isRow, idx, clue, starts) {
    const { W, grid } = this;
    const n = isRow ? W : this.H;
    const cells = new Int8Array(n).fill(0);
    for (let b = 0; b < clue.length; b++) {
      for (let j = 0; j < clue[b]; j++) cells[starts[b] + j] = 1;
    }
    for (let j = 0; j < n; j++) {
      const pos = isRow ? idx * W + j : j * W + idx;
      if (grid[pos] === -1) { grid[pos] = cells[j]; this.unknown--; }
    }
  }

  // Recursive search. Returns true when solved, false on contradiction or
  // when the work budget ran out (partial grid kept in this.grid).
  // seedRows/seedCols seed the first propagation: callers pass the lines
  // they changed (a placed line dirties the perpendicular lines; a set
  // cell dirties its row and column). The top call passes null (all).
  search(seedRows = null, seedCols = null) {
    if (!this.propagate(seedRows, seedCols)) return false;
    if (this.unknown === 0) return true;
    if (work > workLimit) return false;
    const branch = this.pickBranch();
    if (branch) {
      const clue = branch.isRow ? this.rowClues[branch.idx] : this.colClues[branch.idx];
      for (const starts of branch.placements) {
        const child = this.clone();
        child.applyPlacement(branch.isRow, branch.idx, clue, starts);
        const ok = branch.isRow
          ? child.search([], null)
          : child.search(null, []);
        if (ok) {
          this.grid.set(child.grid);
          this.unknown = child.unknown;
          return true;
        }
        if (work > workLimit) return false;
      }
      return false;
    }
    // No line had a countable placement set: probe a batch of cells for
    // forced values; if none is forced, branch on the probed cell whose
    // weaker side still determined the most (most constrained), else on
    // the first unknown cell (deterministic scan order).
    const probe = this.probeBatch();
    if (probe && probe.forced) {
      const [fr, fc] = probe.forced;
      return this.search([fr], [fc]);
    }
    let r0 = -1;
    let c0 = -1;
    if (probe && probe.cell) {
      [r0, c0] = probe.cell;
    } else {
      outer: for (let r = 0; r < this.H; r++) {
        for (let c = 0; c < this.W; c++) {
          if (this.grid[r * this.W + c] === -1) { r0 = r; c0 = c; break outer; }
        }
      }
    }
    for (const v of [1, 0]) {
      const child = this.clone();
      child.grid[r0 * this.W + c0] = v;
      child.unknown--;
      if (child.search([r0], [c0])) {
        this.grid.set(child.grid);
        this.unknown = child.unknown;
        return true;
      }
      if (work > workLimit) return false;
    }
    return false;
  }

  toText() {
    const rows = [];
    for (let r = 0; r < this.H; r++) {
      let s = '';
      for (let c = 0; c < this.W; c++) {
        s += this.grid[r * this.W + c] === 1 ? '#' : '.';
      }
      rows.push(s);
    }
    return rows.join('\n') + '\n';
  }
}

function parsePuzzle(text) {
  const lines = text.split('\n');
  const [W, H] = lines[0].trim().split(/\s+/).map(Number);
  const rowClues = [];
  const colClues = [];
  for (let r = 0; r < H; r++) {
    const t = (lines[1 + r] ?? '').trim();
    rowClues.push(t === '' || t === '0' ? [] : t.split(/\s+/).map(Number));
  }
  for (let c = 0; c < W; c++) {
    const t = (lines[1 + H + c] ?? '').trim();
    colClues.push(t === '' || t === '0' ? [] : t.split(/\s+/).map(Number));
  }
  return new Puzzle(W, H, rowClues, colClues);
}

// ---------------------------------------------------------------------------
// Local search fallback (min-conflicts) for puzzles exact search cannot
// crack. Cost of a grid = sum over rows and columns of the min number of
// cell flips needed to make that line match its clue (a smooth,
// 1-Lipschitz objective; 0 exactly when the grid is a solution). Moves
// flip one cell, always the best flip inside a randomly chosen violated
// line, with occasional kicks. Everything is driven by a seeded PRNG and
// a fixed move budget, so two runs are byte-identical.
// ---------------------------------------------------------------------------

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomPlacement(rng, clue, n) {
  const k = clue.length;
  const filled = clue.reduce((a, b) => a + b, 0);
  const free = n - filled - (k - 1);
  const gaps = new Array(k + 1).fill(0);
  for (let i = 0; i < free; i++) gaps[Math.floor(rng() * (k + 1))]++;
  const line = new Uint8Array(n);
  let pos = gaps[0];
  for (let b = 0; b < k; b++) {
    for (let j = 0; j < clue[b]; j++) line[pos + j] = 1;
    pos += clue[b] + 1 + gaps[b + 1];
  }
  return line;
}

const LS_INF = 1e9;

// Min-flip DP state for one line: F/G prefix DPs and B suffix DP, kept so
// the cost of flipping any single cell is O(blocks), not O(line length).
class LineDP {
  constructor(clue, n) {
    this.clue = clue;
    this.n = n;
    this.k = clue.length;
    const Wd = n + 1;
    this.Wd = Wd;
    this.F = new Float64Array((this.k + 1) * Wd);
    this.G = new Float64Array((this.k + 1) * Wd);
    this.B = new Float64Array((this.k + 1) * Wd);
    this.onePref = new Int32Array(n + 1);
    this.val = new Uint8Array(n);
    this.cost = 0;
  }

  recompute(values) {
    const { clue, n, k, Wd, F, G, B, onePref } = this;
    this.val.set(values);
    for (let j = 0; j < n; j++) onePref[j + 1] = onePref[j] + values[j];
    const zerosIn = (s, e) => (e - s) - (onePref[e] - onePref[s]);
    const onesIn = (s, e) => onePref[e] - onePref[s];
    G[0] = 0; F[0] = 0;
    for (let p = 1; p <= n; p++) { G[p] = G[p - 1] + values[p - 1]; F[p] = G[p]; }
    for (let i = 1; i <= k; i++) {
      const c = clue[i - 1];
      const base = i * Wd, prev = (i - 1) * Wd;
      for (let p = 1; p <= n; p++) {
        let gv = G[base + p - 1];
        if (p - 1 >= c) {
          const s = p - 1 - c;
          const bv = G[prev + s] + zerosIn(s, p - 1);
          if (bv < gv) gv = bv;
        }
        G[base + p] = values[p - 1] + gv;
        let fv = F[base + p - 1] + values[p - 1];
        if (p >= c) {
          const s = p - c;
          const bv = G[prev + s] + zerosIn(s, p);
          if (bv < fv) fv = bv;
        }
        F[base + p] = fv;
      }
    }
    for (let p = 0; p <= n; p++) B[k * Wd + p] = onesIn(p, n);
    for (let i = k - 1; i >= 0; i--) {
      const c = clue[i];
      const base = i * Wd, next = (i + 1) * Wd;
      for (let p = n; p >= 0; p--) {
        let best = LS_INF;
        if (p < n) best = B[base + p + 1] + values[p];
        if (p + c <= n) {
          const e = p + c;
          let bv = zerosIn(p, e);
          if (e < n) bv += values[e] + B[next + e + 1];
          else if (i !== k - 1) bv = LS_INF;
          if (bv < best) best = bv;
        }
        B[base + p] = best;
      }
    }
    this.cost = F[k * Wd + n];
  }

  // Min Hamming distance (against current values) over placements with
  // cell j equal to val.
  forcedCostVal(j, val) {
    const { clue, n, k, Wd, F, G, B, onePref } = this;
    const v = this.val;
    const zerosIn = (s, e) => (e - s) - (onePref[e] - onePref[s]);
    if (val === 0) {
      // Cell j itself must become empty: +v[j] (F/B cover [0,j), [j+1,n)).
      let best = LS_INF;
      for (let i = 0; i <= k; i++) {
        const cost = F[i * Wd + j] + B[i * Wd + j + 1];
        if (cost < best) best = cost;
      }
      return v[j] + best;
    }
    let best = LS_INF;
    for (let i = 0; i < k; i++) {
      const c = clue[i];
      const lo = Math.max(0, j - c + 1);
      const hi = Math.min(j, n - c);
      for (let s = lo; s <= hi; s++) {
        const e = s + c;
        let cost = G[i * Wd + s] + zerosIn(s, e);
        if (e < n) cost += v[e] + B[(i + 1) * Wd + e + 1];
        else if (i !== k - 1) continue;
        if (cost < best) best = cost;
      }
    }
    return best;
  }

  // Change in this line's cost if cell j were flipped.
  deltaFlip(j) {
    const v = this.val[j];
    const fOpp = this.forcedCostVal(j, 1 - v);
    const fSame = this.forcedCostVal(j, v);
    return Math.min(fOpp - 1, fSame + 1) - this.cost;
  }
}

// Min-conflicts local search on one puzzle. Returns { grid, cost } with
// grid a full 0/1 grid (rows always valid at the start only; the search
// flips single cells and both row and column costs guide it).
function localSearch(puzzle, maxMoves, seed) {
  const { W, H, rowClues, colClues } = puzzle;
  const rng = mulberry32(seed);
  const grid = new Uint8Array(W * H);
  for (let r = 0; r < H; r++) {
    const line = randomPlacement(rng, rowClues[r], W);
    for (let c = 0; c < W; c++) grid[r * W + c] = line[c];
  }
  const rowDP = rowClues.map((cl) => new LineDP(cl, W));
  const colDP = colClues.map((cl) => new LineDP(cl, H));
  const rowBuf = new Uint8Array(W);
  const colBuf = new Uint8Array(H);
  let total = 0;
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) rowBuf[c] = grid[r * W + c];
    rowDP[r].recompute(rowBuf);
    total += rowDP[r].cost;
  }
  for (let c = 0; c < W; c++) {
    for (let r = 0; r < H; r++) colBuf[r] = grid[r * W + c];
    colDP[c].recompute(colBuf);
    total += colDP[c].cost;
  }
  let best = total;
  let bestGrid = grid.slice();
  let sinceImprove = 0;
  for (let move = 0; move < maxMoves; move++) {
    if (total === 0) break;
    if (sinceImprove > 8000) {
      // Big kick: re-place 10 random rows of the best grid; sometimes
      // restart fully fresh. (Seeded, so deterministic.)
      if (rng() < 0.25) {
        for (let r = 0; r < H; r++) {
          const line = randomPlacement(rng, rowClues[r], W);
          for (let c = 0; c < W; c++) grid[r * W + c] = line[c];
        }
      } else {
        grid.set(bestGrid);
        for (let t = 0; t < 10; t++) {
          const r = Math.floor(rng() * H);
          const line = randomPlacement(rng, rowClues[r], W);
          for (let c = 0; c < W; c++) grid[r * W + c] = line[c];
        }
      }
      total = 0;
      for (let r = 0; r < H; r++) {
        for (let c = 0; c < W; c++) rowBuf[c] = grid[r * W + c];
        rowDP[r].recompute(rowBuf);
        total += rowDP[r].cost;
      }
      for (let c = 0; c < W; c++) {
        for (let r = 0; r < H; r++) colBuf[r] = grid[r * W + c];
        colDP[c].recompute(colBuf);
        total += colDP[c].cost;
      }
      sinceImprove = 0;
      continue;
    }
    const violR = [];
    const violC = [];
    for (let r = 0; r < H; r++) if (rowDP[r].cost > 0) violR.push(r);
    for (let c = 0; c < W; c++) if (colDP[c].cost > 0) violC.push(c);
    const useRow = violR.length > 0 && (violC.length === 0 || rng() < 0.5);
    let bestDelta = Infinity;
    let bestPos = -1;
    if (useRow) {
      const r = violR[Math.floor(rng() * violR.length)];
      for (let c = 0; c < W; c++) {
        const d = rowDP[r].deltaFlip(c) + colDP[c].deltaFlip(r);
        if (d < bestDelta || (d === bestDelta && rng() < 0.3)) { bestDelta = d; bestPos = r * W + c; }
      }
    } else {
      const c = violC[Math.floor(rng() * violC.length)];
      for (let r = 0; r < H; r++) {
        const d = rowDP[r].deltaFlip(c) + colDP[c].deltaFlip(r);
        if (d < bestDelta || (d === bestDelta && rng() < 0.3)) { bestDelta = d; bestPos = r * W + c; }
      }
    }
    if (bestPos < 0) { sinceImprove++; continue; }
    const r = Math.floor(bestPos / W);
    const c = bestPos % W;
    if (bestDelta <= 0 || rng() < 0.02) {
      grid[bestPos] ^= 1;
      for (let cc = 0; cc < W; cc++) rowBuf[cc] = grid[r * W + cc];
      total -= rowDP[r].cost;
      rowDP[r].recompute(rowBuf);
      total += rowDP[r].cost;
      for (let rr = 0; rr < H; rr++) colBuf[rr] = grid[rr * W + c];
      total -= colDP[c].cost;
      colDP[c].recompute(colBuf);
      total += colDP[c].cost;
      if (total < best) { best = total; bestGrid = grid.slice(); sinceImprove = 0; }
      else sinceImprove++;
    } else {
      sinceImprove++;
    }
  }
  return { grid: bestGrid, cost: best };
}

// Direct verification: every row's and column's block lengths match the
// clue exactly. Independent of the search machinery above.
function verifyGrid(puzzle, grid) {
  const { W, H, rowClues, colClues } = puzzle;
  const blocks = (get, n) => {
    const out = [];
    let run = 0;
    for (let j = 0; j < n; j++) {
      if (get(j)) run++;
      else if (run > 0) { out.push(run); run = 0; }
    }
    if (run > 0) out.push(run);
    return out;
  };
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let r = 0; r < H; r++) {
    if (!same(blocks((c) => grid[r * W + c] === 1, W), rowClues[r])) return false;
  }
  for (let c = 0; c < W; c++) {
    if (!same(blocks((r) => grid[r * W + c] === 1, H), colClues[c])) return false;
  }
  return true;
}


function main() {
  const ids = readdirSync(INPUT_DIR).sort();
  const puzzles = ids.map((id) => ({
    id,
    puzzle: parsePuzzle(readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8')),
  }));
  // Phase 1: propagate every puzzle (cheap) so the budget can go to the
  // puzzles that can actually use it.
  workLimit = TOTAL_WORK;
  for (const { puzzle } of puzzles) puzzle.propagate();
  // Phase 2: order by branchability — a puzzle with a countable line
  // (fewest placements) is solvable by exact search and goes first, so a
  // hard puzzle cannot starve it by burning the shared budget. Within a
  // class, fewer unknowns first.
  const minPlacements = (puzzle) => {
    let best = Infinity;
    const cap = 64;
    for (let r = 0; r < puzzle.H; r++) {
      for (let j = 0; j < puzzle.W; j++) puzzle.line[j] = puzzle.grid[r * puzzle.W + j];
      const pls = enumPlacements(puzzle.rowClues[r], puzzle.line, puzzle.W, cap);
      if (pls !== null && pls.length > 1 && pls.length < best) best = pls.length;
    }
    for (let c = 0; c < puzzle.W; c++) {
      for (let i = 0; i < puzzle.H; i++) puzzle.line[i] = puzzle.grid[i * puzzle.W + c];
      const pls = enumPlacements(puzzle.colClues[c], puzzle.line, puzzle.H, cap);
      if (pls !== null && pls.length > 1 && pls.length < best) best = pls.length;
    }
    return best;
  };
  const order = puzzles.map(({ id, puzzle }) => ({
    id,
    puzzle,
    branchable: minPlacements(puzzle),
  }));
  order.sort((a, b) => {
    const ab = a.branchable === Infinity ? 1 : 0;
    const bb = b.branchable === Infinity ? 1 : 0;
    if (ab !== bb) return ab - bb;
    if (a.branchable !== b.branchable) return a.branchable - b.branchable;
    return a.puzzle.unknown - b.puzzle.unknown;
  });
  // Phase 3: exact search in that order. Each puzzle may use up to its
  // fair share of what is left, plus borrowing, but a single puzzle never
  // takes more than a third of the total budget. A puzzle with no
  // countable line gets only a small exact budget: exact search cannot
  // crack it (i005 burns billions of units unsolved), so the time is
  // better saved than spent.
  const EXACT_CAP = Math.floor(TOTAL_WORK / 3);
  const unsolved = [];
  for (let n = 0; n < order.length; n++) {
    const { id, puzzle, branchable } = order[n];
    const remaining = TOTAL_WORK - work;
    const left = order.length - n;
    const fair = Math.floor(remaining / left);
    const cap = branchable === Infinity
      ? Math.min(fair, 30_000_000)
      : Math.min(EXACT_CAP, Math.max(fair, 300_000_000));
    workLimit = work + cap;
    if (workLimit > TOTAL_WORK) workLimit = TOTAL_WORK;
    puzzle.search();
    mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
    writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), puzzle.toText());
    if (puzzle.unknown > 0) unsolved.push({ id, puzzle });
  }
  // Phase 4: local-search fallback for the puzzles exact search could not
  // crack. Fixed move budget per puzzle (deterministic, seeded per puzzle
  // index), smallest unsolved first. A local-search result is only used
  // when its cost is 0 AND it passes independent verification.
  const LS_MOVES = 5000;
  unsolved.sort((a, b) => (a.puzzle.W * a.puzzle.H) - (b.puzzle.W * b.puzzle.H));
  for (let i = 0; i < unsolved.length; i++) {
    const { id, puzzle } = unsolved[i];
    const res = localSearch(puzzle, LS_MOVES, 1000 + i * 7919);
    if (res.cost === 0 && verifyGrid(puzzle, res.grid)) {
      const rows = [];
      for (let r = 0; r < puzzle.H; r++) {
        let s = '';
        for (let c = 0; c < puzzle.W; c++) s += res.grid[r * puzzle.W + c] === 1 ? '#' : '.';
        rows.push(s);
      }
      writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), rows.join('\n') + '\n');
    }
  }
}

main();
