// Rubik's Cube solver — Herbert Kociemba's two-phase algorithm, implemented from
// scratch in plain TypeScript (no dependencies). One run solves a whole set of 10
// cubes, each a 54-letter facelet string in Kociemba order (faces U, R, F, D, L, B),
// and writes a move string per cube.
//
// Strategy (see README.md): the search runs in three stages per cube, all with
// fixed node budgets (never the clock, so two runs are byte-identical):
//   1. phase-1 depth <= 11, on the cube and on its inverse, each under the three
//      choices of phase-1 axis (U/D, R/L, F/B as the "up" axis);
//   2. phase-1 depth exactly 12, on the original cube under all three axes;
//   3. the shortest solution found wins; it is verified by replay before writing.
//
// Run:  node main.ts            (reads /input, writes /output)
//       MAKEFUN_INPUT_DIR=... MAKEFUN_OUTPUT_DIR=... node main.ts   (local runs)
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ cube model
// Faces in Kociemba order. A move is face*3 + power (0 = quarter turn clockwise
// as seen looking at the face, 1 = half turn, 2 = counter-clockwise quarter).
const FACES = 'URFDLB';

// Corner slots URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edge slots UR, UF, UL,
// UB, DR, DF, DL, DB, FR, FL, BL, BR. Each entry lists the facelet indices of
// the slot, in the order of the cubie's colour name.
const facelet = (face: string, n: number) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET: number[][] = [
  [facelet('U', 9), facelet('R', 1), facelet('F', 3)],
  [facelet('U', 7), facelet('F', 1), facelet('L', 3)],
  [facelet('U', 1), facelet('L', 1), facelet('B', 3)],
  [facelet('U', 3), facelet('B', 1), facelet('R', 3)],
  [facelet('D', 3), facelet('F', 9), facelet('R', 7)],
  [facelet('D', 1), facelet('L', 9), facelet('F', 7)],
  [facelet('D', 7), facelet('B', 9), facelet('L', 7)],
  [facelet('D', 9), facelet('R', 9), facelet('B', 7)],
];
const EDGE_FACELET: number[][] = [
  [facelet('U', 6), facelet('R', 2)],
  [facelet('U', 8), facelet('F', 2)],
  [facelet('U', 4), facelet('L', 2)],
  [facelet('U', 2), facelet('B', 2)],
  [facelet('D', 6), facelet('R', 8)],
  [facelet('D', 2), facelet('F', 8)],
  [facelet('D', 4), facelet('L', 8)],
  [facelet('D', 8), facelet('B', 8)],
  [facelet('F', 6), facelet('R', 4)],
  [facelet('F', 4), facelet('L', 6)],
  [facelet('B', 6), facelet('L', 4)],
  [facelet('B', 4), facelet('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six face turns as cubie permutations with orientation changes. cp[to] is
// the corner that moves into slot `to`; co[to] the twist added there (and the
// same for edges). Written from the geometry of the cube, not copied.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

class Cube {
  cp: number[]; co: number[]; ep: number[]; eo: number[];
  constructor() {
    this.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  cornerMultiply(m: { cp: number[]; co: number[] }): Cube {
    const cp = new Array(8); const co = new Array(8);
    for (let to = 0; to < 8; to++) { const from = m.cp[to]; cp[to] = this.cp[from]; co[to] = (this.co[from] + m.co[to]) % 3; }
    this.cp = cp; this.co = co; return this;
  }
  edgeMultiply(m: { ep: number[]; eo: number[] }): Cube {
    const ep = new Array(12); const eo = new Array(12);
    for (let to = 0; to < 12; to++) { const from = m.ep[to]; ep[to] = this.ep[from]; eo[to] = (this.eo[from] + m.eo[to]) % 2; }
    this.ep = ep; this.eo = eo; return this;
  }
  // Apply move number m (face*3 + power) to this cube, in place.
  turn(m: number): Cube {
    const face = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.cornerMultiply(face).edgeMultiply(face);
    return this;
  }
  apply(moves: number[]): Cube { for (const m of moves) this.turn(m); return this; }
  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  toFacelets(): string {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }
  // The inverse cube: undoing this cube's scramble.
  inverse(): Cube {
    const inv = new Cube();
    for (let i = 0; i < 8; i++) { inv.cp[this.cp[i]] = i; inv.co[this.cp[i]] = (3 - this.co[i]) % 3; }
    for (let i = 0; i < 12; i++) { inv.ep[this.ep[i]] = i; inv.eo[this.ep[i]] = this.eo[i]; }
    return inv;
  }
  static fromFacelets(s: string): Cube | null {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set<number>();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j); c.cp[i] = j; c.co[i] = ori;
    }
    const seenE = new Set<number>();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j); c.ep[i] = j; c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
// Invert a move sequence: reverse the order and invert each move.
const invertMoves = (moves: number[]): number[] =>
  moves.map((m) => ((m / 3) | 0) * 3 + (m % 3 === 0 ? 2 : m % 3 === 2 ? 0 : 1)).reverse();

// ------------------------------------------------------------------ coordinates
// Small binomial coefficients, for the combination part of permutation indices.
const CNK = (n: number, k: number): number => {
  if (n < k || k < 0) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) { s *= i; s /= j; }
  return s;
};
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040];

// A permutation coordinate for the cubies lo..hi (count m) among N slots.
// index = combination * m! + lehmer, where combination ranks which slots hold
// the tracked cubies (combinadic) and lehmer ranks their order in slot order.
// set/get are exact inverses over [0, size). size is the full range, except
// for URtoDF where it is the subgroup range 20160: inside the phase-2 subgroup
// the tracked edges sit in slots 0..7, so the combination stays under 28 and
// the coordinate under 20160 — the search only ever reads it there, and only
// advances it with phase-2 moves, which keep it there. The "slice" of an
// FRtoBR index is index/24.
function permCoord(slots: number, lo: number, hi: number, corners: boolean, size: number) {
  const m = hi - lo + 1;
  const fact = FACT[m];
  const permOf = (c: Cube): number[] => (corners ? c.cp : c.ep);
  return {
    size,
    get(c: Cube): number {
      const perm = permOf(c);
      const seq: number[] = [];
      let comb = 0; let x = 0;
      for (let j = 0; j < slots; j++) {
        if (lo <= perm[j] && perm[j] <= hi) { comb += CNK(j, x + 1); seq.push(perm[j]); x++; }
      }
      let lehmer = 0;
      const rest = seq.slice();
      for (let j = 0; j < m; j++) {
        const v = seq[j];
        let smaller = 0;
        for (let t = 0; t < rest.length; t++) if (rest[t] < v) smaller++;
        lehmer = lehmer * (m - j) + smaller;
        rest.splice(rest.indexOf(v), 1);
      }
      return comb * fact + lehmer;
    },
    set(c: Cube, index: number): Cube {
      const perm = permOf(c);
      for (let i = 0; i < slots; i++) perm[i] = -1;
      let b = index % fact;
      let a = (index / fact) | 0;
      // Decode the Lehmer code into the order of the tracked cubies: the
      // factorial number system, least significant digit first.
      const digits: number[] = new Array(m).fill(0);
      for (let r = 2; r <= m; r++) { digits[m - r] = b % r; b = (b / r) | 0; }
      const ids: number[] = [];
      for (let i = lo; i <= hi; i++) ids.push(i);
      const pool = ids.slice();
      const order: number[] = [];
      for (let j = 0; j < m; j++) order.push(pool.splice(digits[j], 1)[0]);
      // Decode the combinadic into the slots that hold them.
      const chosen: number[] = [];
      for (let j = m - 1; j >= 0; j--) {
        let s = j;
        while (CNK(s + 1, j + 1) <= a) s++;
        chosen.push(s);
        a -= CNK(s, j + 1);
      }
      chosen.reverse();
      for (let j = 0; j < m; j++) perm[chosen[j]] = order[j];
      return c;
    },
  };
}

const COORD = {
  twist: {
    size: 2187,
    get(c: Cube): number { let v = 0; for (let i = 0; i <= 6; i++) v = 3 * v + c.co[i]; return v; },
    set(c: Cube, v: number): Cube {
      let parity = 0;
      for (let i = 6; i >= 0; i--) { const o = v % 3; v = (v / 3) | 0; c.co[i] = o; parity += o; }
      c.co[7] = (3 - (parity % 3)) % 3; return c;
    },
  },
  flip: {
    size: 2048,
    get(c: Cube): number { let v = 0; for (let i = 0; i <= 10; i++) v = 2 * v + c.eo[i]; return v; },
    set(c: Cube, v: number): Cube {
      let parity = 0;
      for (let i = 10; i >= 0; i--) { const o = v % 2; v = (v / 2) | 0; c.eo[i] = o; parity += o; }
      c.eo[11] = (2 - (parity % 2)) % 2; return c;
    },
  },
  URFtoDLF: permCoord(8, 0, 5, true, 20160),
  URtoUL: permCoord(12, 0, 2, false, 1320),
  UBtoDF: permCoord(12, 3, 5, false, 1320),
  URtoDF: permCoord(12, 0, 5, false, 20160),
  FRtoBR: permCoord(12, 8, 11, false, 11880),
};

const cornerParity = (c: Cube): number => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
};

// ------------------------------------------------------------------ tables
// Sizes of the coordinates.
const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRtoBR = 11880;
const N_SLICE = 495; // the slice part of FRtoBR (which 4 edges sit in the slice)
const N_URFtoDLF = 20160;
const N_URtoDF = 20160;
const N_URtoUL = 1320;
const N_UBtoDF = 1320;

// Phase 2 moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;
// Parity flips when a phase-2 move is applied (quarter turns of U/D flip it).
const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

// Moves allowed after a move of face f: never the same face twice running, and
// opposite faces only in the order U D, R L, F B. `last` 6 means "no last move".
function nextMoves(moves: number[]): Int8Array[] {
  const out: Int8Array[] = [];
  for (let last = 0; last <= 6; last++) {
    const list: number[] = [];
    for (const m of moves) {
      const face = (m / 3) | 0;
      if (last === 6 || (face !== last && face !== last - 3)) list.push(m);
    }
    out.push(Int8Array.from(list));
  }
  return out;
}
const NEXT1 = nextMoves(Array.from({ length: 18 }, (_, m) => m));
const NEXT2 = nextMoves(MOVES2);

interface Tables {
  twist: Int32Array; flip: Int32Array; frtobr: Int32Array; slice: Int32Array;
  urftodlf: Int32Array; urtodf: Int32Array; urtoul: Int32Array; ubtodf: Int32Array;
  merge: Int32Array;
  sliceFlip: Uint8Array; sliceTwist: Uint8Array;
  sliceURFtoDLFParity: Uint8Array; sliceURtoDFParity: Uint8Array;
}

// Build a move table for one coordinate: table[i*18 + m] is the coordinate
// after applying move m to the cube that coordinate i names.
function moveTable(
  coord: { size: number; get(c: Cube): number; set(c: Cube, v: number): Cube },
): Int32Array {
  const table = new Int32Array(coord.size * 18);
  const cube = new Cube();
  for (let i = 0; i < coord.size; i++) {
    coord.set(cube, i);
    for (let face = 0; face < 6; face++) {
      for (let power = 0; power < 3; power++) {
        // One quarter turn of the face (both halves; the coordinate reads
        // only the half it tracks, so the other half's state is irrelevant).
        cube.cornerMultiply(BASIC[face]).edgeMultiply(BASIC[face]);
        table[i * 18 + face * 3 + power] = coord.get(cube);
      }
      cube.cornerMultiply(BASIC[face]).edgeMultiply(BASIC[face]);
    }
  }
  return table;
}

// The slice transition depends only on the slice itself, not on how the slice
// edges are ordered inside it, so it is read off the FRtoBR table at the
// representative with sub-coordinate 0.
function sliceTable(frtobr: Int32Array): Int32Array {
  const table = new Int32Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++)
    for (let m = 0; m < 18; m++) table[s * 18 + m] = (frtobr[s * 24 * 18 + m] / 24) | 0;
  return table;
}

// Breadth-first distances from `start` over a state space, with
// `next(state, move)` giving the neighbour. 255 means unreachable (never
// happens here). Moves are reversible, so the distance from the start is the
// distance to the start.
function pruningTable(size: number, moves: number[], next: (state: number, move: number) => number, start = 0): Uint8Array {
  const table = new Uint8Array(size).fill(255);
  table[start] = 0;
  const queue = new Int32Array(size);
  let head = 0; let tail = 0;
  queue[tail++] = start;
  while (head < tail) {
    const s = queue[head++];
    const d = table[s] + 1;
    for (const m of moves) {
      const t = next(s, m);
      if (table[t] === 255) { table[t] = d; queue[tail++] = t; }
    }
  }
  return table;
}

function buildTables(): Tables {
  const twist = moveTable(COORD.twist);
  const flip = moveTable(COORD.flip);
  const frtobr = moveTable(COORD.FRtoBR);
  const slice = sliceTable(frtobr);
  const urftodlf = moveTable(COORD.URFtoDLF);
  const urtodf = moveTable(COORD.URtoDF);
  const urtoul = moveTable(COORD.URtoUL);
  const ubtodf = moveTable(COORD.UBtoDF);
  // Merge the two half-edge coordinates into the full URtoDF coordinate.
  const merge = new Int32Array(336 * 336);
  const a = new Cube(); const b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.URtoUL.set(a, x);
      COORD.UBtoDF.set(b, y);
      let bad = false;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { bad = true; break; }
          b.ep[i] = a.ep[i];
        }
      }
      merge[x * 336 + y] = bad ? -1 : COORD.URtoDF.get(b);
    }
  }
  const all18 = Array.from({ length: 18 }, (_, m) => m);
  // Phase-1 pruning tables: the goal is the subgroup, where flip and twist
  // are 0 and the slice is the subgroup slice (494 in this ranking: the slice
  // edges sit in the slice slots), so the breadth-first search starts there.
  const GOAL_SLICE = 494;
  const sliceFlip = pruningTable(N_SLICE * N_FLIP, all18, (i, m) => {
    const sl = i % N_SLICE; const fl = (i / N_SLICE) | 0;
    return flip[fl * 18 + m] * N_SLICE + slice[sl * 18 + m];
  }, GOAL_SLICE);
  const sliceTwist = pruningTable(N_SLICE * N_TWIST, all18, (i, m) => {
    const sl = i % N_SLICE; const tw = (i / N_SLICE) | 0;
    return twist[tw * 18 + m] * N_SLICE + slice[sl * 18 + m];
  }, GOAL_SLICE);
  // Phase-2 pruning tables: the state is (permutation coordinate, sub, parity)
  // where sub (0..23) is the permutation of the slice edges inside the slice.
  // Inside the subgroup the slice set is fixed (combination 494 in this
  // ranking), so the sub transition is read off the FRtoBR table at the
  // representative with that slice: coordinate 494*24 + sub.
  const SUB_SLICE = 494;
  const subOf = (sub: number, m: number): number => frtobr[(SUB_SLICE * 24 + sub) * 18 + m] % 24;
  const sliceURFtoDLFParity = pruningTable(24 * N_URFtoDLF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const sub = ((i / 2) | 0) % 24;
    const c = (i / 2 / 24) | 0;
    return (urftodlf[c * 18 + m] * 24 + subOf(sub, m)) * 2 + PARITY_MOVE[parity][m];
  });
  const sliceURtoDFParity = pruningTable(24 * N_URtoDF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const sub = ((i / 2) | 0) % 24;
    const c = (i / 2 / 24) | 0;
    return (urtodf[c * 18 + m] * 24 + subOf(sub, m)) * 2 + PARITY_MOVE[parity][m];
  });
  return { twist, flip, frtobr, slice, urftodlf, urtodf, urtoul, ubtodf, merge, sliceFlip, sliceTwist, sliceURFtoDLFParity, sliceURtoDFParity };
}

// ------------------------------------------------------------------ the search
// Kociemba's two phases: phase 1 reaches the subgroup <U, D, R2, F2, L2, B2>
// (all corners and edges oriented, slice edges in the slice) by iterative
// deepening; for each phase-1 solution, phase 2 finishes inside the subgroup.
// The search is exhaustive within the given phase-1 depth range, so with no
// node cap it returns the shortest two-phase solution in that range.
interface SearchOpts { maxLength: number; d1min: number; d1max: number; nodes: number; first: boolean }

function solveWith(T: Tables, cube: Cube, opts: SearchOpts): { moves: number[] | null; nodes: number } {
  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.FRtoBR.get(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = COORD.URFtoDLF.get(cube);
  const urtoul0 = COORD.URtoUL.get(cube);
  const ubtodf0 = COORD.UBtoDF.get(cube);

  const path = new Int8Array(64);
  let best: number[] | null = null;
  let bestLen = opts.maxLength + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip: number, twist: number, sl: number): number =>
    Math.max(T.sliceFlip[N_SLICE * flip + sl], T.sliceTwist[N_SLICE * twist + sl]);
  const dist2 = (urtodf: number, urftodlf: number, fr: number, parity: number): number =>
    Math.max(
      T.sliceURtoDFParity[(24 * urtodf + (fr % 24)) * 2 + parity],
      T.sliceURFtoDLFParity[(24 * urftodlf + (fr % 24)) * 2 + parity],
    );

  function phase2(depth: number, togo: number, urtodf: number, urftodlf: number, fr: number, parity: number, last: number): boolean {
    if (++spent > opts.nodes) { stop = true; return false; }
    if (togo === 0) return dist2(urtodf, urftodlf, fr, parity) === 0;
    if (dist2(urtodf, urftodlf, fr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.urtodf[urtodf * 18 + m], T.urftodlf[urftodlf * 18 + m], T.frtobr[fr * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1: number): void {
    let urftodlf = urftodlf0;
    let fr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.urftodlf[urftodlf * 18 + m];
      fr = T.frtobr[fr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urtoul = T.urtoul[urtoul * 18 + m];
      ubtodf = T.ubtodf[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, fr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, fr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (opts.first) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth: number, togo: number, flip: number, twist: number, sl: number, last: number): void {
    if (++spent > opts.nodes) { stop = true; return; }
    if (togo === 0) {
      // Skip phase-1 solutions whose last move is a phase-2 move: the same
      // full solution is found with that move counted in phase 2 instead.
      if (dist1(flip, twist, sl) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, sl) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], T.slice[sl * 18 + m], (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = opts.d1min; d1 <= opts.d1max && d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: spent };
}

// ------------------------------------------------------------------ rotations
// A rotation of the whole cube, as a permutation of the 54 facelets plus a
// renaming of the face letters. Built from 3D coordinates: each facelet has a
// position and an outward normal; a rotation moves both. The 24 rotations are
// generated by composing 90-degree turns about the F axis and the R axis.
// Solving a rotated cube and mapping the moves back (through the inverse face
// map) solves the original cube — the two-phase search then runs under a
// different choice of phase-1 axis.
function faceletCoord(idx: number): { p: number[]; n: number[] } {
  const f = (idx / 9) | 0; const r = ((idx % 9) / 3) | 0; const c = idx % 3;
  switch (f) {
    case 0: return { p: [c - 1, 1, r - 1], n: [0, 1, 0] };   // U, rows run B -> F
    case 1: return { p: [1, 1 - r, 1 - c], n: [1, 0, 0] };   // R, rows U -> D, cols F -> B
    case 2: return { p: [c - 1, 1 - r, 1], n: [0, 0, 1] };   // F, rows U -> D, cols L -> R
    case 3: return { p: [c - 1, -1, 1 - r], n: [0, -1, 0] }; // D, rows run F -> B
    case 4: return { p: [-1, 1 - r, c - 1], n: [-1, 0, 0] }; // L, rows U -> D, cols B -> F
    default: return { p: [1 - c, 1 - r, -1], n: [0, 0, -1] };// B, rows U -> D, cols R -> L
  }
}

interface Rotation { perm: number[]; faceMap: number[]; invFaceMap: number[] }

function buildRotations(): Rotation[] {
  const coords = Array.from({ length: 54 }, (_, i) => faceletCoord(i));
  const key = (p: number[], n: number[]) => p.join(',') + '|' + n.join(',');
  const indexOf = new Map(coords.map((c, i) => [key(c.p, c.n), i]));
  const rotZ = ([x, y, z]: number[]): number[] => [y, -x, z]; // 90 deg about the F axis
  const rotX = ([x, y, z]: number[]): number[] => [x, -z, y]; // 90 deg about the R axis
  const compose = (a: (v: number[]) => number[], b: (v: number[]) => number[]) => (v: number[]) => a(b(v));
  const seen = new Set<string>();
  const rots: Rotation[] = [];
  const add = (fn: (v: number[]) => number[]): boolean => {
    const perm = new Array(54);
    for (let i = 0; i < 54; i++) {
      const c = coords[i];
      const j = indexOf.get(key(fn(c.p), fn(c.n)));
      if (j === undefined) return false;
      perm[i] = j;
    }
    const k = perm.join(',');
    if (seen.has(k)) return false;
    seen.add(k);
    const normals = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
    const faceMap = normals.map((n) => {
      const rn = fn(n);
      return normals.findIndex((m) => m[0] === rn[0] && m[1] === rn[1] && m[2] === rn[2]);
    });
    const invFaceMap = new Array(6);
    for (let f = 0; f < 6; f++) invFaceMap[faceMap[f]] = f;
    rots.push({ perm, faceMap, invFaceMap });
    return true;
  };
  add((v) => v);
  let frontier: ((v: number[]) => number[])[] = [(v) => v];
  while (frontier.length > 0) {
    const next: ((v: number[]) => number[])[] = [];
    for (const g of frontier) for (const h of [rotZ, rotX]) {
      const f = compose(h, g);
      if (add(f)) next.push(f);
    }
    frontier = next;
  }
  return rots;
}

// Relabel a facelet string by a rotation: the facelet at position i moves to
// position perm[i], and its letter is renamed by the face map.
function rotateFacelets(s: string, rot: Rotation): string {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[rot.perm[i]] = FACES[rot.faceMap[FACES.indexOf(s[i])]];
  return out.join('');
}
const mapMovesBy = (moves: number[], mp: number[]): number[] => moves.map((m) => mp[(m / 3) | 0] * 3 + (m % 3));

// ------------------------------------------------------------------ driver
// Node budgets are generous safety valves: the searches below are complete
// enumerations and normally finish far inside them. Budgets are counted in
// search nodes, never in wall-clock time, so two runs write identical bytes.
const CAP11_NODES = 100000000;
const D12_NODES = 40000000;

function solveCube(T: Tables, axes: Rotation[], cube: Cube): { len: number; moves: number[] } | null {
  const facelets = cube.toFacelets();
  let bestLen = 99;
  let bestMoves: number[] | null = null;
  for (const rot of axes) {
    const c = Cube.fromFacelets(rotateFacelets(facelets, rot));
    if (c === null) continue;
    const r = solveWith(T, c, { maxLength: Math.min(22, bestLen), d1min: 0, d1max: 11, nodes: CAP11_NODES, first: false });
    if (r.moves !== null && r.moves.length < bestLen) {
      bestLen = r.moves.length;
      bestMoves = mapMovesBy(r.moves, rot.invFaceMap);
    }
  }
  if (bestMoves === null) return null;
  return { len: bestLen, moves: bestMoves };
}

function solveOne(T: Tables, axes: Rotation[], cube: Cube): number[] {
  // Stage 1: phase-1 depth <= 11 on the cube and on its inverse, all 3 axes.
  const orig = solveCube(T, axes, cube);
  const invCube = cube.inverse();
  const inv = solveCube(T, axes, invCube);
  let bestLen = 99;
  let bestMoves: number[] | null = null;
  if (orig !== null) { bestLen = orig.len; bestMoves = orig.moves; }
  if (inv !== null && inv.len < bestLen) { bestLen = inv.len; bestMoves = invertMoves(inv.moves); }
  // Stage 2: phase-1 depth exactly 12 on the original cube, under all
  // three axes. (The inverse's depth-12 gains were measured to be nil on
  // the practice set, so only the original is extended.)
  for (const axis of axes) {
    if (bestLen <= 1) break;
    const rotated = Cube.fromFacelets(rotateFacelets(cube.toFacelets(), axis));
    if (rotated === null) continue;
    const r = solveWith(T, rotated, { maxLength: bestLen - 1, d1min: 12, d1max: 12, nodes: D12_NODES, first: false });
    if (r.moves !== null && r.moves.length < bestLen) {
      bestLen = r.moves.length;
      bestMoves = mapMovesBy(r.moves, axis.invFaceMap);
    }
  }
  if (bestMoves !== null) {
    // Verify by replay; a bug must never ship an unsolved cube.
    const check = Cube.fromFacelets(cube.toFacelets());
    if (check !== null && check.apply(bestMoves).isSolved()) return bestMoves;
  }
  // Fallback: the first solution the search finds (phase-1 depth <= 13).
  const fb = solveWith(T, cube, { maxLength: 22, d1min: 0, d1max: 13, nodes: CAP11_NODES, first: true });
  if (fb.moves !== null) {
    const check = Cube.fromFacelets(cube.toFacelets());
    if (check !== null && check.apply(fb.moves).isSolved()) return fb.moves;
  }
  return [];
}

function main(): void {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const T = buildTables();
  const rotations = buildRotations();
  // One rotation per phase-1 axis: identity (U/D axis), first with U -> R
  // (R/L axis), first with U -> F (F/B axis).
  const axes: Rotation[] = [rotations[0]];
  for (const rot of rotations) if (rot.faceMap[0] === 1) { axes.push(rot); break; }
  for (const rot of rotations) if (rot.faceMap[0] === 2) { axes.push(rot); break; }
  for (const id of readdirSync(I).sort()) {
    let moves: number[] = [];
    try {
      const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
      const cube = Cube.fromFacelets(text);
      if (cube !== null) moves = solveOne(T, axes, cube);
    } catch {
      moves = [];
    }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), (moves.map(moveName).join(' ') + '\n'));
  }
}

main();
