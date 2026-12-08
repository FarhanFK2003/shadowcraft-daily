import * as THREE from 'three';

export type ShapeKind = 'cube' | 'sphere' | 'cylinder';

/** Logical, grid-snapped state of one object. `yaw` is in 45° steps. */
export type ShapeState = {
  x: number;
  z: number;
  yaw: number;
  tipped: boolean;
};

export type Arrangement = Record<ShapeKind, ShapeState>;

export type ShapeDef = {
  kind: ShapeKind;
  label: string;
  color: number;
  /** Whether yaw rotation changes the silhouette (false for a sphere). */
  canYaw: boolean;
  /** Whether tipping onto its side changes the silhouette. */
  canTip: boolean;
  geometry: THREE.BufferGeometry;
};

export type Pose = {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  halfX: number;
  halfZ: number;
};

export const BOARD_SIZE = 10;
export const GRID_STEP = 0.5;
export const YAW_STEPS = 8;
export const WIN_THRESHOLD = 0.95;

export const SHAPE_KINDS: readonly ShapeKind[] = ['cube', 'sphere', 'cylinder'];

export const SHAPES: Record<ShapeKind, ShapeDef> = {
  cube: {
    kind: 'cube',
    label: 'Cube',
    color: 0xff6b5b,
    canYaw: true,
    canTip: false,
    geometry: new THREE.BoxGeometry(1.6, 1.6, 1.6),
  },
  sphere: {
    kind: 'sphere',
    label: 'Sphere',
    color: 0xffc24b,
    canYaw: false,
    canTip: false,
    geometry: new THREE.SphereGeometry(0.95, 48, 32),
  },
  cylinder: {
    kind: 'cylinder',
    label: 'Cylinder',
    color: 0x2fd1b5,
    canYaw: true,
    canTip: true,
    geometry: new THREE.CylinderGeometry(0.75, 0.75, 1.9, 48),
  },
};

export const START: Arrangement = {
  cube: { x: -2.5, z: -1, yaw: 0, tipped: false },
  sphere: { x: 2.5, z: -2, yaw: 0, tipped: false },
  cylinder: { x: 0.5, z: 2.5, yaw: 0, tipped: false },
};

/** Predefined solution; the target silhouette is rendered from it. */
export const SOLUTION: Arrangement = {
  cube: { x: -1, z: 0, yaw: 1, tipped: false },
  sphere: { x: 1.5, z: 1, yaw: 0, tipped: false },
  cylinder: { x: 0, z: -2.5, yaw: 2, tipped: true },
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

const euler = new THREE.Euler();

/** Tip (about X) is applied first, then yaw about the vertical axis. */
export function orientation(state: ShapeState): THREE.Quaternion {
  euler.set(state.tipped ? Math.PI / 2 : 0, (state.yaw * Math.PI * 2) / YAW_STEPS, 0, 'YXZ');
  return new THREE.Quaternion().setFromEuler(euler);
}

type Extents = { minY: number; halfX: number; halfZ: number };
const extentCache = new Map<string, Extents>();

/** Exact rotated extents, computed from the geometry's vertices. */
function extentsOf(def: ShapeDef, state: ShapeState): Extents {
  const key = `${def.kind}:${state.yaw}:${state.tipped}`;
  const cached = extentCache.get(key);
  if (cached) return cached;

  const q = orientation(state);
  const position = def.geometry.getAttribute('position');
  const v = new THREE.Vector3();
  const min = new THREE.Vector3(Infinity, Infinity, Infinity);
  const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).applyQuaternion(q);
    min.min(v);
    max.max(v);
  }
  const extents = {
    minY: min.y,
    halfX: (max.x - min.x) / 2,
    halfZ: (max.z - min.z) / 2,
  };
  extentCache.set(key, extents);
  return extents;
}

/** World pose of an object resting on the board in the given state. */
export function poseFor(def: ShapeDef, state: ShapeState): Pose {
  const e = extentsOf(def, state);
  return {
    position: new THREE.Vector3(state.x, -e.minY, state.z),
    quaternion: orientation(state),
    halfX: e.halfX,
    halfZ: e.halfZ,
  };
}

export function snap(value: number): number {
  return Math.round(value / GRID_STEP) * GRID_STEP;
}

/** Largest grid-aligned centre offset that keeps the object fully on the board. */
function limit(half: number): number {
  return Math.floor((BOARD_SIZE / 2 - half + 1e-6) / GRID_STEP) * GRID_STEP;
}

/** Snaps to the grid and clamps so the object stays fully inside the board. */
export function constrain(def: ShapeDef, state: ShapeState): ShapeState {
  const e = extentsOf(def, state);
  const lx = limit(e.halfX);
  const lz = limit(e.halfZ);
  return {
    ...state,
    x: THREE.MathUtils.clamp(snap(state.x), -lx, lx) || 0,
    z: THREE.MathUtils.clamp(snap(state.z), -lz, lz) || 0,
  };
}

/** True if the object's footprint (XZ bounding box) intersects another object's. */
export function hasOverlap(arrangement: Arrangement, kind: ShapeKind): boolean {
  const a = extentsOf(SHAPES[kind], arrangement[kind]);
  const sa = arrangement[kind];
  return SHAPE_KINDS.some((other) => {
    if (other === kind) return false;
    const sb = arrangement[other];
    const b = extentsOf(SHAPES[other], sb);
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
    return sameState(constrain(SHAPES[kind], state), state) && !hasOverlap(arrangement, kind);
  });
}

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
