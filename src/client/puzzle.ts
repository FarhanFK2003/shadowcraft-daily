import * as THREE from 'three';
import {
  DIMENSIONS,
  YAW_STEPS,
  extentsOf,
  type ShapeKind,
  type ShapeState,
} from '../shared/puzzle';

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

export const SHAPES: Record<ShapeKind, ShapeDef> = {
  cube: {
    kind: 'cube',
    label: 'Cube',
    color: 0xff6b5b,
    canYaw: true,
    canTip: false,
    geometry: new THREE.BoxGeometry(DIMENSIONS.cubeSize, DIMENSIONS.cubeSize, DIMENSIONS.cubeSize),
  },
  sphere: {
    kind: 'sphere',
    label: 'Sphere',
    color: 0xffc24b,
    canYaw: false,
    canTip: false,
    geometry: new THREE.SphereGeometry(DIMENSIONS.sphereRadius, 48, 32),
  },
  cylinder: {
    kind: 'cylinder',
    label: 'Cylinder',
    color: 0x2fd1b5,
    canYaw: true,
    canTip: true,
    geometry: new THREE.CylinderGeometry(
      DIMENSIONS.cylinderRadius,
      DIMENSIONS.cylinderRadius,
      DIMENSIONS.cylinderHeight,
      48
    ),
  },
};

const euler = new THREE.Euler();

/** Tip (about X) is applied first, then yaw about the vertical axis. */
function orientation(state: ShapeState): THREE.Quaternion {
  euler.set(state.tipped ? Math.PI / 2 : 0, (state.yaw * Math.PI * 2) / YAW_STEPS, 0, 'YXZ');
  return new THREE.Quaternion().setFromEuler(euler);
}

/** World pose of an object resting on the board in the given state. */
export function poseFor(kind: ShapeKind, state: ShapeState): Pose {
  const e = extentsOf(kind, state);
  return {
    position: new THREE.Vector3(state.x, -e.minY, state.z),
    quaternion: orientation(state),
    halfX: e.halfX,
    halfZ: e.halfZ,
  };
}
