// Two-phase Kociemba solver for rubiks-cube-solver-01-run-20261206.
// A fresh implementation of Herbert Kociemba's two-phase algorithm, written for this entry.
//
// One run answers the whole set (10 cubes) inside a fixed amount of work: every search is
// budgeted by nodes counted, never by the wall clock, so two runs write the same bytes.
// Phase 1 drives a cube into the subgroup H = <U, D, R2, F2, L2, B2> (all edges and corners
// oriented, the four UD-slice edges in the slice); phase 2 finishes it inside H. Both phases
// are iterative-deepening searches over exact depths, pruned by pair pruning tables that are
// built once at start-up by breadth-first search. Unlike a first-solution solver, the search
// keeps going after its first solution and only accepts strictly shorter totals, until the
// per-cube node budget is spent, so the answers are well under the 22-move first-solution
// length on most cubes. No solution for a practice cube is stored anywhere: the program only
// ever solves the cubes it is handed.
//
// Run: node main.ts  (Node 22; reads /input/<id>/cube.txt, writes /output/<id>/solution.txt)
//   MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR stand in for /input and /output outside a sandbox.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- the cube
// Faces U R F D L B; a move is face*3 + power (0 quarter turn, 1 half, 2 counter-quarter).
// The six face turns as cubie permutations and orientation changes (the competition's subject
// definition: generator/subject/cube.mjs in the kit, the same move set the checker replays).
const FACES = 'URFDLB';
const BCP = [
  [3, 0, 1, 2, 4, 5, 6, 7], [4, 1, 2, 0, 7, 5, 6, 3], [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4], [0, 2, 6, 3, 4, 1, 5, 7], [0, 1, 3, 7, 4, 5, 2, 6],
];
const BCO = [
  [0, 0, 0, 0, 0, 0, 0, 0], [2, 0, 0, 1, 1, 0, 0, 2], [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0], [0, 1, 2, 0, 0, 2, 1, 0], [0, 0, 1, 2, 0, 0, 2, 1],
];
const BEP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BEO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// The composed action of each of the 18 moves: applying move m to a cubie (cp, co, ep, eo) gives
// cp'[i] = cp[MCP[m][i]], co'[i] = (co[MCP[m][i]] + MCO[m][i]) % 3, and likewise for the edges.
const MCP = [], MCO = [], MEP = [], MEO = [];
for (let m = 0; m < 18; m++) {
  const f = (m / 3) | 0, n = (m % 3) + 1;
  let cp = [0, 1, 2, 3, 4, 5, 6, 7], co = [0, 0, 0, 0, 0, 0, 0, 0];
  let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let k = 0; k < n; k++) {
    const P = BCP[f], D = BCO[f], Q = BEP[f], E = BEO[f];
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let i = 0; i < 8; i++) { ncp[i] = cp[P[i]]; nco[i] = (co[P[i]] + D[i]) % 3; }
    for (let i = 0; i < 12; i++) { nep[i] = ep[Q[i]]; neo[i] = (eo[Q[i]] + E[i]) & 1; }
    cp = ncp; co = nco; ep = nep; eo = neo;
  }
  MCP.push(cp); MCO.push(co); MEP.push(ep); MEO.push(eo);
}

// Phase 2's moves: U, U2, U', D, D2, D', R2, L2, F2, B2.
const MOVES2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// ---------------------------------------------------------------- coordinates
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = Array.from({ length: 13 }, () => [1, 0, 0, 0, 0]);
for (let n = 1; n <= 12; n++) for (let k = 1; k <= 4; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];

// The slice coordinate is the combination index of the four positions the UD-slice edges
// occupy, counted so the solved cube (slice edges home, positions 8..11) is 0: the raw
// combination index of {8,9,10,11} is 494, so the coordinate is 494 minus that index.
const twistOf = (co) => { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; };
const flipOf = (eo) => { let f = 0; for (let i = 10; i >= 0; i--) f = f * 2 + eo[i]; return f; };
const sliceOf = (ep) => { let s = 0, k = 0; for (let p = 0; p < 12; p++) if (ep[p] >= 8) { k++; s += CNK[p][k]; } return 494 - s; };
const permOf = (a, n) => {
  let c = 0;
  for (let i = 0; i < n; i++) { let m = 0; for (let j = i + 1; j < n; j++) if (a[j] < a[i]) m++; c += m * FACT[n - 1 - i]; }
  return c;
};
const coFromTwist = (t, co) => {
  let s = 0;
  for (let i = 0; i < 7; i++) { co[i] = t % 3; s += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (s % 3)) % 3;
};
const eoFromFlip = (f, eo) => {
  let s = 0;
  for (let i = 0; i < 11; i++) { eo[i] = (f >> i) & 1; s += eo[i]; }
  eo[11] = s & 1;
};
const epFromSlice = (s, ep) => {
  const pos = [0, 0, 0, 0]; let rem = 494 - s;
  for (let k = 4; k >= 1; k--) { let p = k - 1; while (p < 12 && CNK[p + 1][k] <= rem) p++; pos[k - 1] = p; rem -= CNK[p][k]; }
  let si = 0, ni = 0;
  for (let q = 0; q < 12; q++) { if (si < 4 && pos[si] === q) { ep[q] = 8 + si; si++; } else { ep[q] = ni; ni++; } }
};
const permFromCode = (code, n, out) => {
  const av = []; for (let i = 0; i < n; i++) av.push(i);
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const idx = (code / f) | 0; out[i] = av[idx]; av.splice(idx, 1); code %= f; }
};

// Facelet tables for reading a cube.txt (Kociemba's 54-letter order, faces U R F D L B).
const CF = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EF = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CC = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EC = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CF[i][ori]] !== 'U' && s[CF[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CF[i][(ori + 1) % 3]], col2 = s[CF[i][(ori + 2) % 3]];
    const j = CC.findIndex((cc) => cc[0] === s[CF[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EF[i][0]], b = s[EF[i][1]];
    let j = EC.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EC.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// Apply move m to a cubie object, in place (arrays replaced).
function applyMove(c, m) {
  const S = MCP[m], D = MCO[m], T = MEP[m], E = MEO[m];
  const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
  for (let i = 0; i < 8; i++) { ncp[i] = c.cp[S[i]]; nco[i] = (c.co[S[i]] + D[i]) % 3; }
  for (let i = 0; i < 12; i++) { nep[i] = c.ep[T[i]]; neo[i] = (c.eo[T[i]] + E[i]) & 1; }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
}

// ---------------------------------------------------------------- tables
// Move tables, built once from the coordinates above.
const TM = new Uint16Array(2187 * 18); // twist (2187) under the 18 moves
const FM = new Uint16Array(2048 * 18); // flip (2048)
const SM = new Uint16Array(495 * 18);  // slice (495)
const CPM = new Uint16Array(40320 * 10); // corner permutation (40320) under phase 2's 10 moves
const EPM = new Uint16Array(40320 * 10); // U/D edge permutation (40320)
const SPM = new Uint16Array(24 * 10);    // slice permutation (24)
function buildMoveTables() {
  const co = new Array(8), nco = new Array(8);
  for (let t = 0; t < 2187; t++) {
    coFromTwist(t, co);
    for (let m = 0; m < 18; m++) {
      const S = MCP[m], D = MCO[m];
      for (let i = 0; i < 8; i++) nco[i] = (co[S[i]] + D[i]) % 3;
      TM[t * 18 + m] = twistOf(nco);
    }
  }
  const eo = new Array(12), neo = new Array(12);
  for (let f = 0; f < 2048; f++) {
    eoFromFlip(f, eo);
    for (let m = 0; m < 18; m++) {
      const T = MEP[m], E = MEO[m];
      for (let i = 0; i < 12; i++) neo[i] = (eo[T[i]] + E[i]) & 1;
      FM[f * 18 + m] = flipOf(neo);
    }
  }
  const ep = new Array(12);
  for (let s = 0; s < 495; s++) {
    epFromSlice(s, ep);
    for (let m = 0; m < 18; m++) {
      const T = MEP[m]; let ns = 0, k = 0;
      for (let i = 0; i < 12; i++) if (ep[T[i]] >= 8) { k++; ns += CNK[i][k]; }
      SM[s * 18 + m] = 494 - ns; // sliceOf counts the combination index from the solved set
    }
  }
  const pi = new Array(8), pj = new Array(8);
  for (let c = 0; c < 40320; c++) {
    permFromCode(c, 8, pi);
    for (let k = 0; k < 10; k++) {
      const S = MCP[MOVES2[k]];
      for (let i = 0; i < 8; i++) pj[i] = pi[S[i]];
      CPM[c * 10 + k] = permOf(pj, 8);
    }
  }
  for (let e = 0; e < 40320; e++) {
    permFromCode(e, 8, pi);
    for (let k = 0; k < 10; k++) {
      const T = MEP[MOVES2[k]];
      for (let i = 0; i < 8; i++) pj[i] = pi[T[i]];
      EPM[e * 10 + k] = permOf(pj, 8);
    }
  }
  const qi = new Array(4), qj = new Array(4);
  for (let s = 0; s < 24; s++) {
    permFromCode(s, 4, qi);
    for (let k = 0; k < 10; k++) {
      const T = MEP[MOVES2[k]];
      for (let i = 0; i < 4; i++) qj[i] = qi[T[8 + i] - 8];
      SPM[s * 10 + k] = permOf(qj, 4);
    }
  }
}

// Pruning tables: exact distances in a pair of coordinates, by breadth-first search.
// Phase 1: (slice, flip) and (slice, twist). Phase 2: (corner perm, slice perm) and
// (U/D edge perm, slice perm). The search's heuristic is the max of the pair tables that
// cover a phase, which is admissible and far tighter than any single coordinate's distance.
function bfsPair(n1, n2, move1, move2, nMoves) {
  const N = n1 * n2;
  const dist = new Int8Array(N).fill(-1);
  const q = new Int32Array(N);
  dist[0] = 0; q[0] = 0;
  let qh = 0, qt = 1;
  while (qh < qt) {
    const s = q[qh++];
    const a = (s / n2) | 0, b = s % n2, d = dist[s];
    const b1 = a * nMoves, b2 = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = move1[b1 + m] * n2 + move2[b2 + m];
      if (dist[ns] < 0) { dist[ns] = d + 1; q[qt++] = ns; }
    }
  }
  return dist;
}
let P_SF, P_ST, P_CS, P_ES;
function buildPruningTables() {
  P_SF = bfsPair(495, 2048, SM, FM, 18); // index slice*2048 + flip
  P_ST = bfsPair(495, 2187, SM, TM, 18); // index slice*2187 + twist
  P_CS = bfsPair(40320, 24, CPM, SPM, 10); // index cornerPerm*24 + slicePerm
  P_ES = bfsPair(40320, 24, EPM, SPM, 10); // index edgePerm*24 + slicePerm
}

// ---------------------------------------------------------------- search
// Fixed work budgets (nodes, not seconds) so the run is deterministic.
let NODE_BUDGET = 18000000; // per cube, phase 1 and phase 2 together
let P1_SOL_CAP = 3000;    // phase-1 solutions tried per phase-1 depth
let P2_NODE_CAP = 200000;  // nodes one phase-2 search (all its depths) may spend

// Moves allowed after a move of face `last` (6 = start): never the same face twice running,
// and opposite faces only in the order U D, R L, F B (the other order is the same cube).
const NEXT1 = [], NEXT2 = [];
for (let last = 0; last <= 6; last++) {
  const a1 = [], a2 = [];
  for (let m = 0; m < 18; m++) { const f = (m / 3) | 0; if (last === 6 || (f !== last && f !== last - 3)) a1.push(m); }
  for (let k = 0; k < 10; k++) { const f = (MOVES2[k] / 3) | 0; if (last === 6 || (f !== last && f !== last - 3)) a2.push(k); }
  NEXT1.push(a1); NEXT2.push(a2);
}

const dist1 = (flip, twist, slice) => Math.max(P_SF[slice * 2048 + flip], P_ST[slice * 2187 + twist]);
const dist2 = (cp, ep, sp) => Math.max(P_CS[cp * 24 + sp], P_ES[ep * 24 + sp]);

// Per-cube search state, reset by solveCube.
let cube0, nodes, stopAll, abort2, p2Start, p2Capped;
let bestLen, bestMoves, p1Sols;
const path = new Array(32);  // phase-1 moves
const path2 = new Array(32); // phase-2 moves, as indexes into MOVES2

function phase2(depth, togo, cp, ep, sp, last) {
  if (++nodes > NODE_BUDGET) { stopAll = true; return false; }
  if (p2Capped && nodes - p2Start > P2_NODE_CAP) { abort2 = true; return false; }
  if (togo === 0) return cp === 0 && ep === 0 && sp === 0;
  if (dist2(cp, ep, sp) > togo) return false;
  const next = NEXT2[last];
  for (let i = 0; i < next.length; i++) {
    const k = next[i];
    path2[depth] = k;
    if (phase2(depth + 1, togo - 1, CPM[cp * 10 + k], EPM[ep * 10 + k], SPM[sp * 10 + k], (MOVES2[k] / 3) | 0)) return true;
    if (stopAll || abort2) return false;
  }
  return false;
}

// Try to finish the cube after the phase-1 prefix path[0..d1): iterative deepening over the
// phase-2 length, accepting only a total strictly shorter than the best so far.
function startPhase2(d1) {
  const c = { cp: cube0.cp.slice(), co: cube0.co.slice(), ep: cube0.ep.slice(), eo: cube0.eo.slice() };
  for (let i = 0; i < d1; i++) applyMove(c, path[i]);
  const cp = permOf(c.cp, 8);
  const ep = permOf(c.ep.slice(0, 8), 8);
  const sp = permOf([c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8], 4);
  const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
  const d2min = dist2(cp, ep, sp);
  p2Start = nodes; abort2 = false;
  for (let d2 = d2min; d2 <= 20 && d1 + d2 < bestLen; d2++) {
    if (phase2(d1, d2, cp, ep, sp, last)) {
      bestMoves = path.slice(0, d1);
      for (let i = 0; i < d2; i++) bestMoves.push(MOVES2[path2[d1 + i]]);
      bestLen = d1 + d2;
      return;
    }
    if (stopAll || abort2) return;
  }
}

// Phase 1 by iterative deepening over exact depths: at depth d1, every sequence of d1 moves
// that ends in H is a phase-1 solution (sequences that pass through H earlier are found at
// their own depth). A solution whose last move is itself a phase-2 move is skipped: the
// prefix without it is the same phase-1 solution, already tried at a shorter depth.
function phase1(depth, togo, flip, twist, slice, last) {
  if (++nodes > NODE_BUDGET) { stopAll = true; return; }
  if (togo === 0) {
    if (flip === 0 && twist === 0 && slice === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) {
      p1Sols++;
      startPhase2(depth);
    }
    return;
  }
  if (dist1(flip, twist, slice) > togo) return;
  const next = NEXT1[last];
  for (let i = 0; i < next.length; i++) {
    const m = next[i];
    path[depth] = m;
    phase1(depth + 1, togo - 1, FM[flip * 18 + m], TM[twist * 18 + m], SM[slice * 18 + m], (m / 3) | 0);
    if (stopAll) return;
    if (p1Sols >= P1_SOL_CAP) return;
  }
}

function solveCube(cube) {
  cube0 = cube;
  nodes = 0; stopAll = false; p2Capped = false;
  bestLen = 99; bestMoves = null;
  const flip0 = flipOf(cube.eo), twist0 = twistOf(cube.co), slice0 = sliceOf(cube.ep);
  const h1 = dist1(flip0, twist0, slice0);
  for (let d1 = h1; d1 < bestLen && !stopAll; d1++) {
    p1Sols = 0;
    phase1(0, d1, flip0, twist0, slice0, 6);
    p2Capped = true; // the first phase-2 search ran uncapped so a solution is always found
    if (bestLen <= 14) break; // 14 moves scores the maximum on every cube (par is at least 14)
  }
  return bestMoves;
}

// ---------------------------------------------------------------- main
buildMoveTables();
buildPruningTables();

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  let moves = [];
  if (cube !== null) {
    try { moves = solveCube(cube) ?? []; } catch { moves = []; }
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
