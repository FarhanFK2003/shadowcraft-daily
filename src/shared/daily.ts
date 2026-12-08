import { createPuzzle, evaluate, inBounds, minMoves, voxelKey, type GridSize, type Puzzle, type Voxel } from './voxel';

// ---------------------------------------------------------------------------
// UTC date helpers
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

// ---------------------------------------------------------------------------
// Deterministic daily structure
// ---------------------------------------------------------------------------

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

export type DailyPuzzle = { puzzle: Puzzle; par: number };

/**
 * Same date ⇒ same puzzle for every player. Each day combines 2–3 structural
 * motifs (towers, walls, stairs, bridges, floating diagonals) on a 4–5 wide
 * grid, optionally with decoy blocks to clear, and keeps only puzzles whose
 * optimal solution length lands in a playable range.
 */
export function generateDailyPuzzle(dateKey: string): DailyPuzzle {
  const random = createRandom(hashString(`shadowcraft:voxel:${dateKey}`));
  const pick = (n: number): number => Math.floor(random() * n);

  for (let attempt = 0; attempt < 400; attempt++) {
    const w = 4 + pick(2);
    const size: GridSize = { w, d: 4 + pick(2), h: 4 + pick(2) };
    const solution = new Map<string, Voxel>();
    const add = (v: Voxel): void => {
      if (inBounds(size, v)) solution.set(voxelKey(v), v);
    };
    const motifs = 2 + pick(2);
    for (let m = 0; m < motifs; m++) {
      const x = pick(size.w);
      const z = pick(size.d);
      const alongX = random() < 0.5;
      const step = (i: number): Voxel => (alongX ? { x: x + i, y: 0, z } : { x, y: 0, z: z + i });
      switch (pick(5)) {
        case 0: {
          const height = 2 + pick(size.h - 1);
          for (let y = 0; y < height; y++) add({ x, y, z });
          break;
        }
        case 1: {
          const length = 2 + pick(2);
          const height = 1 + pick(2);
          for (let i = 0; i < length; i++) for (let y = 0; y < height; y++) add({ ...step(i), y });
          break;
        }
        case 2: {
          for (let i = 0; i < 3; i++) for (let y = 0; y < 3 - i; y++) add({ ...step(i), y });
          break;
        }
        case 3: {
          const span = 2 + pick(2);
          for (let y = 0; y < 2; y++) {
            add({ ...step(0), y });
            add({ ...step(span), y });
          }
          for (let i = 0; i <= span; i++) add({ ...step(i), y: 2 });
          break;
        }
        default: {
          const y0 = 1 + pick(2);
          for (let i = 0; i < 3; i++) add({ x: x + i, y: y0 + i, z: z + (alongX ? -i : i) });
        }
      }
    }

    const start: Voxel[] = [];
    const decoys = pick(4);
    for (let i = 0; i < decoys; i++) {
      const v = { x: pick(size.w), y: 0, z: pick(size.d) };
      if (!solution.has(voxelKey(v)) && !start.some((s) => voxelKey(s) === voxelKey(v))) start.push(v);
    }

    const blocks = [...solution.values()];
    const puzzle = createPuzzle(size, blocks, start);
    const par = minMoves(puzzle, start);
    const symmetric = size.w === size.d && puzzle.front.join('|') === puzzle.side.join('|');
    if (blocks.length >= 5 && par >= 6 && par <= 16 && !symmetric && !evaluate(puzzle, start).solved) {
      return { puzzle, par };
    }
  }
  // Practically unreachable; a fixed, valid fallback keeps the game playable.
  const puzzle = createPuzzle(
    { w: 4, d: 4, h: 4 },
    [0, 1, 2].flatMap((y) => [{ x: 0, y, z: 3 - y }, { x: 3 - y, y, z: 0 }]),
    []
  );
  return { puzzle, par: minMoves(puzzle, []) };
}
