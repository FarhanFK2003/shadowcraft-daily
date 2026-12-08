// Pure puzzle logic shared by client and server (no Three.js / DOM dependencies).

export type ShapeKind = 'cube' | 'sphere' | 'cylinder';

/** Logical, grid-snapped state of one object. `yaw` is in 45° steps (0..7). */
export type ShapeState = {
  x: number;
  z: number;
  yaw: number;
  tipped: boolean;
};

export type Arrangement = Record<ShapeKind, ShapeState>;

export const BOARD_SIZE = 10;
export const GRID_STEP = 0.5;
export const YAW_STEPS = 8;
export const WIN_THRESHOLD = 0.95;
export const SHAPE_KINDS: readonly ShapeKind[] = ['cube', 'sphere', 'cylinder'];

/** Key light position; the light direction defines the shadow projection. */
export const LIGHT_POSITION: readonly [number, number, number] = [-7, 11, 3];

export const DIMENSIONS = {
  cubeSize: 1.6,
  sphereRadius: 0.95,
  cylinderRadius: 0.75,
  cylinderHeight: 1.9,
} as const;

export const START: Arrangement = {
  cube: { x: -2.5, z: -1, yaw: 0, tipped: false },
  sphere: { x: 2.5, z: -2, yaw: 0, tipped: false },
  cylinder: { x: 0.5, z: 2.5, yaw: 0, tipped: false },
};

export function cloneArrangement(arrangement: Arrangement): Arrangement {
  return {
    cube: { ...arrangement.cube },
    sphere: { ...arrangement.sphere },
    cylinder: { ...arrangement.cylinder },
  };
}

export function sameState(a: ShapeState, b: ShapeState): boolean {
  return a.x === b.x && a.z === b.z && a.yaw === b.yaw && a.tipped === b.tipped;
}

// ---------------------------------------------------------------------------
// Geometry: exact extents of each shape for a given orientation
// ---------------------------------------------------------------------------

export type Extents = { minY: number; halfX: number; halfZ: number };

export function extentsOf(kind: ShapeKind, state: ShapeState): Extents {
  const angle = (state.yaw * Math.PI * 2) / YAW_STEPS;
  const c = Math.abs(Math.cos(angle));
  const s = Math.abs(Math.sin(angle));
  switch (kind) {
    case 'cube': {
      const half = DIMENSIONS.cubeSize / 2;
      return { minY: -half, halfX: half * (c + s), halfZ: half * (c + s) };
    }
    case 'sphere': {
      const r = DIMENSIONS.sphereRadius;
      return { minY: -r, halfX: r, halfZ: r };
    }
    case 'cylinder': {
      const r = DIMENSIONS.cylinderRadius;
      const halfLength = DIMENSIONS.cylinderHeight / 2;
      if (!state.tipped) return { minY: -halfLength, halfX: r, halfZ: r };
      // Tipped: the axis lies along (sin yaw, 0, cos yaw).
      return { minY: -r, halfX: halfLength * s + r * c, halfZ: halfLength * c + r * s };
    }
  }
}

export function snap(value: number): number {
  return Math.round(value / GRID_STEP) * GRID_STEP;
}

/** Largest grid-aligned centre offset that keeps the object fully on the board. */
function limit(half: number): number {
  return Math.floor((BOARD_SIZE / 2 - half + 1e-6) / GRID_STEP) * GRID_STEP;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Snaps to the grid and clamps so the object stays fully inside the board. */
export function constrain(kind: ShapeKind, state: ShapeState): ShapeState {
  const e = extentsOf(kind, state);
  const lx = limit(e.halfX);
  const lz = limit(e.halfZ);
  return {
    ...state,
    x: clamp(snap(state.x), -lx, lx) || 0,
    z: clamp(snap(state.z), -lz, lz) || 0,
  };
}

/** True if the object's footprint (XZ bounding box) intersects another object's. */
export function hasOverlap(arrangement: Arrangement, kind: ShapeKind): boolean {
  const sa = arrangement[kind];
  const a = extentsOf(kind, sa);
  return SHAPE_KINDS.some((other) => {
    if (other === kind) return false;
    const sb = arrangement[other];
    const b = extentsOf(other, sb);
    const gap = 0.02;
    return (
      Math.abs(sa.x - sb.x) < a.halfX + b.halfX + gap &&
      Math.abs(sa.z - sb.z) < a.halfZ + b.halfZ + gap
    );
  });
}

export function isValidArrangement(arrangement: Arrangement): boolean {
  return SHAPE_KINDS.every((kind) => {
    const state = arrangement[kind];
    return (
      Number.isInteger(state.yaw) &&
      state.yaw >= 0 &&
      state.yaw < YAW_STEPS &&
      sameState(constrain(kind, state), state) &&
      !hasOverlap(arrangement, kind)
    );
  });
}

// ---------------------------------------------------------------------------
// Scoring helpers
// ---------------------------------------------------------------------------

/** Converts RGBA pixels into a binary mask (1 = covered). */
export function maskFromRgba(rgba: Uint8Array, out: Uint8Array): Uint8Array {
  for (let i = 0; i < out.length; i++) {
    out[i] = (rgba[i * 4] ?? 0) > 127 ? 1 : 0;
  }
  return out;
}

/** Intersection-over-union of two binary masks of equal size. */
export function iou(a: Uint8Array, b: Uint8Array): number {
  let intersection = 0;
  let union = 0;
  for (let i = 0; i < a.length; i++) {
    const pa = a[i] ?? 0;
    const pb = b[i] ?? 0;
    intersection += pa & pb;
    union += pa | pb;
  }
  return union === 0 ? 0 : intersection / union;
}

/**
 * Orientation-normalised key: states with identical silhouettes share a key
 * (cube repeats every 90°, a lying cylinder every 180°, a sphere and a
 * standing cylinder ignore yaw).
 */
function canonicalKey(kind: ShapeKind, state: ShapeState): string {
  const yaw = ((state.yaw % YAW_STEPS) + YAW_STEPS) % YAW_STEPS;
  const pos = `${state.x},${state.z}`;
  switch (kind) {
    case 'cube':
      return `${pos}:${yaw % 2}`;
    case 'sphere':
      return pos;
    case 'cylinder':
      return state.tipped ? `${pos}:T${yaw % 4}` : `${pos}:S`;
  }
}

/**
 * Server-verifiable win check. Generated puzzles have non-overlapping shadow
 * silhouettes, so reaching the IoU threshold is equivalent to every object
 * matching its solution pose (up to silhouette-preserving symmetry).
 */
export function matchesSolution(arrangement: Arrangement, solution: Arrangement): boolean {
  return SHAPE_KINDS.every(
    (kind) => canonicalKey(kind, arrangement[kind]) === canonicalKey(kind, solution[kind])
  );
}

/** Lower bound on moves needed to get from `from` to `to`. */
export function minMoves(from: Arrangement, to: Arrangement): number {
  let moves = 0;
  for (const kind of SHAPE_KINDS) {
    const a = from[kind];
    const b = to[kind];
    if (a.x !== b.x || a.z !== b.z) moves++;
    if (kind === 'cube' && (a.yaw - b.yaw) % 2 !== 0) moves++;
    if (kind === 'cylinder') {
      if (a.tipped !== b.tipped) moves++;
      if (b.tipped) {
        const d = (((b.yaw - a.yaw) % 4) + 4) % 4;
        moves += Math.min(d, 4 - d);
      }
    }
  }
  return moves;
}

// ---------------------------------------------------------------------------
// Daily puzzle generation
// ---------------------------------------------------------------------------

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const EPOCH = Date.UTC(2026, 0, 1);

export function isDateKey(value: unknown): value is string {
  return typeof value === 'string' && DATE_KEY.test(value) && !Number.isNaN(Date.parse(value));
}

/** UTC calendar date as `YYYY-MM-DD`. */
export function utcDateKey(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function previousDateKey(dateKey: string): string {
  return utcDateKey(new Date(Date.parse(`${dateKey}T00:00:00Z`) - DAY_MS));
}

/** Sequential puzzle number shown to players (#1 = 2026-01-01). */
export function puzzleNumber(dateKey: string): number {
  return Math.floor((Date.parse(`${dateKey}T00:00:00Z`) - EPOCH) / DAY_MS) + 1;
}

function hashString(value: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32 PRNG: small, fast and deterministic across platforms. */
function createRandom(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rect = { minU: number; maxU: number; minV: number; maxV: number };

const LIGHT_DIR = (() => {
  const [x, y, z] = LIGHT_POSITION;
  const len = Math.hypot(x, y, z);
  return [x / len, y / len, z / len] as const;
})();

/** Orthonormal basis (u, v) of the plane perpendicular to the light. */
const LIGHT_BASIS = (() => {
  const [lx, ly, lz] = LIGHT_DIR;
  const uLen = Math.hypot(lz, lx);
  const u = [-lz / uLen, 0, lx / uLen] as const;
  const v = [ly * u[2] - lz * u[1], lz * u[0] - lx * u[2], lx * u[1] - ly * u[0]] as const;
  return { u, v };
})();

/** Conservative light-view bounding rectangle of one object's silhouette. */
function silhouetteRect(kind: ShapeKind, state: ShapeState): Rect {
  const e = extentsOf(kind, state);
  const height = -2 * e.minY;
  const { u, v } = LIGHT_BASIS;
  const rect: Rect = { minU: Infinity, maxU: -Infinity, minV: Infinity, maxV: -Infinity };
  for (const dx of [-e.halfX, e.halfX]) {
    for (const y of [0, height]) {
      for (const dz of [-e.halfZ, e.halfZ]) {
        const px = state.x + dx;
        const pz = state.z + dz;
        const pu = px * u[0] + y * u[1] + pz * u[2];
        const pv = px * v[0] + y * v[1] + pz * v[2];
        rect.minU = Math.min(rect.minU, pu);
        rect.maxU = Math.max(rect.maxU, pu);
        rect.minV = Math.min(rect.minV, pv);
        rect.maxV = Math.max(rect.maxV, pv);
      }
    }
  }
  return rect;
}

function rectsSeparated(a: Rect, b: Rect, margin: number): boolean {
  return (
    a.maxU + margin < b.minU ||
    b.maxU + margin < a.minU ||
    a.maxV + margin < b.minV ||
    b.maxV + margin < a.minV
  );
}

/** True when no two object silhouettes can overlap from the light's view. */
export function hasDistinctSilhouettes(arrangement: Arrangement): boolean {
  const rects = SHAPE_KINDS.map((kind) => silhouetteRect(kind, arrangement[kind]));
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i];
      const b = rects[j];
      if (a && b && !rectsSeparated(a, b, 0.25)) return false;
    }
  }
  return true;
}

const FALLBACK_SOLUTION: Arrangement = {
  cube: { x: -3, z: 2, yaw: 1, tipped: false },
  sphere: { x: 1.5, z: 2.5, yaw: 0, tipped: false },
  cylinder: { x: -1, z: -2, yaw: 2, tipped: true },
};

/** Deterministic daily solution: same date ⇒ same puzzle for every player. */
export function generatePuzzle(dateKey: string): Arrangement {
  const random = createRandom(hashString(`shadowcraft:${dateKey}`));
  const pick = (count: number): number => Math.floor(random() * count);
  // Central region keeps every shadow on the board (light comes from -x/+z).
  const position = (): { x: number; z: number } => ({
    x: -3.5 + pick(12) * GRID_STEP,
    z: -2.5 + pick(12) * GRID_STEP,
  });

  for (let attempt = 0; attempt < 500; attempt++) {
    const tipped = random() < 0.6;
    const candidate: Arrangement = {
      cube: { ...position(), yaw: pick(2), tipped: false },
      sphere: { ...position(), yaw: 0, tipped: false },
      cylinder: { ...position(), yaw: tipped ? pick(4) : 0, tipped },
    };
    const differsFromStart = SHAPE_KINDS.every(
      (kind) => candidate[kind].x !== START[kind].x || candidate[kind].z !== START[kind].z
    );
    if (
      differsFromStart &&
      isValidArrangement(candidate) &&
      hasDistinctSilhouettes(candidate) &&
      !matchesSolution(START, candidate)
    ) {
      return candidate;
    }
  }
  return cloneArrangement(FALLBACK_SOLUTION);
}

// ---------------------------------------------------------------------------
// Untrusted input parsing
// ---------------------------------------------------------------------------

function parseState(value: unknown): ShapeState | null {
  if (typeof value !== 'object' || value === null) return null;
  if (!('x' in value && 'z' in value && 'yaw' in value && 'tipped' in value)) return null;
  const { x, z, yaw, tipped } = value;
  if (typeof x !== 'number' || typeof z !== 'number' || typeof yaw !== 'number') return null;
  if (typeof tipped !== 'boolean') return null;
  if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isInteger(yaw)) return null;
  return { x, z, yaw, tipped };
}

export function parseArrangement(value: unknown): Arrangement | null {
  if (typeof value !== 'object' || value === null) return null;
  if (!('cube' in value && 'sphere' in value && 'cylinder' in value)) return null;
  const cube = parseState(value.cube);
  const sphere = parseState(value.sphere);
  const cylinder = parseState(value.cylinder);
  return cube && sphere && cylinder ? { cube, sphere, cylinder } : null;
}
