import { createPuzzle, minMoves, type GridSize, type Puzzle, type Voxel } from './voxel';

export type Level = {
  id: number;
  chapter: number;
  title: string;
  tip: string;
  puzzle: Puzzle;
  par: number;
};

export const CHAPTERS = ['Foundations', 'Parallax', 'Illusions', 'Suspension', 'Constraint', 'Masterworks'] as const;

const v = (x: number, y: number, z: number): Voxel => ({ x, y, z });
const column = (x: number, z: number, height: number, from = 0): Voxel[] =>
  Array.from({ length: height }, (_, i) => v(x, from + i, z));
const row = (y: number, z: number, x0: number, x1: number): Voxel[] =>
  Array.from({ length: x1 - x0 + 1 }, (_, i) => v(x0 + i, y, z));
const depthRow = (y: number, x: number, z0: number, z1: number): Voxel[] =>
  Array.from({ length: z1 - z0 + 1 }, (_, i) => v(x, y, z0 + i));
const range = (a: number, b: number): number[] => Array.from({ length: b - a + 1 }, (_, i) => a + i);

/**
 * Builds a minimal structure from per-layer wall rows: on each layer the back
 * wall needs columns `front(y)` and the left wall needs columns `side(y)`;
 * pairing them up uses max(|front|, |side|) blocks.
 */
function fromRows(height: number, front: (y: number) => number[], side: (y: number) => number[]): Voxel[] {
  const voxels: Voxel[] = [];
  for (let y = 0; y < height; y++) {
    const xs = front(y);
    const zs = side(y);
    if (!xs.length || !zs.length) continue;
    const n = Math.max(xs.length, zs.length);
    for (let i = 0; i < n; i++) voxels.push(v(xs[i % xs.length] ?? 0, y, zs[i % zs.length] ?? 0));
  }
  return voxels;
}

/** Rows from column-height profiles, e.g. [1, 2, 3] → a staircase silhouette. */
const fromProfiles = (front: number[], side: number[]): Voxel[] =>
  fromRows(
    Math.max(...front, ...side),
    (y) => front.flatMap((h, x) => (h > y ? [x] : [])),
    (y) => side.flatMap((h, z) => (h > y ? [z] : []))
  );

const S3: GridSize = { w: 3, d: 3, h: 3 };
const S4: GridSize = { w: 4, d: 4, h: 4 };
const S5: GridSize = { w: 5, d: 5, h: 5 };

type Spec = [title: string, tip: string, size: GridSize, solution: Voxel[], start?: Voxel[], maxBlocks?: number];

const SPECS: Spec[] = [
  // Chapter 1 — Foundations: reading the two walls
  ['First Light', 'Each wall catches one light. Tap the floor to place a block.', S3, column(1, 1, 2)],
  ['Two Walls', 'The back wall reads width. The left wall reads depth.', S3, row(0, 1, 0, 2)],
  ['Diagonal', 'Three blocks can do the work of five.', S3, [...row(0, 0, 0, 2), v(0, 0, 1), v(0, 0, 2)]],
  ['Staircase', 'Tap the top of a block to build up.', S3, [...column(0, 1, 3), ...column(1, 1, 2), v(2, 0, 1)]],
  ['Gateway', 'Keep the opening clear along the light.', S3, [...column(0, 1, 2), ...column(2, 1, 2), ...row(2, 1, 0, 2)]],
  // Chapter 2 — Parallax: the walls disagree
  ['Offset Towers', 'Every column on one wall has a partner on the other.', S4, [...column(0, 3, 3), v(3, 0, 0)]],
  ['Cross Section', 'Two outlines, one structure.', S4, [v(1, 0, 0), v(1, 1, 0), ...row(2, 0, 0, 2), v(1, 0, 1), v(1, 0, 2)]],
  ['Bridge', 'Tap the side of a block to build outward.', S4, [...column(0, 1, 2), ...column(3, 1, 2), ...row(2, 1, 0, 3), ...row(2, 2, 0, 3)]],
  ['Twist', 'Blocks can float. Raise the layer to build mid-air.', S4, [v(0, 0, 3), v(1, 1, 2), v(2, 2, 1), v(3, 3, 0)]],
  ['Window', 'Solid on one wall, open on the other.', S4, [v(0, 0, 0), v(1, 0, 1), v(2, 0, 2), v(0, 1, 0), v(2, 1, 1), v(0, 1, 2), v(0, 2, 0), v(1, 2, 1), v(2, 2, 2)]],
  // Chapter 3 — Illusions: what you see is not what is there
  ['Ghost Window', 'Something is already here. Keep what works.', S5, [...row(0, 3, 1, 3), v(1, 1, 3), v(3, 1, 3), ...row(2, 3, 1, 3), ...column(1, 1, 3)], [...row(0, 3, 1, 3), ...row(1, 3, 1, 3), ...row(2, 3, 1, 3)]],
  ['Floating Cross', 'Two crosses. Five blocks.', S5, [v(2, 0, 2), v(1, 1, 1), v(2, 1, 2), v(3, 1, 3), v(2, 2, 2)]],
  ['Split Tower', 'One tower, two shadows. Take it apart.', S5, [...column(0, 0, 4), ...column(4, 4, 4)], column(2, 2, 4)],
  ['Penrose Steps', 'The stairs climb opposite ways.', S5, Array.from({ length: 5 }, (_, y) => Array.from({ length: 5 - y }, (_, i) => v(y + i, y, i))).flat()],
  ['Monolith', 'A doorway on the back wall, a frame on the left.', { w: 5, d: 5, h: 4 }, fromRows(4, (y) => (y < 2 ? [0, 1, 3, 4] : range(0, 4)), (y) => (y === 0 || y === 3 ? range(0, 4) : [0, 4])), [v(2, 0, 2), v(2, 1, 2)]],
  // Chapter 4 — Suspension: structures that leave the floor
  ['Cantilever', 'Reach out over nothing.', S4, [...column(0, 0, 3), ...row(2, 0, 1, 3), ...depthRow(2, 0, 1, 3)]],
  ['Hovering Frame', 'Nothing touches the floor.', S5, [v(1, 1, 1), v(2, 1, 2), v(3, 1, 3), v(1, 2, 1), v(3, 2, 3), v(1, 3, 1), v(2, 3, 2), v(3, 3, 3)]],
  ['Islands', 'Separate pieces, one pair of shadows.', S5, [v(0, 0, 4), v(1, 0, 4), v(2, 2, 2), v(2, 3, 2), v(4, 1, 0), v(4, 1, 1)]],
  ['Suspension Bridge', 'A long deck, held at both ends.', { w: 6, d: 4, h: 5 }, [...column(0, 1, 4), ...column(5, 1, 4), ...row(2, 1, 1, 4), v(1, 3, 1), v(4, 3, 1)]],
  ['Stilts', 'Clear the ground. Raise the deck.', S5, [...column(1, 1, 3), ...column(3, 3, 3), v(1, 3, 1), v(2, 3, 2), v(3, 3, 3)], [v(2, 0, 2), v(2, 1, 2), v(2, 2, 2)]],
  // Chapter 5 — Constraint: block limits and walls that pull apart
  ['Block Budget', 'New: a block limit. Every block counts.', S4, fromRows(2, (y) => (y === 0 ? range(0, 3) : [0, 3]), (y) => (y === 0 ? range(0, 3) : [1, 2])), [], 6],
  ['Corridor', 'Keep the corridor open.', { w: 5, d: 5, h: 4 }, fromRows(4, (y) => (y < 3 ? [0, 4] : range(0, 4)), () => [1, 2, 3])],
  ['Crossed Rows', 'Narrow on one wall, wide on the other.', S5, [...depthRow(0, 2, 0, 4), ...row(1, 2, 0, 4), v(2, 2, 2)]],
  ['Twin Peaks', 'Symmetric on the back, lopsided on the left.', S5, fromProfiles([3, 2, 1, 2, 3], [1, 2, 3, 3, 1]), [], 11],
  ['Rebuild', 'The limit won’t let you just add.', S5, fromRows(3, () => [1, 2, 3], (y) => (y === 0 ? range(0, 4) : [2])), [...row(0, 2, 1, 3), ...row(1, 2, 1, 3), ...row(2, 2, 1, 3)], 11],
  // Chapter 6 — Masterworks: large multi-layer structures
  ['Hollow Pyramid', 'A solid shadow from a hollow form.', { w: 5, d: 5, h: 3 }, fromProfiles([1, 2, 3, 2, 1], [1, 2, 3, 2, 1]), [], 9],
  ['Spiral', 'Around the axis, one step at a time.', S5, [...column(2, 2, 5), v(1, 0, 1), v(3, 1, 1), v(3, 2, 3), v(1, 3, 3), v(1, 4, 1)]],
  ['Lattice', 'The pattern shifts every layer.', { w: 6, d: 6, h: 4 }, fromRows(4, (y) => [0, 2, 4].map((x) => x + (y % 2)), (y) => [0, 2, 4].map((z) => z + ((y + 1) % 2))), [], 12],
  ['Cathedral', 'A nave on the back wall, buttresses on the left.', { w: 6, d: 4, h: 5 }, fromRows(5, (y) => (y < 2 ? [0, 5] : y === 2 ? [0, 1, 4, 5] : range(0, 5)), (y) => [2, 5, 5, 2].flatMap((h, z) => (h > y ? [z] : [])))],
  ['Skyline', 'Two skylines, one city. Clear the strays first.', { w: 6, d: 6, h: 6 }, fromProfiles([6, 3, 4, 1, 5, 2], [2, 5, 3, 6, 1, 4]), [v(3, 4, 0), v(1, 5, 1)], 21],
];

export const LEVELS: Level[] = SPECS.map(([title, tip, size, solution, start = [], maxBlocks = null], index) => {
  const puzzle = createPuzzle(size, solution, start, maxBlocks);
  return {
    id: index + 1,
    chapter: Math.floor(index / 5),
    title,
    tip,
    puzzle,
    par: minMoves(puzzle, puzzle.start),
  };
});
