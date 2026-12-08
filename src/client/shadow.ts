import * as THREE from 'three';
import { BOARD_SIZE, SHAPE_KINDS, maskFromRgba, type Arrangement } from '../shared/puzzle';
import { SHAPES, poseFor } from './puzzle';

/** Resolution of the square silhouette masks used for scoring. */
export const MASK_SIZE = 256;
/** Half-size (world units) of the area captured by the light-view camera. */
const MASK_EXTENT = 8;

export type Crop = { x: number; y: number; size: number };

export type ShadowScorer = {
  targetMask: Uint8Array;
  crop: Crop;
  /** Renders the arrangement's silhouette and returns its binary mask (reused buffer). */
  measure: (arrangement: Arrangement) => Uint8Array;
  /** Board overlay showing where the target shadow falls. */
  ghost: THREE.Mesh;
};

/**
 * The shadow of a directional light on the ground is an affine image of the
 * objects' orthographic silhouette seen along the light direction. Affine maps
 * preserve area ratios, so IoU of light-view silhouettes equals IoU of the
 * actual ground shadows — without depending on shadow-map filtering.
 */
export function createShadowScorer(
  renderer: THREE.WebGLRenderer,
  lightPosition: THREE.Vector3,
  solution: Arrangement
): ShadowScorer {
  const camera = new THREE.OrthographicCamera(
    -MASK_EXTENT,
    MASK_EXTENT,
    MASK_EXTENT,
    -MASK_EXTENT,
    0.1,
    100
  );
  camera.position.copy(lightPosition).normalize().multiplyScalar(40);
  // Orient the mask so the board's far corner (screen-up in the isometric
  // view) is also up in the panel, keeping the two views visually consistent.
  camera.up.set(-1, 0, -1).normalize();
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();

  const maskScene = new THREE.Scene();
  maskScene.background = new THREE.Color(0x000000);
  const white = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const meshes = SHAPE_KINDS.map((kind) => {
    const mesh = new THREE.Mesh(SHAPES[kind].geometry, white);
    maskScene.add(mesh);
    return { kind, mesh };
  });

  const renderTarget = new THREE.WebGLRenderTarget(MASK_SIZE, MASK_SIZE);
  const pixels = new Uint8Array(MASK_SIZE * MASK_SIZE * 4);

  const render = (arrangement: Arrangement, out: Uint8Array): Uint8Array => {
    for (const { kind, mesh } of meshes) {
      const pose = poseFor(kind, arrangement[kind]);
      mesh.position.copy(pose.position);
      mesh.quaternion.copy(pose.quaternion);
    }
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(renderTarget);
    renderer.render(maskScene, camera);
    renderer.readRenderTargetPixels(renderTarget, 0, 0, MASK_SIZE, MASK_SIZE, pixels);
    renderer.setRenderTarget(previous);
    return maskFromRgba(pixels, out);
  };

  const targetMask = render(solution, new Uint8Array(MASK_SIZE * MASK_SIZE));
  const playerMask = new Uint8Array(MASK_SIZE * MASK_SIZE);

  return {
    targetMask,
    crop: computeCrop(targetMask),
    measure: (arrangement) => render(arrangement, playerMask),
    ghost: createGhost(targetMask, camera),
  };
}

/** Square crop around the target silhouette, used for the HUD panel. */
function computeCrop(mask: Uint8Array): Crop {
  let minX = MASK_SIZE;
  let minY = MASK_SIZE;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < MASK_SIZE; y++) {
    for (let x = 0; x < MASK_SIZE; x++) {
      if (mask[y * MASK_SIZE + x]) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    }
  }
  if (maxX < 0) return { x: 0, y: 0, size: MASK_SIZE };
  const span = Math.max(maxX - minX, maxY - minY) + 1;
  const size = Math.min(MASK_SIZE, Math.round(span * 1.3) + 8);
  const clampStart = (center: number): number =>
    THREE.MathUtils.clamp(Math.round(center - size / 2), 0, MASK_SIZE - size);
  return { x: clampStart((minX + maxX) / 2), y: clampStart((minY + maxY) / 2), size };
}

/** Translucent board overlay of the target shadow, with a brighter outline. */
function createGhost(mask: Uint8Array, camera: THREE.OrthographicCamera): THREE.Mesh {
  const data = new Uint8Array(MASK_SIZE * MASK_SIZE * 4);
  const at = (x: number, y: number): number =>
    x < 0 || y < 0 || x >= MASK_SIZE || y >= MASK_SIZE ? 0 : (mask[y * MASK_SIZE + x] ?? 0);
  for (let y = 0; y < MASK_SIZE; y++) {
    for (let x = 0; x < MASK_SIZE; x++) {
      if (!at(x, y)) continue;
      const edge = !at(x - 1, y) || !at(x + 1, y) || !at(x, y - 1) || !at(x, y + 1);
      const o = (y * MASK_SIZE + x) * 4;
      data[o] = 108;
      data[o + 1] = 140;
      data[o + 2] = 255;
      data[o + 3] = edge ? 230 : 46;
    }
  }
  const texture = new THREE.DataTexture(data, MASK_SIZE, MASK_SIZE, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;

  // Each board point maps to the mask pixel it shares a light ray with; that
  // mapping is affine, so per-vertex UVs on a flat quad are exact.
  const geometry = new THREE.PlaneGeometry(BOARD_SIZE, BOARD_SIZE);
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  const v = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).project(camera);
    uv.setXY(i, (v.x + 1) / 2, (v.y + 1) / 2);
  }
  uv.needsUpdate = true;

  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
  const ghost = new THREE.Mesh(geometry, material);
  ghost.position.y = 0.006;
  ghost.renderOrder = 1;
  return ghost;
}

/** Draws target vs. live silhouette into the HUD panel canvas. */
export function drawPanel(
  canvas: HTMLCanvasElement,
  target: Uint8Array,
  player: Uint8Array,
  crop: Crop
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  if (canvas.width !== crop.size) {
    canvas.width = crop.size;
    canvas.height = crop.size;
  }
  const image = ctx.createImageData(crop.size, crop.size);
  const out = image.data;
  for (let row = 0; row < crop.size; row++) {
    // Mask rows start at the bottom (WebGL); canvas rows start at the top.
    const maskRow = crop.y + crop.size - 1 - row;
    for (let col = 0; col < crop.size; col++) {
      const i = maskRow * MASK_SIZE + crop.x + col;
      const t = target[i] ?? 0;
      const p = player[i] ?? 0;
      const o = (row * crop.size + col) * 4;
      if (t && p) {
        out[o] = 236;
        out[o + 1] = 241;
        out[o + 2] = 255;
        out[o + 3] = 255;
      } else if (t) {
        out[o] = 108;
        out[o + 1] = 140;
        out[o + 2] = 255;
        out[o + 3] = 200;
      } else if (p) {
        out[o] = 255;
        out[o + 1] = 107;
        out[o + 2] = 91;
        out[o + 3] = 150;
      }
    }
  }
  ctx.putImageData(image, 0, 0);
}
