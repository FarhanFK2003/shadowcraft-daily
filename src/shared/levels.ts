import { createPuzzle, minMoves, type GridSize, type Puzzle, type Voxel } from './voxel';

export type Level = {
  id: number;
  chapter: number;
  title: string;
  tip: string;
  puzzle: Puzzle;
  par: number;
};

export const CHAPTERS = ['Foundations', 'Parallax', 'Illusions'] as const;

const v = (x: number, y: number, z: number): Voxel => ({ x, y, z });
const column = (x: number, z: number, height: number, from = 0): Voxel[] =>
  Array.from({ length: height }, (_, i) => v(x, from + i, z));
const row = (y: number, z: number, x0: number, x1: number): Voxel[] =>
  Array.from({ length: x1 - x0 + 1 }, (_, i) => v(x0 + i, y, z));

const S3: GridSize = { w: 3, d: 3, h: 3 };
const S4: GridSize = { w: 4, d: 4, h: 4 };
const S5: GridSize = { w: 5, d: 5, h: 5 };

type Spec = [title: string, tip: string, size: GridSize, solution: Voxel[], start?: Voxel[]];

const SPECS: Spec[] = [
  // Chapter 1 — Foundations
  ['First Light', 'Each wall catches the shadow of one light. Tap the floor to place blocks.', S3, column(1, 1, 2)],
  ['Two Walls', 'The back wall shows width. The left wall shows depth.', S3, row(0, 1, 0, 2)],
  ['Diagonal', 'Fewer blocks can cast the same shadows. Try a diagonal.', S3, [...row(0, 0, 0, 2), v(0, 0, 1), v(0, 0, 2)]],
  ['Staircase', 'Shadows stack by height. Tap a block’s top to build upward.', S3, [...column(0, 1, 3), ...column(1, 1, 2), v(2, 0, 1)]],
  ['Gateway', 'An opening in a shadow must stay empty along the whole light ray.', S3, [...column(0, 1, 2), ...column(2, 1, 2), ...row(2, 1, 0, 2)]],
  // Chapter 2 — Parallax
  ['Offset Towers', 'Pair each shadow column with its partner on the other wall.', S4, [...column(0, 3, 3), v(3, 0, 0)]],
  ['Cross Section', 'Different silhouettes, one structure. Read both walls together.', S4, [v(1, 0, 0), v(1, 1, 0), ...row(2, 0, 0, 2), v(1, 0, 1), v(1, 0, 2)]],
  ['Bridge', 'Decks can overhang. Build sideways from a block’s face.', S4, [...column(0, 1, 2), ...column(3, 1, 2), ...row(2, 1, 0, 3), ...row(2, 2, 0, 3)]],
  ['Twist', 'Blocks may float. Raise the build layer to place them in mid-air.', S4, [v(0, 0, 3), v(1, 1, 2), v(2, 2, 1), v(3, 3, 0)]],
  ['Window', 'Hold the opening on one wall while the other stays solid.', S4, [v(0, 0, 0), v(1, 0, 1), v(2, 0, 2), v(0, 1, 0), v(2, 1, 1), v(0, 1, 2), v(0, 2, 0), v(1, 2, 1), v(2, 2, 2)]],
  // Chapter 3 — Illusions
  ['Ghost Window', 'Start from what is there. Remove only what breaks the shadow.', S5, [...row(0, 3, 1, 3), v(1, 1, 3), v(3, 1, 3), ...row(2, 3, 1, 3), ...column(1, 1, 3)], [...row(0, 3, 1, 3), ...row(1, 3, 1, 3), ...row(2, 3, 1, 3)]],
  ['Floating Cross', 'A cross on both walls needs far fewer blocks than it seems.', S5, [v(2, 0, 2), v(1, 1, 1), v(2, 1, 2), v(3, 1, 3), v(2, 2, 2)]],
  ['Split Tower', 'One tower, two shadows. Take it apart.', S5, [...column(0, 0, 4), ...column(4, 4, 4)], column(2, 2, 4)],
  ['Penrose Steps', 'Stairs that climb opposite ways on each wall.', S5, Array.from({ length: 5 }, (_, y) => Array.from({ length: 5 - y }, (_, i) => v(y + i, y, i))).flat()],
  ['Monolith', 'A doorway on one wall, a frame on the other.', { w: 5, d: 5, h: 4 }, monolith(), [v(2, 0, 2), v(2, 1, 2)]],
];

/** Front: 5×4 slab with a doorway; side: rectangular frame. */
function monolith(): Voxel[] {
  const voxels: Voxel[] = [];
  const front = (y: number): number[] => (y < 2 ? [0, 1, 3, 4] : [0, 1, 2, 3, 4]);
  const side = (y: number): number[] => (y === 0 || y === 3 ? [0, 1, 2, 3, 4] : [0, 4]);
  for (let y = 0; y < 4; y++) {
    const xs = front(y);
    const zs = side(y);
    const n = Math.max(xs.length, zs.length);
    for (let i = 0; i < n; i++) voxels.push(v(xs[i % xs.length] ?? 0, y, zs[i % zs.length] ?? 0));
  }
  return voxels;
}

export const LEVELS: Level[] = SPECS.map(([title, tip, size, solution, start = []], index) => {
  const puzzle = createPuzzle(size, solution, start);
  return {
    id: index + 1,
    chapter: Math.floor(index / 5),
    title,
    tip,
    puzzle,
    par: minMoves(puzzle, puzzle.start),
  };
});
