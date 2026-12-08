import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export type ShapeKind = 'cube' | 'sphere' | 'cylinder';

export type PuzzleShape = {
  kind: ShapeKind;
  label: string;
  color: THREE.Color;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>;
  /** Resting height of the object's centre above the board. */
  baseY: number;
  /** Radius of the selection ring drawn on the board under the object. */
  footprint: number;
};

export type GameScene = {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  shapes: PuzzleShape[];
  selectionRing: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  resize: () => void;
};

export const BOARD_SIZE = 10;

const COLORS = {
  background: 0x0a0f1c,
  boardTop: 0xd6dce8,
  boardSide: 0x1b2335,
  grid: 0x6b7894,
  accent: 0x6c8cff,
  keyLight: 0xfff1e0,
  rimLight: 0x7f9cff,
  skyFill: 0xc4d4ff,
  groundFill: 0x141a2a,
} as const;

const CAMERA_TARGET = new THREE.Vector3(0, 0.6, 0);
const CAMERA_DIRECTION = new THREE.Vector3(1, 0.95, 1).normalize();
const CAMERA_FOV = 35;

function createRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  return renderer;
}

function addLights(scene: THREE.Scene): void {
  const fill = new THREE.HemisphereLight(COLORS.skyFill, COLORS.groundFill, 0.55);
  scene.add(fill);

  // Key light: the shadow-casting "sun". Placed to the left so shadows fall
  // toward the right of the screen where they are clearly visible.
  const key = new THREE.DirectionalLight(COLORS.keyLight, 2.6);
  key.position.set(-7, 11, 3);
  key.target.position.set(0, 0, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.radius = 4;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  const half = BOARD_SIZE * 0.75;
  key.shadow.camera.left = -half;
  key.shadow.camera.right = half;
  key.shadow.camera.top = half;
  key.shadow.camera.bottom = -half;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 40;
  scene.add(key, key.target);

  // Cool rim light from behind for edge definition (no shadows).
  const rim = new THREE.DirectionalLight(COLORS.rimLight, 0.7);
  rim.position.set(4, 6, -9);
  scene.add(rim);
}

function createGridLines(): THREE.LineSegments {
  const half = BOARD_SIZE / 2;
  const points: number[] = [];
  for (let i = 1; i < BOARD_SIZE; i++) {
    const p = -half + i;
    points.push(p, 0, -half, p, 0, half);
    points.push(-half, 0, p, half, 0, p);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  const material = new THREE.LineBasicMaterial({
    color: COLORS.grid,
    transparent: true,
    opacity: 0.35,
  });
  const grid = new THREE.LineSegments(geometry, material);
  grid.position.y = 0.002;
  return grid;
}

function createBorder(): THREE.LineLoop {
  const half = BOARD_SIZE / 2;
  const geometry = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-half, 0, -half),
    new THREE.Vector3(half, 0, -half),
    new THREE.Vector3(half, 0, half),
    new THREE.Vector3(-half, 0, half),
  ]);
  const material = new THREE.LineBasicMaterial({
    color: COLORS.accent,
    transparent: true,
    opacity: 0.8,
  });
  const border = new THREE.LineLoop(geometry, material);
  border.position.y = 0.004;
  return border;
}

function addBoard(scene: THREE.Scene): void {
  const thickness = 0.4;
  const geometry = new THREE.BoxGeometry(BOARD_SIZE, thickness, BOARD_SIZE);
  const top = new THREE.MeshStandardMaterial({
    color: COLORS.boardTop,
    roughness: 0.85,
    metalness: 0,
    envMapIntensity: 0.25,
  });
  const side = new THREE.MeshStandardMaterial({
    color: COLORS.boardSide,
    roughness: 0.6,
    metalness: 0.1,
  });
  // BoxGeometry material order: +x, -x, +y, -y, +z, -z
  const board = new THREE.Mesh(geometry, [side, side, top, side, side, side]);
  board.position.y = -thickness / 2;
  board.receiveShadow = true;
  scene.add(board, createGridLines(), createBorder());
}

function createShape(
  kind: ShapeKind,
  label: string,
  color: number,
  geometry: THREE.BufferGeometry,
  baseY: number,
  footprint: number,
  x: number,
  z: number
): PuzzleShape {
  const material = new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.32,
    metalness: 0,
    clearcoat: 0.6,
    clearcoatRoughness: 0.2,
    emissive: color,
    emissiveIntensity: 0,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, baseY, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = kind;
  return { kind, label, color: new THREE.Color(color), mesh, baseY, footprint };
}

function createShapes(): PuzzleShape[] {
  return [
    createShape(
      'cube',
      'Cube',
      0xff6b5b,
      new THREE.BoxGeometry(1.6, 1.6, 1.6),
      0.8,
      1.35,
      -2.5,
      -1
    ),
    createShape(
      'sphere',
      'Sphere',
      0xffc24b,
      new THREE.SphereGeometry(0.95, 48, 32),
      0.95,
      1.25,
      2.5,
      -2
    ),
    createShape(
      'cylinder',
      'Cylinder',
      0x2fd1b5,
      new THREE.CylinderGeometry(0.75, 0.75, 1.9, 48),
      0.95,
      1.05,
      0.5,
      2.5
    ),
  ];
}

function createSelectionRing(): THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial> {
  const geometry = new THREE.RingGeometry(0.88, 1, 64);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial({
    color: COLORS.accent,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const ring = new THREE.Mesh(geometry, material);
  ring.position.y = 0.01;
  ring.visible = false;
  return ring;
}

/** Fits the whole board in view for any aspect ratio (portrait phones included). */
function fitCamera(camera: THREE.PerspectiveCamera, aspect: number): void {
  camera.aspect = aspect;
  const tanV = Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2));
  const tanH = tanV * aspect;
  // Approximate projected half-extents of the board seen from the isometric angle,
  // padded so the HUD at the top and bottom does not cover the board.
  const halfWidth = BOARD_SIZE * 0.78;
  const halfHeight = BOARD_SIZE * 0.62;
  const distance = Math.max(halfWidth / tanH, halfHeight / tanV) + BOARD_SIZE * 0.3;
  camera.position.copy(CAMERA_DIRECTION).multiplyScalar(distance).add(CAMERA_TARGET);
  camera.lookAt(CAMERA_TARGET);
  camera.far = distance * 3;
  camera.updateProjectionMatrix();
}

export function createGameScene(canvas: HTMLCanvasElement): GameScene {
  const renderer = createRenderer(canvas);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(COLORS.background);
  scene.fog = new THREE.Fog(COLORS.background, 40, 90);

  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.45;
  pmrem.dispose();

  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.1, 200);

  addLights(scene);
  addBoard(scene);

  const shapes = createShapes();
  shapes.forEach((shape) => scene.add(shape.mesh));

  const selectionRing = createSelectionRing();
  scene.add(selectionRing);

  const resize = (): void => {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width === 0 || height === 0) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    fitCamera(camera, width / height);
  };
  resize();

  return { scene, camera, renderer, shapes, selectionRing, resize };
}
