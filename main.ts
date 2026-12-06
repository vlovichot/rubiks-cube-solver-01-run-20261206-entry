// Rubik's Cube solver for rubiks-cube-solver-01-run-20261206.
// Hand-written Kociemba two-phase solver (Node 22, no dependencies).
//
// The task: solve 10 scrambled 3x3 cubes in one run, writing each answer to
// /output/<id>/solution.txt. Scrambles are 16-18 face turns; par is the
// scramble length minus 2, so short solutions score best.
//
// Method: classic two-phase search.
//   Phase 1 searches (twist, flip, E-slice) coordinates until the cube is in
//   the subgroup G1 (all pieces oriented, E-slice edges in the E-slice).
//   Phase 2 solves inside G1 with only U/D quarter turns and R/L/F/B half
//   turns, searching (corner permutation, UD-edge permutation, E-slice
//   permutation) coordinates.
// Both phases are iterative-deepening depth-first search guided by pruning
// tables built at startup by breadth-first search from the solved state.
// All budgets are node counts, never wall-clock reads, so two runs of the
// program on the same set produce byte-identical output.
//
// Move numbering: m = face*3 + power, faces U,R,F,D,L,B = 0..5, power 0 a
// quarter turn, 1 a half turn, 2 a counter-quarter turn. The six face turns
// below are the competition's own move definitions (the subject's cube model:
// a clockwise quarter turn of the named face as seen looking at it).

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const POW = ['', '2', "'"];

// --- The six basic quarter turns (cubie permutations + orientation deltas) ---
// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR,
// DF, DL, DB, FR, FL, BL, BR.
const BASIC_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const BASIC_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BASIC_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// --- Facelet layout (Kociemba order: U, R, F, D, L, B, row by row) ---
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// --- Small combinatorics helpers ---
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array(13).fill(0));
  for (let k = 0; k <= 12; k++) {
    CNK[n][k] = k < 0 || k > n ? 0 : k === 0 || k === n ? 1 : CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}

function permRank(p, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}

function permUnrank(idx, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const c = (idx / f) | 0;
    idx -= c * f;
    p[i] = avail.splice(c, 1)[0];
  }
  return p;
}

// --- Cubie <-> facelet string ---
function fromFacelets(s) {
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    const col =
      s[CORNER_FACELET[i][ori]] + s[CORNER_FACELET[i][(ori + 1) % 3]] + s[CORNER_FACELET[i][(ori + 2) % 3]];
    cp[i] = CORNER_COLOR.indexOf(col);
    co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.indexOf(a + b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.indexOf(b + a);
      o = 1;
    }
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// Apply move m (face*3+power) to a cubie; returns a fresh cubie object.
function applyMove(c, m) {
  const f = (m / 3) | 0;
  const pw = m % 3;
  let { cp, co, ep, eo } = c;
  for (let k = 0; k <= pw; k++) {
    const bcp = BASIC_CP[f];
    const bco = BASIC_CO[f];
    const bep = BASIC_EP[f];
    const beo = BASIC_EO[f];
    const ncp = new Array(8);
    const nco = new Array(8);
    const nep = new Array(12);
    const neo = new Array(12);
    for (let i = 0; i < 8; i++) {
      const s = bcp[i];
      ncp[i] = cp[s];
      nco[i] = (co[s] + bco[i]) % 3;
    }
    for (let i = 0; i < 12; i++) {
      const s = bep[i];
      nep[i] = ep[s];
      neo[i] = (eo[s] + beo[i]) % 2;
    }
    cp = ncp;
    co = nco;
    ep = nep;
    eo = neo;
  }
  return { cp, co, ep, eo };
}

function applyMoves(c, moves) {
  let cur = c;
  for (const m of moves) cur = applyMove(cur, m);
  return cur;
}

// --- Coordinates ---
// twist: corner orientations as a base-3 number over the first 7 corners.
// flip: edge orientations as a base-2 number over the first 11 edges.
// slice: combinadic rank of the 4 E-slice edge positions (0 = solved).
function twistOf(co) {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + co[i];
  return t;
}
function twistToCo(t) {
  const co = new Array(8);
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    co[i] = t % 3;
    t = (t / 3) | 0;
    sum += co[i];
  }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function flipOf(eo) {
  let f = 0;
  for (let i = 10; i >= 0; i--) f = f * 2 + eo[i];
  return f;
}
function flipToEo(f) {
  const eo = new Array(12);
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    eo[i] = f % 2;
    f = f >> 1;
    sum += eo[i];
  }
  eo[11] = sum % 2;
  return eo;
}
function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  const r = CNK[pos[0]][1] + CNK[pos[1]][2] + CNK[pos[2]][3] + CNK[pos[3]][4];
  return 494 - r; // identity (edges 8..11 at positions 8..11) maps to 0
}
function sliceToEp(s) {
  let c = 494 - s;
  const pos = new Array(4);
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (n + 1 <= 11 && CNK[n + 1][k] <= c) n++;
    pos[k - 1] = n;
    c -= CNK[n][k];
  }
  const ep = new Array(12);
  let u = 0;
  for (let i = 0; i < 12; i++) {
    if (pos.includes(i)) continue;
    ep[i] = u++;
  }
  for (let j = 0; j < 4; j++) ep[pos[j]] = 8 + j;
  return ep;
}
function cpIdxOf(cp) {
  return permRank(cp, 8);
}
function epUDIdxOf(ep) {
  return permRank(ep.slice(0, 8), 8);
}
function slicePermIdxOf(ep) {
  return permRank([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8], 4);
}

// Phase-2 moves: U, U2, U', D, D2, D', R2, L2, F2, B2.
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// --- Pruning tables ---
// Combined-coordinate tables, built by breadth-first search from the solved
// state: (twist, slice) and (flip, slice) for phase 1, (corner permutation,
// E-slice permutation) and (UD-edge permutation, E-slice permutation) for
// phase 2. A combined table bounds the true distance far more tightly than
// the single-coordinate tables, which is what makes the search fast.
let TS_PRUNE;
let FS_PRUNE;
let CPSP_PRUNE;
let EPSP_PRUNE;

const ID_CP = [0, 1, 2, 3, 4, 5, 6, 7];
const ID_EP = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const ZERO_CO = [0, 0, 0, 0, 0, 0, 0, 0];
const ZERO_EO = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

// Breadth-first distances over pairs (a, b); state index a * sizeB + b.
// Unreachable pairs stay -1 (they never occur in a real search: every state
// the search meets is reachable from solved by the same moves).
function buildPairPrune(moveA, sizeA, moveB, sizeB, nMoves) {
  const total = sizeA * sizeB;
  const pr = new Int8Array(total).fill(-1);
  pr[0] = 0;
  const q = new Int32Array(total);
  let qh = 0;
  let qt = 0;
  q[qt++] = 0;
  while (qh < qt) {
    const s = q[qh++];
    const a = (s / sizeB) | 0;
    const b = s - a * sizeB;
    const d = pr[s] + 1;
    const baseA = a * nMoves;
    const baseB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveA[baseA + m] * sizeB + moveB[baseB + m];
      if (pr[ns] < 0) {
        pr[ns] = d;
        q[qt++] = ns;
      }
    }
  }
  return pr;
}

// --- Pattern database for phase 2 ---
// A third phase-2 bound: the exact distance to bring four chosen corners
// (URF, UFL, ULB, UBR) and four chosen UD edges (UR, UF, UL, UB) home,
// jointly. The (corner permutation, slice) and (edge permutation, slice)
// tables each ignore half the state; this one sees the two halves together,
// so the max of the three bounds is tighter than either alone. The database
// is indexed by the partial-permutation ranks of the four corners' and four
// edges' positions among the eight UD slots.
function pRank(pos) {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  let idx = 0;
  for (let i = 0; i < 4; i++) {
    const r = avail.indexOf(pos[i]);
    idx = idx * (8 - i) + r;
    avail.splice(r, 1);
  }
  return idx;
}
function pUnrank(idx) {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  const pos = new Array(4);
  const radices = [210, 30, 5, 1];
  for (let i = 0; i < 4; i++) {
    const r = (idx / radices[i]) | 0;
    idx -= r * radices[i];
    pos[i] = avail.splice(r, 1)[0];
  }
  return pos;
}
function cornerPos4(cp) {
  const pos = new Array(4);
  for (let p = 0; p < 8; p++) if (cp[p] < 4) pos[cp[p]] = p;
  return pos;
}
function edgePos4(ep) {
  const pos = new Array(4);
  for (let p = 0; p < 8; p++) if (ep[p] < 4) pos[ep[p]] = p;
  return pos;
}

let C4_MOVE;
let E4_MOVE;
let PDB_PRUNE;
// PDB index of a corner/edge permutation, for the lookup in the search.
let C4_FROM_CP;
let E4_FROM_EP;

function h2(cpI, epI, spI) {
  const a = CPSP_PRUNE[cpI * 24 + spI];
  const b = EPSP_PRUNE[epI * 24 + spI];
  const c = PDB_PRUNE[C4_FROM_CP[cpI] * 1680 + E4_FROM_EP[epI]];
  return a > b ? (a > c ? a : c) : b > c ? b : c;
}

// --- Move tables (built once at startup by simulating the moves) ---
let TWIST_MOVE;
let FLIP_MOVE;
let SLICE_MOVE;
let CP_MOVE;
let EP_MOVE;
let SLICEPERM_MOVE;

function buildTables() {
  TWIST_MOVE = new Uint16Array(2187 * 18);
  FLIP_MOVE = new Uint16Array(2048 * 18);
  SLICE_MOVE = new Uint16Array(495 * 18);
  for (let t = 0; t < 2187; t++) {
    const c = { cp: ID_CP, co: twistToCo(t), ep: ID_EP, eo: ZERO_EO };
    for (let m = 0; m < 18; m++) TWIST_MOVE[t * 18 + m] = twistOf(applyMove(c, m).co);
  }
  for (let f = 0; f < 2048; f++) {
    const c = { cp: ID_CP, co: ZERO_CO, ep: ID_EP, eo: flipToEo(f) };
    for (let m = 0; m < 18; m++) FLIP_MOVE[f * 18 + m] = flipOf(applyMove(c, m).eo);
  }
  for (let s = 0; s < 495; s++) {
    const c = { cp: ID_CP, co: ZERO_CO, ep: sliceToEp(s), eo: ZERO_EO };
    for (let m = 0; m < 18; m++) SLICE_MOVE[s * 18 + m] = sliceOf(applyMove(c, m).ep);
  }
  CP_MOVE = new Uint16Array(40320 * 10);
  EP_MOVE = new Uint16Array(40320 * 10);
  SLICEPERM_MOVE = new Uint8Array(24 * 10);
  for (let i = 0; i < 40320; i++) {
    const cp = permUnrank(i, 8);
    const c1 = { cp, co: ZERO_CO, ep: ID_EP, eo: ZERO_EO };
    for (let k = 0; k < 10; k++) CP_MOVE[i * 10 + k] = cpIdxOf(applyMove(c1, PHASE2_MOVES[k]).cp);
    const ep = permUnrank(i, 8).concat([8, 9, 10, 11]);
    const c2 = { cp: ID_CP, co: ZERO_CO, ep, eo: ZERO_EO };
    for (let k = 0; k < 10; k++) EP_MOVE[i * 10 + k] = epUDIdxOf(applyMove(c2, PHASE2_MOVES[k]).ep);
  }
  for (let i = 0; i < 24; i++) {
    const ep = ID_EP.slice(0, 8).concat(permUnrank(i, 4).map((v) => v + 8));
    const c = { cp: ID_CP, co: ZERO_CO, ep, eo: ZERO_EO };
    for (let k = 0; k < 10; k++) SLICEPERM_MOVE[i * 10 + k] = slicePermIdxOf(applyMove(c, PHASE2_MOVES[k]).ep);
  }
  TS_PRUNE = buildPairPrune(TWIST_MOVE, 2187, SLICE_MOVE, 495, 18);
  FS_PRUNE = buildPairPrune(FLIP_MOVE, 2048, SLICE_MOVE, 495, 18);
  CPSP_PRUNE = buildPairPrune(CP_MOVE, 40320, SLICEPERM_MOVE, 24, 10);
  EPSP_PRUNE = buildPairPrune(EP_MOVE, 40320, SLICEPERM_MOVE, 24, 10);
  // Pattern database: arrangements of four corners and four UD edges.
  C4_MOVE = new Uint16Array(1680 * 10);
  E4_MOVE = new Uint16Array(1680 * 10);
  for (let i = 0; i < 1680; i++) {
    const pos = pUnrank(i);
    const cp = new Array(8);
    let u = 4;
    for (let p = 0; p < 8; p++) cp[p] = -1;
    for (let c = 0; c < 4; c++) cp[pos[c]] = c;
    for (let p = 0; p < 8; p++) if (cp[p] < 0) cp[p] = u++;
    const c1 = { cp, co: ZERO_CO, ep: ID_EP, eo: ZERO_EO };
    for (let k = 0; k < 10; k++) C4_MOVE[i * 10 + k] = pRank(cornerPos4(applyMove(c1, PHASE2_MOVES[k]).cp));
    const ep = new Array(12);
    u = 4;
    for (let p = 0; p < 12; p++) ep[p] = -1;
    for (let e = 0; e < 4; e++) ep[pos[e]] = e;
    for (let p = 0; p < 8; p++) if (ep[p] < 0) ep[p] = u++;
    for (let p = 8; p < 12; p++) ep[p] = p;
    const c2 = { cp: ID_CP, co: ZERO_CO, ep, eo: ZERO_EO };
    for (let k = 0; k < 10; k++) E4_MOVE[i * 10 + k] = pRank(edgePos4(applyMove(c2, PHASE2_MOVES[k]).ep));
  }
  PDB_PRUNE = buildPairPrune(C4_MOVE, 1680, E4_MOVE, 1680, 10);
  C4_FROM_CP = new Uint16Array(40320);
  E4_FROM_EP = new Uint16Array(40320);
  for (let i = 0; i < 40320; i++) {
    C4_FROM_CP[i] = pRank(cornerPos4(permUnrank(i, 8)));
    E4_FROM_EP[i] = pRank(edgePos4(permUnrank(i, 8).concat([8, 9, 10, 11])));
  }
}

// --- Search budgets (node counts; deterministic across runs) ---
// The whole set shares TOTAL_NODES; each cube gets an equal share of what is
// left, so easy cubes leave budget for hard ones. Local speed is roughly ten
// million nodes a second, so this is a few seconds of search plus the
// one-off table build; the graded sandbox runs slower, which the margin
// below the 60 s wall absorbs.
const TOTAL_NODES = 60000000;
const ENUM_NODES_PER_DEPTH = 3000000;
const P1_SOLUTIONS_PER_DEPTH = 2000;
const CALL_NODES = 1000000;

let nodesUsed = 0;
let nodeCap = 0;
let aborted = false;

// --- Phase 1: depth-first search enumerating solutions at a fixed depth ---
// Move order for the enumeration. The first solutions a depth-first search
// finds share long prefixes, so one fixed order yields a correlated set; a
// second pass in reverse order reaches different branches for diversity.
let MOVE_ORDER = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
const p1Path = new Array(12);
let p1Solutions = [];
let p1Cap = 0;

function dfs1(tw, fl, sl, depth, maxDepth, lastFace) {
  if (aborted) return;
  if (nodesUsed >= nodeCap) {
    aborted = true;
    return;
  }
  nodesUsed++;
  if (depth === maxDepth) {
    if (tw === 0 && fl === 0 && sl === 0) p1Solutions.push(p1Path.slice(0, depth));
    return;
  }
  const h = Math.max(TS_PRUNE[tw * 495 + sl], FS_PRUNE[fl * 495 + sl]);
  if (depth + h > maxDepth) return;
  for (let oi = 0; oi < 18; oi++) {
    const m = MOVE_ORDER[oi];
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    p1Path[depth] = m;
    dfs1(TWIST_MOVE[tw * 18 + m], FLIP_MOVE[fl * 18 + m], SLICE_MOVE[sl * 18 + m], depth + 1, maxDepth, f);
    if (aborted || p1Solutions.length >= p1Cap) return;
  }
}

// --- Phase 2: iterative-deepening search for the shortest completion ---
const p2Path = new Array(18);
let p2Found = null;

function dfs2(cpI, epI, spI, depth, maxDepth, lastFace) {
  if (aborted || p2Found !== null) return;
  if (nodesUsed >= nodeCap) {
    aborted = true;
    return;
  }
  nodesUsed++;
  if (depth === maxDepth) {
    if (cpI === 0 && epI === 0 && spI === 0) p2Found = p2Path.slice(0, depth);
    return;
  }
  const h = h2(cpI, epI, spI);
  if (depth + h > maxDepth) return;
  for (let k = 0; k < 10; k++) {
    const m = PHASE2_MOVES[k];
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    p2Path[depth] = m;
    dfs2(CP_MOVE[cpI * 10 + k], EP_MOVE[epI * 10 + k], SLICEPERM_MOVE[spI * 10 + k], depth + 1, maxDepth, f);
    if (aborted || p2Found !== null) return;
  }
}

function phase2Search(cpI, epI, spI, limit) {
  const h0 = h2(cpI, epI, spI);
  for (let d = h0; d <= limit; d++) {
    p2Found = null;
    dfs2(cpI, epI, spI, 0, d, -1);
    if (p2Found !== null) return p2Found;
    if (aborted) return null;
  }
  return null;
}

// Merge adjacent same-face moves (U U -> U2, U U' -> nothing, ...).
function simplify(moves) {
  const st = [];
  for (const m of moves) {
    const f = (m / 3) | 0;
    const q = (m % 3) + 1;
    if (st.length > 0 && ((st[st.length - 1] / 3) | 0) === f) {
      const prev = st.pop();
      const q2 = (((prev % 3) + 1 + q) % 4);
      if (q2 !== 0) st.push(f * 3 + (q2 - 1));
    } else {
      st.push(m);
    }
  }
  return st;
}

function solveCube(facelets) {
  const cube = fromFacelets(facelets);
  const tw0 = twistOf(cube.co);
  const fl0 = flipOf(cube.eo);
  const sl0 = sliceOf(cube.ep);
  const h1 = Math.max(TS_PRUNE[tw0 * 495 + sl0], FS_PRUNE[fl0 * 495 + sl0]);
  // Phase 1: enumerate solutions at depths h1..12, deduplicated by the
  // resulting phase-2 state (many move sequences reach the same state).
  // Enumeration is capped at 45% of this cube's node share, so the probe
  // phase below always keeps a majority of the budget: a deep enumeration
  // that finds many candidates but leaves nothing to try them with scores 0.
  const shareEnd = nodeCap;
  const enumEnd = nodesUsed + (((shareEnd - nodesUsed) * 0.55) | 0);
  const seen = new Set();
  const cands = [];
  for (let d1 = h1; d1 <= 12; d1++) {
    if (nodesUsed >= enumEnd) break;
    const savedCap = nodeCap;
    for (let pass = 0; pass < 2; pass++) {
      MOVE_ORDER = pass === 0
        ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]
        : [17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0];
      const passNodes = pass === 0 ? (ENUM_NODES_PER_DEPTH * 2) / 3 : ENUM_NODES_PER_DEPTH / 3;
      const passCount = pass === 0 ? (P1_SOLUTIONS_PER_DEPTH * 2) / 3 : P1_SOLUTIONS_PER_DEPTH / 3;
      nodeCap = Math.min(savedCap, enumEnd, nodesUsed + (passNodes | 0));
      aborted = false;
      p1Solutions = [];
      p1Cap = passCount | 0;
      dfs1(tw0, fl0, sl0, 0, d1, -1);
      nodeCap = savedCap;
      aborted = false;
      for (const p1 of p1Solutions) {
        const mid = applyMoves(cube, p1);
        const cpI = cpIdxOf(mid.cp);
        const epI = epUDIdxOf(mid.ep);
        const spI = slicePermIdxOf(mid.ep);
        const key = cpI + ',' + epI + ',' + spI;
        if (seen.has(key)) continue;
        seen.add(key);
        const h2v = h2(cpI, epI, spI);
        cands.push({ d1, p1, cpI, epI, spI, h2: h2v });
      }
      if (nodesUsed >= enumEnd) break;
    }
    if (nodesUsed >= enumEnd) break;
  }
  nodeCap = shareEnd;
  // Phase 2: try the most promising candidates first (lowest lower bound on
  // the total), each with an optimal iterative-deepening search capped in
  // nodes; a candidate only counts if it beats the best total so far.
  cands.sort((a, b) => a.d1 + a.h2 - (b.d1 + b.h2) || a.d1 - b.d1);
  let best = null;
  let bestLen = Infinity;
  for (const cnd of cands) {
    if (nodesUsed >= nodeCap) break;
    const limit2 = best === null ? 18 : Math.min(18, bestLen - cnd.d1 - 1);
    if (limit2 < cnd.h2) continue;
    const savedCap = nodeCap;
    nodeCap = Math.min(nodeCap, nodesUsed + CALL_NODES);
    const p2 = phase2Search(cnd.cpI, cnd.epI, cnd.spI, limit2);
    const exhausted = nodesUsed >= savedCap;
    nodeCap = savedCap;
    aborted = false;
    if (p2 !== null) {
      const cand = simplify(cnd.p1.concat(p2));
      if (cand.length < bestLen) {
        best = cand;
        bestLen = cand.length;
      }
    }
    if (exhausted) break;
  }
  return best;
}

function moveName(m) {
  return FACES[(m / 3) | 0] + POW[m % 3];
}

// --- Main: solve every instance in /input, write /output/<id>/solution.txt ---
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildTables();
const ids = readdirSync(I).sort();
for (let ci = 0; ci < ids.length; ci++) {
  const id = ids[ci];
  const s = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const share = Math.ceil((TOTAL_NODES - nodesUsed) / (ids.length - ci));
  nodeCap = nodesUsed + share;
  aborted = false;
  const best = solveCube(s);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), best !== null ? best.map(moveName).join(' ') + '\n' : '\n');
}
