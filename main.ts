// A two-phase (Kociemba) Rubik's Cube solver, written from the algorithm's
// structure for the make.fun "Build the best Rubik's Cube solver" bounty.
//
// Idea: a scrambled cube is first driven into the subgroup G1 (all edges and
// corners oriented, middle-layer edges back in the middle layer) and then
// solved inside G1, where only U/D quarter turns and R/L/F/B half turns are
// needed. Both phases run as iterative-deepening A* over exact pruning
// tables that are built at start-up by breadth-first search, so the program
// ships no lookup data at all. The search budget is a fixed number of nodes
// per cube, never the clock, so two runs answer byte for byte the same.
//
// Usage (as the grader runs it): node main.ts
//   reads  $MAKEFUN_INPUT_DIR/<id>/cube.txt   (default /input)
//   writes $MAKEFUN_OUTPUT_DIR/<id>/solution.txt (default /output)
// Plain JavaScript in a .ts file: no TypeScript-only syntax, no imports
// beyond node built-ins, no network, no clock reads, no randomness.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cube model: cubie level. Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7),
// edges UR UF UL UB DR DF DL DB FR FL BL BR (0..11). A state is four arrays:
// cp/co for corners, ep/eo for edges. A quarter turn of a face is a fixed
// permutation plus an orientation delta; a move is face*3 + power, where
// power 0 = quarter turn, 1 = half turn, 2 = counter-quarter turn.
const FACE_LETTER = 'URFDLB';
const MOVE_NAME = (m) => FACE_LETTER[(m / 3) | 0] + ['', '2', "'"][m % 3];

// The six quarter turns, faces U R F D L B. Each entry lists, for every
// cubie slot, which cubie moves there and how much its orientation changes.
const TURN_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const TURN_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const TURN_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const TURN_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Facelet positions (Kociemba's net, faces U R F D L B, nine facelets each):
// which facelet of the string belongs to each corner / edge slot.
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

// A fresh solved cube, as four plain arrays.
function solvedState() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

// Applies one quarter turn of `face` to the state, in place.
function quarterTurn(s, face) {
  const p = TURN_CP[face], o = TURN_CO[face];
  const cp = new Array(8), co = new Array(8);
  for (let i = 0; i < 8; i++) {
    cp[i] = s.cp[p[i]];
    co[i] = (s.co[p[i]] + o[i]) % 3;
  }
  const q = TURN_EP[face], r = TURN_EO[face];
  const ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 12; i++) {
    ep[i] = s.ep[q[i]];
    eo[i] = (s.eo[q[i]] + r[i]) % 2;
  }
  s.cp = cp; s.co = co; s.ep = ep; s.eo = eo;
}

// Applies move number m (face*3 + power) to the state, in place.
function applyMove(s, m) {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) quarterTurn(s, face);
}

// Reads a 54-letter facelet string into cubie form, or null when the string
// names no reachable cube. A corner's orientation is read off its U/D
// facelet; an edge is flipped when its two colours come in swapped order.
function stateFromFacelets(text) {
  if (typeof text !== 'string' || !/^[URFDLB]{54}$/.test(text)) return null;
  for (let i = 0; i < 6; i++) if (text[9 * i + 4] !== FACE_LETTER[i]) return null;
  const s = solvedState();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    const pos = CORNER_FACELET[i];
    let ori = 0;
    while (ori < 3 && text[pos[ori]] !== 'U' && text[pos[ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const want = CORNER_COLOR.findIndex(
      (cc) => cc[0] === text[pos[ori]] && cc[1] === text[pos[(ori + 1) % 3]] && cc[2] === text[pos[(ori + 2) % 3]],
    );
    if (want < 0 || seenC.has(want)) return null;
    seenC.add(want);
    s.cp[i] = want;
    s.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const pos = EDGE_FACELET[i];
    const a = text[pos[0]], b = text[pos[1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    s.ep[i] = j;
    s.eo[i] = o;
  }
  return s;
}

// ---------------------------------------------------------------------------
// Coordinates. Each one is a small number that captures one aspect of the
// cube, so a search can look up "how far is this aspect from solved" in a
// table instead of reasoning about cubies.
//
//   flip      0..2047   edge orientations (11 free bits)
//   twist     0..2186   corner orientations (7 free trits)
//   slicePos  0..494    which slots hold the 4 middle-layer edges
//   cornerPerm 0..40319 permutation of the 8 corners
//   udPerm    0..40319  order of the 8 U/D edges, read in slot order
//   slicePerm 0..23     order of the 4 middle-layer edges, read in slot order
//
// The solved value of every coordinate is 0, except slicePos, whose solved
// value is the rank of the middle edges sitting in slots 8..11 (computed
// below, 494). Phase 1 ends when flip, twist and slicePos are all solved;
// phase 2 then works with cornerPerm, udPerm and slicePerm only.
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const POW3 = [1, 3, 9, 27, 81, 243, 729];

function cnk(n, k) {
  if (k < 0 || k > n || n < 0) return 0;
  if (k > n - k) k = n - k;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

// --- encode: cubie state -> coordinate ------------------------------------
function flipOf(eo) {
  let f = 0;
  for (let i = 0; i < 11; i++) f |= eo[i] << i;
  return f;
}
function twistOf(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t += co[i] * POW3[i];
  return t;
}
function slicePosOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return cnk(pos[0], 1) + cnk(pos[1], 2) + cnk(pos[2], 3) + cnk(pos[3], 4);
}
function permIndexOf(arr) {
  // Factorial number system: for each position, how many smaller values
  // still sit to its right.
  let idx = 0;
  const n = arr.length;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (arr[j] < arr[i]) smaller++;
    idx += smaller * FACT[n - 1 - i];
  }
  return idx;
}
function cornerPermOf(cp) {
  return permIndexOf(cp);
}
function udPermOf(ep) {
  const seq = [];
  for (let i = 0; i < 12; i++) if (ep[i] < 8) seq.push(ep[i]);
  return permIndexOf(seq);
}
function slicePermOf(ep) {
  const seq = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) seq.push(ep[i] - 8);
  return permIndexOf(seq);
}

// --- decode: coordinate -> a representative cubie state --------------------
function cloneState(s) {
  return { cp: s.cp.slice(), co: s.co.slice(), ep: s.ep.slice(), eo: s.eo.slice() };
}
function unpermute(idx, n) {
  // Inverse of permIndexOf: rebuilds the permutation from its rank.
  const pool = [];
  for (let i = 0; i < n; i++) pool.push(i);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const pick = (idx / f) | 0;
    idx -= pick * f;
    out[i] = pool.splice(pick, 1)[0];
  }
  return out;
}
function unrankSlicePos(rank) {
  // Inverse of slicePosOf: the four slots of the middle-layer edges.
  const pos = new Array(4);
  let rest = rank;
  for (let k = 3; k >= 0; k--) {
    let p = k;
    while (cnk(p + 1, k + 1) <= rest) p++;
    pos[k] = p;
    rest -= cnk(p, k + 1);
  }
  return pos;
}
function stateWithFlip(flip) {
  const s = solvedState();
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    s.eo[i] = (flip >> i) & 1;
    sum += s.eo[i];
  }
  s.eo[11] = sum % 2;
  return s;
}
function stateWithTwist(twist) {
  const s = solvedState();
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    s.co[i] = (twist / POW3[i]) | 0;
    s.co[i] %= 3;
    sum += s.co[i];
  }
  s.co[7] = (3 - (sum % 3)) % 3;
  return s;
}
function stateWithSlicePos(rank) {
  const s = solvedState();
  const pos = unrankSlicePos(rank);
  const atPos = new Set(pos);
  let sliceEdge = 8, udEdge = 0;
  for (let i = 0; i < 12; i++) s.ep[i] = atPos.has(i) ? sliceEdge++ : udEdge++;
  return s;
}
function stateWithCornerPerm(idx) {
  const s = solvedState();
  s.cp = unpermute(idx, 8);
  return s;
}
function stateWithUdPerm(idx) {
  const s = solvedState();
  const perm = unpermute(idx, 8);
  for (let i = 0; i < 8; i++) s.ep[i] = perm[i];
  return s;
}
function stateWithSlicePerm(idx) {
  const s = solvedState();
  const perm = unpermute(idx, 4);
  for (let i = 0; i < 4; i++) s.ep[8 + i] = perm[i] + 8;
  return s;
}

// --- move tables: coordinate after each of the 18 moves -------------------
// Built by taking a representative cube for every coordinate value, turning
// it, and reading the new coordinate back. Slow to write out by hand, so it
// is computed here; the tables are small and the build is a one-off cost.
function buildMoveTable(size, makeState, readCoord) {
  const table = new Int32Array(size * 18);
  for (let v = 0; v < size; v++) {
    const base = makeState(v);
    for (let m = 0; m < 18; m++) {
      const c = cloneState(base);
      applyMove(c, m);
      table[v * 18 + m] = readCoord(c);
    }
  }
  return table;
}

const SLICE_SOLVED = slicePosOf(solvedState().ep);

// The edge permutation of each of the 18 moves, as one flat table: the edge
// that ends up in slot j after move m is the edge that started in slot
// EP18[m * 12 + j]. (The corner permutation is closed under every move, so
// it travels through the search as a coordinate; the edge permutation is
// not split into coordinates outside G1, so it travels as this array.)
let EP18;
function buildMove18Edge() {
  EP18 = new Int32Array(18 * 12);
  for (let m = 0; m < 18; m++) {
    const s = solvedState();
    applyMove(s, m);
    for (let j = 0; j < 12; j++) EP18[m * 12 + j] = s.ep[j];
  }
}

let FLIP_MOVE, TWIST_MOVE, SLICE_MOVE, CP_MOVE, UD_MOVE, SP_MOVE;
function buildAllMoveTables() {
  buildMove18Edge();
  FLIP_MOVE = buildMoveTable(2048, stateWithFlip, (c) => flipOf(c.eo));
  TWIST_MOVE = buildMoveTable(2187, stateWithTwist, (c) => twistOf(c.co));
  SLICE_MOVE = buildMoveTable(495, stateWithSlicePos, (c) => slicePosOf(c.ep));
  CP_MOVE = buildMoveTable(40320, stateWithCornerPerm, (c) => cornerPermOf(c.cp));
  UD_MOVE = buildMoveTable(40320, stateWithUdPerm, (c) => udPermOf(c.ep));
  SP_MOVE = buildMoveTable(24, stateWithSlicePerm, (c) => slicePermOf(c.ep));
}

// ---------------------------------------------------------------------------
// Pruning tables. Each one is the exact distance, in a projection of the
// cube, from a state to solved, found by breadth-first search from the
// solved projection. A search may never need more moves than the table
// says, so the table is an admissible (never over-estimating) heuristic.
//
//   flipSlice  (flip, slicePos)   over all 18 moves
//   twistSlice (twist, slicePos)  over all 18 moves
//   cpSlice    (cornerPerm, slicePerm) over the 10 phase-2 moves
//   epSlice    (udPerm, slicePerm)     over the 10 phase-2 moves
function bfsPrune(sizeA, sizeB, moves, moveA, moveB, startA, startB) {
  const table = new Int8Array(sizeA * sizeB).fill(-1);
  const queue = new Int32Array(sizeA * sizeB);
  let head = 0, tail = 0;
  const start = startA * sizeB + startB;
  table[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const a = (cur / sizeB) | 0;
    const b = cur - a * sizeB;
    const d = table[cur];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const ni = moveA[a * 18 + m] * sizeB + moveB[b * 18 + m];
      if (table[ni] === -1) {
        table[ni] = d + 1;
        queue[tail++] = ni;
      }
    }
  }
  return table;
}

// Moves allowed inside phase 2: quarter turns of U and D, half turns of
// R, L, F and B. (Move numbers are face*3 + power, faces U R F D L B.)
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

let FLIP_SLICE, TWIST_SLICE, CP_SLICE, EP_SLICE;
function buildAllPruneTables() {
  FLIP_SLICE = bfsPrune(2048, 495, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17], FLIP_MOVE, SLICE_MOVE, 0, SLICE_SOLVED);
  TWIST_SLICE = bfsPrune(2187, 495, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17], TWIST_MOVE, SLICE_MOVE, 0, SLICE_SOLVED);
  CP_SLICE = bfsPrune(40320, 24, PHASE2_MOVES, CP_MOVE, SP_MOVE, 0, 0);
  EP_SLICE = bfsPrune(40320, 24, PHASE2_MOVES, UD_MOVE, SP_MOVE, 0, 0);
}

// Scratch space for ordering candidate moves by their heuristic value,
// one set per search depth, kept separate for the two phases so a phase-2
// attempt never clobbers the phase-1 call that started it.
function makeScratch() {
  const arr = [];
  for (let d = 0; d < 25; d++) {
    arr.push({
      m: new Int32Array(18), h: new Int8Array(18),
      f: new Int32Array(18), t: new Int32Array(18), s: new Int32Array(18),
      cp: new Int32Array(18), ep: new Int32Array(18), sp: new Int32Array(18),
      // Phase 1 also carries the whole edge permutation, one 12-slot row
      // per candidate move, because the edge coordinates are only defined
      // once the cube is inside G1.
      epArr: new Int32Array(18 * 12),
    });
  }
  return arr;
}
const SCRATCH1 = makeScratch();
const SCRATCH2 = makeScratch();

// --- phase 2: solve inside G1 ---------------------------------------------
// Returns true when the moves array (phase-1 moves plus the phase-2 moves
// appended here) now solves the cube. `limit` is the total length allowed;
// `depth` counts phase-2 moves only. A failed state is remembered, keyed by
// its coordinates, remaining depth and the face of the move before it, so a
// second path to the same state does not pay for the same dead end twice.
const STATS = { g1: 0, p2calls: 0, p2nodes: 0, p1nodes: 0 };
function searchPhase2(cp, ep, sp, depth, limit, lastFace, moves, ctx) {
  if (++ctx.nodes > ctx.budget) {
    ctx.aborted = true;
    return false;
  }
  STATS.p2nodes++;
  if (cp === 0 && ep === 0 && sp === 0) return true;
  const rem = limit - depth;
  if (rem === 0) return false;
  let h = Math.max(CP_SLICE[cp * 24 + sp], EP_SLICE[ep * 24 + sp]);
  if (h < 0) h = 0;
  if (h > rem) return false;
  const key = (((((cp * 40320 + ep) * 24 + sp) * 24 + rem) * 7) + (lastFace + 1));
  if (ctx.p2failed.has(key)) return false;
  const sc = SCRATCH2[depth];
  let n = 0, maxH = 0;
  for (let i = 0; i < PHASE2_MOVES.length; i++) {
    const m = PHASE2_MOVES[i];
    const face = (m / 3) | 0;
    if (lastFace >= 0 && (face === lastFace || face === (lastFace + 3) % 6)) continue;
    const ncp = CP_MOVE[cp * 18 + m];
    const nep = UD_MOVE[ep * 18 + m];
    const nsp = SP_MOVE[sp * 18 + m];
    let nh = Math.max(CP_SLICE[ncp * 24 + nsp], EP_SLICE[nep * 24 + nsp]);
    if (nh < 0) nh = 0;
    if (nh > rem - 1) continue;
    sc.m[n] = m; sc.h[n] = nh; sc.cp[n] = ncp; sc.ep[n] = nep; sc.sp[n] = nsp;
    n++;
    if (nh > maxH) maxH = nh;
  }
  for (let hv = 0; hv <= maxH; hv++) {
    for (let i = 0; i < n; i++) {
      if (sc.h[i] !== hv) continue;
      const m = sc.m[i];
      moves.push(m);
      const ok = searchPhase2(sc.cp[i], sc.ep[i], sc.sp[i], depth + 1, limit, (m / 3) | 0, moves, ctx);
      if (ok) return true;
      moves.pop();
      if (ctx.aborted) return false;
    }
  }
  if (ctx.p2failed.size < 500000) ctx.p2failed.add(key);
  return false;
}

// --- phase 1: drive the cube into G1 --------------------------------------
// The search carries the flip, twist and slice coordinates, the corner
// permutation, and the whole edge permutation (as an array: the U/D-edge
// and middle-edge orders are only well defined once the cube is in G1, so
// they are read off the array at that point, never tracked through phase
// 1). The phase-1 depth is bounded by d1limit, NOT by the total length:
// phase 1 is only ever a few moves (its distance is at most 12), and
// bounding it by the total length would let the search wander deep in
// phase 1 and only ever meet G1 states too deep to finish. The caller
// iterates d1limit, so every phase-1 depth is tried in turn. Phase 2 is
// attempted only at G1 states reached at exactly d1limit: shallower G1
// states were already tried, with a larger phase-2 allowance, in earlier
// d1limit iterations. Candidate moves are tried in order of increasing
// phase-1 heuristic, so the search dives toward G1 instead of wandering.
// Consecutive moves never repeat a face or its opposite: the two orders of
// such a pair are the same permutation, so one order is enough.
function searchPhase1(f, t, s, cp, epArr, depth, d1limit, totalLimit, lastFace, moves, ctx) {
  if (++ctx.nodes > ctx.budget) {
    ctx.aborted = true;
    return false;
  }
  STATS.p1nodes++;
  let h = Math.max(FLIP_SLICE[f * 495 + s], TWIST_SLICE[t * 495 + s]);
  if (h < 0) h = 0;
  if (depth + h > d1limit) return false;
  if (f === 0 && t === 0 && s === SLICE_SOLVED) {
    if (depth === d1limit) {
      STATS.g1++;
      const ep0 = udPermOf(epArr);
      const sp0 = slicePermOf(epArr);
      if (DEBUG && STATS.g1 <= 15) {
        const h2 = Math.max(CP_SLICE[cp * 24 + sp0], EP_SLICE[ep0 * 24 + sp0]);
        console.error(`G1#${STATS.g1} depth=${depth} rem=${totalLimit - depth} h2=${h2} cp=${cp} ep=${ep0} sp=${sp0} lastFace=${lastFace}`);
      }
      STATS.p2calls++;
      if (searchPhase2(cp, ep0, sp0, 0, totalLimit - depth, lastFace, moves, ctx)) return true;
      if (ctx.aborted) return false;
    }
  }
  if (depth === d1limit) return false;
  const sc = SCRATCH1[depth];
  let n = 0, maxH = 0;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (lastFace >= 0 && (face === lastFace || face === (lastFace + 3) % 6)) continue;
    const nf = FLIP_MOVE[f * 18 + m];
    const nt = TWIST_MOVE[t * 18 + m];
    const ns = SLICE_MOVE[s * 18 + m];
    let nh = Math.max(FLIP_SLICE[nf * 495 + ns], TWIST_SLICE[nt * 495 + ns]);
    if (nh < 0) nh = 0;
    if (depth + 1 + nh > d1limit) continue;
    sc.m[n] = m; sc.h[n] = nh;
    sc.f[n] = nf; sc.t[n] = nt; sc.s[n] = ns;
    sc.cp[n] = CP_MOVE[cp * 18 + m];
    const base = m * 12;
    const row = n * 12;
    for (let j = 0; j < 12; j++) sc.epArr[row + j] = epArr[EP18[base + j]];
    n++;
    if (nh > maxH) maxH = nh;
  }
  for (let hv = 0; hv <= maxH; hv++) {
    for (let i = 0; i < n; i++) {
      if (sc.h[i] !== hv) continue;
      const m = sc.m[i];
      moves.push(m);
      const ok = searchPhase1(sc.f[i], sc.t[i], sc.s[i], sc.cp[i], sc.epArr.subarray(i * 12, i * 12 + 12), depth + 1, d1limit, totalLimit, (m / 3) | 0, moves, ctx);
      if (ok) return true;
      moves.pop();
      if (ctx.aborted) return false;
    }
  }
  return false;
}

// --- one cube ---------------------------------------------------------------
// Tries total lengths 18, 19, 20, 21, 22 in order, each with its own fixed
// slice of the node budget, so the first solution found is the shortest the
// budget could reach. If every length fails, one last full-budget attempt
// at 22 is made; a null return means even that found nothing.
const NODE_BUDGET = 5000000;
const DEBUG = process.env.SOLVER_DEBUG === '1';
// Phase-1 depths, most promising first (phase 1 is usually 7-9 moves).
const D1_ORDER = [8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 2, 1, 0];
function solveOne(facelets) {
  const start = stateFromFacelets(facelets);
  if (!start) return null;
  const f0 = flipOf(start.eo);
  const t0 = twistOf(start.co);
  const s0 = slicePosOf(start.ep);
  const cp0 = cornerPermOf(start.cp);
  const epArr0 = start.ep;
  const plan = [[18, 0.35], [19, 0.25], [20, 0.15], [21, 0.10], [22, 0.15]];
  for (const [len, frac] of plan) {
    const ctx = { nodes: 0, budget: Math.floor(NODE_BUDGET * frac), aborted: false, p2failed: new Set() };
    STATS.g1 = 0; STATS.p2calls = 0; STATS.p2nodes = 0; STATS.p1nodes = 0;
    const d1min = Math.max(0, len - 18);
    const d1max = Math.min(12, len);
    for (const d1 of D1_ORDER) {
      if (d1 < d1min || d1 > d1max) continue;
      const moves = [];
      if (searchPhase1(f0, t0, s0, cp0, epArr0, 0, d1, len, -1, moves, ctx)) {
        if (DEBUG) console.error(`L=${len} d1=${d1} FOUND len=${moves.length} nodes=${ctx.nodes} g1=${STATS.g1} p2calls=${STATS.p2calls} p2nodes=${STATS.p2nodes} p1nodes=${STATS.p1nodes}`);
        return moves;
      }
      if (ctx.aborted) break;
    }
    if (DEBUG) console.error(`L=${len} fail nodes=${ctx.nodes} aborted=${ctx.aborted} g1=${STATS.g1} p2calls=${STATS.p2calls} p2nodes=${STATS.p2nodes} p1nodes=${STATS.p1nodes}`);
  }
  const ctx = { nodes: 0, budget: NODE_BUDGET, aborted: false, p2failed: new Set() };
  STATS.g1 = 0; STATS.p2calls = 0; STATS.p2nodes = 0; STATS.p1nodes = 0;
  for (const d1 of D1_ORDER) {
    if (d1 < 4 || d1 > 12) continue;
    const moves = [];
    if (searchPhase1(f0, t0, s0, cp0, epArr0, 0, d1, 22, -1, moves, ctx)) {
      if (DEBUG) console.error(`L=22-rescue d1=${d1} FOUND len=${moves.length} nodes=${ctx.nodes} g1=${STATS.g1} p2calls=${STATS.p2calls} p2nodes=${STATS.p2nodes} p1nodes=${STATS.p1nodes}`);
      return moves;
    }
    if (ctx.aborted) break;
  }
  if (DEBUG) console.error(`L=22-rescue fail nodes=${ctx.nodes} aborted=${ctx.aborted} g1=${STATS.g1} p2calls=${STATS.p2calls} p2nodes=${STATS.p2nodes} p1nodes=${STATS.p1nodes}`);
  return null;
}

// --- main -------------------------------------------------------------------
const IN_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildAllMoveTables();
buildAllPruneTables();

for (const id of readdirSync(IN_DIR).sort()) {
  let moves = [];
  try {
    const text = readFileSync(join(IN_DIR, id, 'cube.txt'), 'utf8').trim();
    const found = solveOne(text);
    if (found) moves = found;
  } catch {
    moves = [];
  }
  mkdirSync(join(OUT_DIR, id), { recursive: true });
  writeFileSync(join(OUT_DIR, id, 'solution.txt'), moves.map(MOVE_NAME).join(' ') + '\n');
}
