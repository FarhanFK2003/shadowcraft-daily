// Voxel shadow-projection engine shared by client and server (no Three.js / DOM).
//
// The structure lives on a w × d × h grid. Two lights shine perpendicular to
// two walls, so each wall's shadow is an exact orthographic projection:
//   front (back wall, XY plane): cells (x, y) covered by any block along z
//   side  (left wall, ZY plane): cells (z, y) covered by any block along x
// Scoring and validation are therefore exact and need no rendering.

export type Voxel = { x: number; y: number; z: number };
export type GridSize = { w: number; d: number; h: number };

export type Puzzle = {
  size: GridSize;
  /** Target back-wall silhouette as "x,y" keys. */
  front: string[];
  /** Target left-wall silhouette as "z,y" keys. */
  side: string[];
  /** Blocks present when the puzzle starts. */
  start: Voxel[];
  /** Optional block limit: the finished structure may use at most this many blocks. */
  maxBlocks: number | null;
};

export type WallStatus = {
  matched: string[];
  missing: string[];
  extra: string[];
};

export type Evaluation = {
  front: WallStatus;
  side: WallStatus;
  /** Intersection-over-union across both walls, 0..1. */
  score: number;
  solved: boolean;
  /** False when the structure exceeds the puzzle's block limit. */
  withinLimit: boolean;
};

export type Hint = { type: 'add' | 'remove'; voxel: Voxel };

export const voxelKey = (v: Voxel): string => `${v.x},${v.y},${v.z}`;
const cellKey = (a: number, y: number): string => `${a},${y}`;

export function projectFront(voxels: readonly Voxel[]): Set<string> {
  return new Set(voxels.map((v) => cellKey(v.x, v.y)));
}

export function projectSide(voxels: readonly Voxel[]): Set<string> {
  return new Set(voxels.map((v) => cellKey(v.z, v.y)));
}

export function inBounds(size: GridSize, v: Voxel): boolean {
  return v.x >= 0 && v.x < size.w && v.y >= 0 && v.y < size.h && v.z >= 0 && v.z < size.d;
}

export function createPuzzle(
  size: GridSize,
  solution: Voxel[],
  start: Voxel[] = [],
  maxBlocks: number | null = null
): Puzzle {
  return {
    size,
    front: [...projectFront(solution)].sort(),
    side: [...projectSide(solution)].sort(),
    start: start.map((v) => ({ ...v })),
    maxBlocks,
  };
}

function wallStatus(target: readonly string[], current: Set<string>): WallStatus {
  const targetSet = new Set(target);
  return {
    matched: target.filter((k) => current.has(k)),
    missing: target.filter((k) => !current.has(k)),
    extra: [...current].filter((k) => !targetSet.has(k)),
  };
}

export function evaluate(puzzle: Puzzle, voxels: readonly Voxel[]): Evaluation {
  const front = wallStatus(puzzle.front, projectFront(voxels));
  const side = wallStatus(puzzle.side, projectSide(voxels));
  const matched = front.matched.length + side.matched.length;
  const union =
    matched + front.missing.length + front.extra.length + side.missing.length + side.extra.length;
  const solved =
    front.missing.length + front.extra.length + side.missing.length + side.extra.length === 0;
  const withinLimit = puzzle.maxBlocks === null || voxels.length <= puzzle.maxBlocks;
  return { front, side, score: union === 0 ? 0 : matched / union, solved: solved && withinLimit, withinLimit };
}

/** Target rows per layer: x values on the back wall, z values on the left wall. */
function layerTargets(puzzle: Puzzle, y: number): { xs: number[]; zs: number[] } {
  const pick = (keys: readonly string[]): number[] =>
    keys
      .map((k) => k.split(',').map(Number))
      .filter((p) => p[1] === y)
      .map((p) => p[0] ?? 0)
      .sort((a, b) => a - b);
  return { xs: pick(puzzle.front), zs: pick(puzzle.side) };
}

/**
 * Optimal edit plan from `voxels` to a solution. Layers are independent: a
 * block at (x, y, z) is allowed iff x is in the layer's back-wall row and z in
 * its left-wall row. Disallowed blocks must go; allowed ones are kept (free and
 * only help coverage); then uncovered x and z values are paired up, needing
 * max(|uncovered x|, |uncovered z|) additions. This is provably minimal.
 */
function planUnlimited(puzzle: Puzzle, voxels: readonly Voxel[]): Hint[] {
  const plan: Hint[] = [];
  const occupied = new Set(voxels.map(voxelKey));
  for (let y = 0; y < puzzle.size.h; y++) {
    const { xs, zs } = layerTargets(puzzle, y);
    const allowedX = new Set(xs);
    const allowedZ = new Set(zs);
    const coveredX = new Set<number>();
    const coveredZ = new Set<number>();
    for (const v of voxels) {
      if (v.y !== y) continue;
      if (allowedX.has(v.x) && allowedZ.has(v.z)) {
        coveredX.add(v.x);
        coveredZ.add(v.z);
      } else {
        plan.push({ type: 'remove', voxel: v });
      }
    }
    const ux = xs.filter((x) => !coveredX.has(x));
    const uz = zs.filter((z) => !coveredZ.has(z));
    const additions = xs.length && zs.length ? Math.max(ux.length, uz.length) : 0;
    for (let i = 0; i < additions; i++) {
      const z = uz[i] ?? choose(zs, (c) => occupied.has(voxelKey({ x: ux[i] ?? 0, y: y - 1, z: c })));
      const x = ux[i] ?? choose(xs, (c) => occupied.has(voxelKey({ x: c, y: y - 1, z })));
      const voxel = { x, y, z };
      occupied.add(voxelKey(voxel));
      plan.push({ type: 'add', voxel });
    }
  }
  return plan;
}

/** Prefers a value that rests on an existing block, for tidier structures. */
function choose(values: number[], supported: (value: number) => boolean): number {
  return values.find(supported) ?? values[0] ?? 0;
}

function finalCount(voxels: readonly Voxel[], plan: readonly Hint[]): number {
  return plan.reduce((n, m) => n + (m.type === 'add' ? 1 : -1), voxels.length);
}

/**
 * Optimal plan respecting the block limit. Without a limit (or when the
 * unlimited plan fits) the per-layer plan is optimal. Otherwise some kept
 * blocks must go: search removal sets of up to three kept blocks and re-plan
 * the rest, which is exhaustive for the small excesses levels are built with.
 */
export function planMoves(puzzle: Puzzle, voxels: readonly Voxel[]): Hint[] {
  const plan = planUnlimited(puzzle, voxels);
  if (puzzle.maxBlocks === null || finalCount(voxels, plan) <= puzzle.maxBlocks) return plan;
  return searchWithinLimit(puzzle, voxels, puzzle.maxBlocks, 3) ?? plan;
}

function searchWithinLimit(puzzle: Puzzle, voxels: readonly Voxel[], limit: number, depth: number): Hint[] | null {
  const plan = planUnlimited(puzzle, voxels);
  if (finalCount(voxels, plan) <= limit) return plan;
  if (depth === 0) return null;
  const removed = new Set(plan.filter((m) => m.type === 'remove').map((m) => voxelKey(m.voxel)));
  let best: Hint[] | null = null;
  for (const v of voxels) {
    if (removed.has(voxelKey(v))) continue;
    const rest = searchWithinLimit(puzzle, voxels.filter((b) => b !== v), limit, depth - 1);
    if (rest && (!best || rest.length + 1 < best.length)) best = [{ type: 'remove', voxel: v }, ...rest];
  }
  return best;
}

export function minMoves(puzzle: Puzzle, voxels: readonly Voxel[]): number {
  return planMoves(puzzle, voxels).length;
}

/** Next helpful move: removals first, then the lowest addition. */
export function nextHint(puzzle: Puzzle, voxels: readonly Voxel[]): Hint | null {
  const plan = planMoves(puzzle, voxels);
  return plan.find((m) => m.type === 'remove') ?? plan[0] ?? null;
}

export function symmetricDifference(a: readonly Voxel[], b: readonly Voxel[]): number {
  const ka = new Set(a.map(voxelKey));
  const kb = new Set(b.map(voxelKey));
  let diff = 0;
  ka.forEach((k) => (diff += kb.has(k) ? 0 : 1));
  kb.forEach((k) => (diff += ka.has(k) ? 0 : 1));
  return diff;
}

export function starsFor(moves: number, par: number): number {
  if (moves <= par) return 3;
  if (moves <= par + Math.max(2, Math.ceil(par * 0.5))) return 2;
  return 1;
}

/** Parses untrusted voxel lists: integer, in-bounds and unique. */
export function parseVoxels(value: unknown, size: GridSize): Voxel[] | null {
  if (!Array.isArray(value) || value.length > size.w * size.d * size.h) return null;
  const seen = new Set<string>();
  const voxels: Voxel[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) return null;
    if (!('x' in item && 'y' in item && 'z' in item)) return null;
    const { x, y, z } = item;
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z)) return null;
    if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number') return null;
    const voxel = { x, y, z };
    if (!inBounds(size, voxel) || seen.has(voxelKey(voxel))) return null;
    seen.add(voxelKey(voxel));
    voxels.push(voxel);
  }
  return voxels;
}
