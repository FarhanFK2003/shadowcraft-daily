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
  ['First Light', 'Each wall catches the shadow of one light. Tap the floor to place blocks.', S3, column(1, 1, 2)],
  ['Two Walls', 'The back wall shows width. The left wall shows depth.', S3, row(0, 1, 0, 2)],
  ['Diagonal', 'Fewer blocks can cast the same shadows. Try a diagonal.', S3, [...row(0, 0, 0, 2), v(0, 0, 1), v(0, 0, 2)]],
  ['Staircase', 'Shadows stack by height. Tap a block’s top to build upward.', S3, [...column(0, 1, 3), ...column(1, 1, 2), v(2, 0, 1)]],
  ['Gateway', 'An opening in a shadow must stay empty along the whole light ray.', S3, [...column(0, 1, 2), ...column(2, 1, 2), ...row(2, 1, 0, 2)]],
  // Chapter 2 — Parallax: the walls disagree
  ['Offset Towers', 'Pair each shadow column with its partner on the other wall.', S4, [...column(0, 3, 3), v(3, 0, 0)]],
  ['Cross Section', 'Different silhouettes, one structure. Read both walls together.', S4, [v(1, 0, 0), v(1, 1, 0), ...row(2, 0, 0, 2), v(1, 0, 1), v(1, 0, 2)]],
  ['Bridge', 'Decks can overhang. Build sideways from a block’s face.', S4, [...column(0, 1, 2), ...column(3, 1, 2), ...row(2, 1, 0, 3), ...row(2, 2, 0, 3)]],
  ['Twist', 'Blocks may float. Raise the build layer to place them in mid-air.', S4, [v(0, 0, 3), v(1, 1, 2), v(2, 2, 1), v(3, 3, 0)]],
  ['Window', 'Hold the opening on one wall while the other stays solid.', S4, [v(0, 0, 0), v(1, 0, 1), v(2, 0, 2), v(0, 1, 0), v(2, 1, 1), v(0, 1, 2), v(0, 2, 0), v(1, 2, 1), v(2, 2, 2)]],
  // Chapter 3 — Illusions: what you see is not what is there
  ['Ghost Window', 'Start from what is there. Remove only what breaks the shadow.', S5, [...row(0, 3, 1, 3), v(1, 1, 3), v(3, 1, 3), ...row(2, 3, 1, 3), ...column(1, 1, 3)], [...row(0, 3, 1, 3), ...row(1, 3, 1, 3), ...row(2, 3, 1, 3)]],
  ['Floating Cross', 'A cross on both walls needs far fewer blocks than it seems.', S5, [v(2, 0, 2), v(1, 1, 1), v(2, 1, 2), v(3, 1, 3), v(2, 2, 2)]],
  ['Split Tower', 'One tower, two shadows. Take it apart.', S5, [...column(0, 0, 4), ...column(4, 4, 4)], column(2, 2, 4)],
  ['Penrose Steps', 'Stairs that climb opposite ways on each wall.', S5, Array.from({ length: 5 }, (_, y) => Array.from({ length: 5 - y }, (_, i) => v(y + i, y, i))).flat()],
  ['Monolith', 'A doorway on one wall, a frame on the other.', { w: 5, d: 5, h: 4 }, fromRows(4, (y) => (y < 2 ? [0, 1, 3, 4] : range(0, 4)), (y) => (y === 0 || y === 3 ? range(0, 4) : [0, 4])), [v(2, 0, 2), v(2, 1, 2)]],
  // Chapter 4 — Suspension: structures that leave the floor
  ['Cantilever', 'Arms can reach out over nothing. Build sideways from a block’s face.', S4, [...column(0, 0, 3), ...row(2, 0, 1, 3), ...depthRow(2, 0, 1, 3)]],
  ['Hovering Frame', 'Nothing touches the floor. Raise the layer and build the frame in the air.', S5, [v(1, 1, 1), v(2, 1, 2), v(3, 1, 3), v(1, 2, 1), v(3, 2, 3), v(1, 3, 1), v(2, 3, 2), v(3, 3, 3)]],
  ['Islands', 'Separate clusters, one pair of shadows. Find where each island floats.', S5, [v(0, 0, 4), v(1, 0, 4), v(2, 2, 2), v(2, 3, 2), v(4, 1, 0), v(4, 1, 1)]],
  ['Suspension Bridge', 'A long span with cables above it. Every deck cell needs a block on its ray.', { w: 6, d: 4, h: 5 }, [...column(0, 1, 4), ...column(5, 1, 4), ...row(2, 1, 1, 4), v(1, 3, 1), v(4, 3, 1)]],
  ['Stilts', 'Clear the space beneath the platform, then raise it on stilts.', S5, [...column(1, 1, 3), ...column(3, 3, 3), v(1, 3, 1), v(2, 3, 2), v(3, 3, 3)], [v(2, 0, 2), v(2, 1, 2), v(2, 2, 2)]],
  // Chapter 5 — Constraint: block limits and walls that pull apart
  ['Block Budget', 'New rule: a block limit. Every block must earn its place.', S4, fromRows(2, (y) => (y === 0 ? range(0, 3) : [0, 3]), (y) => (y === 0 ? range(0, 3) : [1, 2])), [], 6],
  ['Corridor', 'Keep the corridor open while the side wall stays solid.', { w: 5, d: 5, h: 4 }, fromRows(4, (y) => (y < 3 ? [0, 4] : range(0, 4)), () => [1, 2, 3])],
  ['Crossed Rows', 'Narrow on one wall, wide on the other. No shortcuts here.', S5, [...depthRow(0, 2, 0, 4), ...row(1, 2, 0, 4), v(2, 2, 2)]],
  ['Twin Peaks', 'Symmetric on one wall, lopsided on the other, within budget.', S5, fromProfiles([3, 2, 1, 2, 3], [1, 2, 3, 3, 1]), [], 11],
  ['Rebuild', 'The limit forces you to rebuild, not just add.', S5, fromRows(3, () => [1, 2, 3], (y) => (y === 0 ? range(0, 4) : [2])), [...row(0, 2, 1, 3), ...row(1, 2, 1, 3), ...row(2, 2, 1, 3)], 11],
  // Chapter 6 — Masterworks: large multi-layer structures
  ['Hollow Pyramid', 'A solid pyramid’s shadows need only a handful of blocks.', { w: 5, d: 5, h: 3 }, fromProfiles([1, 2, 3, 2, 1], [1, 2, 3, 2, 1]), [], 9],
  ['Spiral', 'A spiral seen from two sides becomes two zigzags around an axis.', S5, [...column(2, 2, 5), v(1, 0, 1), v(3, 1, 1), v(3, 2, 3), v(1, 3, 3), v(1, 4, 1)]],
  ['Lattice', 'Checkerboard shadows from a floating lattice. Mind the limit.', { w: 6, d: 6, h: 4 }, fromRows(4, (y) => [0, 2, 4].map((x) => x + (y % 2)), (y) => [0, 2, 4].map((z) => z + ((y + 1) % 2))), [], 12],
  ['Cathedral', 'An arched nave on one wall, stepped buttresses on the other.', { w: 6, d: 4, h: 5 }, fromRows(5, (y) => (y < 2 ? [0, 5] : y === 2 ? [0, 1, 4, 5] : range(0, 5)), (y) => [2, 5, 5, 2].flatMap((h, z) => (h > y ? [z] : [])))],
  ['Skyline', 'Two skylines, one city. Clear the stray blocks and stay within the limit.', { w: 6, d: 6, h: 6 }, fromProfiles([6, 3, 4, 1, 5, 2], [2, 5, 3, 6, 1, 4]), [v(3, 4, 0), v(1, 5, 1)], 21],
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
