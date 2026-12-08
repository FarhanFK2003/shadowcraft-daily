import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { voxelKey, type Evaluation, type GridSize, type Voxel, type WallStatus } from '../shared/voxel';

const COLORS = {
  background: 0xf0efeb,
  floor: 0xebe8e2,
  wall: 0xf7f6f2,
  slab: 0xdedad2,
  gridLine: 0x2a2c30,
  concrete: [0x9a9894, 0x8f8d89, 0xa3a19c],
  graphite: 0x66696e,
  amber: 0xd99538,
} as const;

const CELL_PX = 64;
const WALL_THICKNESS = 0.16;
// True isometric: looking down the (1, 1, 1) diagonal puts the x, y and z axes
// 120° apart on screen (elevation ≈ 35.26°, azimuth 45°).
const VIEW_DIRECTION = new THREE.Vector3(1, 1, 1).normalize();

type WallOverlay = {
  canvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
  mesh: THREE.Mesh;
};

type BlockMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;

type Animation = { mesh: BlockMesh; start: number; kind: 'in' | 'out' | 'pulse' };

export type Pick =
  | { kind: 'block'; voxel: Voxel; normal: THREE.Vector3 }
  | { kind: 'plane'; voxel: Voxel };

export type ShadowScene = ReturnType<typeof createShadowScene>;

export function createShadowScene(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(COLORS.background);

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);

  // --- Lights: two perpendicular projectors + a soft top light -------------
  scene.add(new THREE.HemisphereLight(0xffffff, 0xd8d2c8, 1.1));
  const backLight = createProjector(0xfff6ea, 1.7);
  const sideLight = createProjector(0xfff1e2, 1.35);
  const topLight = createProjector(0xffffff, 0.9);
  topLight.shadow.radius = 3;
  scene.add(backLight, backLight.target, sideLight, sideLight.target, topLight, topLight.target);

  const blockGeometry = new RoundedBoxGeometry(0.96, 0.96, 0.96, 2, 0.05);
  const blockMaterials = COLORS.concrete.map(
    (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.88, metalness: 0 })
  );
  const graphiteMaterial = new THREE.MeshStandardMaterial({ color: COLORS.graphite, roughness: 0.8 });

  let room = new THREE.Group();
  scene.add(room);
  const blocks = new THREE.Group();
  scene.add(blocks);
  const blockMeshes = new Map<string, BlockMesh>();
  const animations: Animation[] = [];

  let size: GridSize = { w: 3, d: 3, h: 3 };
  let frontOverlay: WallOverlay | null = null;
  let sideOverlay: WallOverlay | null = null;
  let backWallMaterial: THREE.MeshStandardMaterial | null = null;
  let leftWallMaterial: THREE.MeshStandardMaterial | null = null;
  let backOverlay: THREE.Mesh | null = null;
  let sideOverlayMesh: THREE.Mesh | null = null;

  // Working layer: invisible pick plane + visible outline when raised.
  const layerPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ color: COLORS.amber, transparent: true, opacity: 0.07, depthWrite: false })
  );
  layerPlane.rotation.x = -Math.PI / 2;
  const layerOutline = new THREE.LineLoop(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: COLORS.amber, transparent: true, opacity: 0.8 })
  );
  scene.add(layerPlane, layerOutline);

  // Hover preview.
  const ghost = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(1.0, 1.0, 1.0)),
    new THREE.LineBasicMaterial({ color: COLORS.amber, transparent: true, opacity: 0.9 })
  );
  ghost.visible = false;
  scene.add(ghost);

  const hintMarker = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(1.04, 1.04, 1.04)),
    new THREE.LineBasicMaterial({ color: COLORS.amber, transparent: true, opacity: 1 })
  );
  hintMarker.visible = false;
  scene.add(hintMarker);
  let hintUntil = 0;

  function createProjector(color: number, intensity: number): THREE.DirectionalLight {
    const light = new THREE.DirectionalLight(color, intensity);
    light.castShadow = true;
    light.shadow.mapSize.set(1024, 1024);
    light.shadow.bias = -0.0004;
    light.shadow.normalBias = 0.02;
    light.shadow.radius = 1.5;
    return light;
  }

  function aimLight(
    light: THREE.DirectionalLight,
    position: THREE.Vector3,
    target: THREE.Vector3,
    halfW: number,
    halfH: number
  ): void {
    light.position.copy(position);
    light.target.position.copy(target);
    const cam = light.shadow.camera;
    cam.left = -halfW;
    cam.right = halfW;
    cam.top = halfH;
    cam.bottom = -halfH;
    cam.near = 0.5;
    cam.far = position.distanceTo(target) + 4;
    cam.updateProjectionMatrix();
  }

  function createOverlay(cols: number, rows: number): WallOverlay {
    const overlayCanvas = document.createElement('canvas');
    overlayCanvas.width = cols * CELL_PX;
    overlayCanvas.height = rows * CELL_PX;
    const texture = new THREE.CanvasTexture(overlayCanvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(cols, rows),
      new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        side: THREE.DoubleSide,
      })
    );
    return { canvas: overlayCanvas, texture, mesh };
  }

  function disposeGroup(group: THREE.Object3D): void {
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
        obj.geometry.dispose();
        const materials: THREE.Material[] = Array.isArray(obj.material) ? obj.material : [obj.material];
        materials.forEach((m) => {
          if (m instanceof THREE.MeshBasicMaterial) m.map?.dispose();
          m.dispose();
        });
      }
    });
  }

  /** Builds the floor, two projection walls and their overlays for a grid size. */
  function setGrid(next: GridSize): void {
    size = next;
    scene.remove(room);
    disposeGroup(room);
    room = new THREE.Group();
    const { w, d, h } = size;
    const wallH = h + 0.6;
    backWallMaterial = new THREE.MeshStandardMaterial({ color: COLORS.wall, roughness: 0.95, transparent: true });
    leftWallMaterial = new THREE.MeshStandardMaterial({ color: COLORS.wall, roughness: 0.95, transparent: true });
    const slabMaterial = new THREE.MeshStandardMaterial({ color: COLORS.slab, roughness: 0.95 });

    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(w + WALL_THICKNESS, 0.2, d + WALL_THICKNESS),
      [slabMaterial, slabMaterial, new THREE.MeshStandardMaterial({ color: COLORS.floor, roughness: 0.95 }), slabMaterial, slabMaterial, slabMaterial]
    );
    floor.position.set((w - WALL_THICKNESS) / 2, -0.1, (d - WALL_THICKNESS) / 2);
    floor.receiveShadow = true;

    const back = new THREE.Mesh(new THREE.BoxGeometry(w + WALL_THICKNESS, wallH, WALL_THICKNESS), backWallMaterial);
    back.position.set((w - WALL_THICKNESS) / 2, wallH / 2 - 0.2, -WALL_THICKNESS / 2);
    back.receiveShadow = true;

    const left = new THREE.Mesh(new THREE.BoxGeometry(WALL_THICKNESS, wallH, d), leftWallMaterial);
    left.position.set(-WALL_THICKNESS / 2, wallH / 2 - 0.2, d / 2);
    left.receiveShadow = true;

    room.add(floor, back, left, createFloorGrid());

    frontOverlay = createOverlay(w, h);
    frontOverlay.mesh.position.set(w / 2, h / 2, 0.004);
    sideOverlay = createOverlay(d, h);
    sideOverlay.mesh.rotation.y = Math.PI / 2;
    backOverlay = frontOverlay.mesh;
    sideOverlayMesh = sideOverlay.mesh;
    sideOverlay.mesh.position.set(0.004, h / 2, d / 2);
    room.add(frontOverlay.mesh, sideOverlay.mesh);
    scene.add(room);

    aimLight(backLight, new THREE.Vector3(w / 2, h / 2, d + 12), new THREE.Vector3(w / 2, h / 2, 0), w / 2 + 1, h / 2 + 1);
    aimLight(sideLight, new THREE.Vector3(w + 12, h / 2, d / 2), new THREE.Vector3(0, h / 2, d / 2), d / 2 + 1, h / 2 + 1);
    aimLight(topLight, new THREE.Vector3(w / 2 + 2, h + 12, d / 2 + 3), new THREE.Vector3(w / 2, 0, d / 2), Math.max(w, d), Math.max(w, d));

    layerPlane.scale.set(w, d, 1);
    layerOutline.geometry.dispose();
    layerOutline.geometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(w, 0, 0),
      new THREE.Vector3(w, 0, d),
      new THREE.Vector3(0, 0, d),
    ]);
    setLayer(0);
    resize();
  }

  function createFloorGrid(): THREE.LineSegments {
    const { w, d } = size;
    const points: number[] = [];
    for (let x = 0; x <= w; x++) points.push(x, 0, 0, x, 0, d);
    for (let z = 0; z <= d; z++) points.push(0, 0, z, w, 0, z);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    const grid = new THREE.LineSegments(
      geometry,
      new THREE.LineBasicMaterial({ color: COLORS.gridLine, transparent: true, opacity: 0.16 })
    );
    grid.position.y = 0.003;
    return grid;
  }

  function setLayer(layer: number): void {
    const y = layer;
    layerPlane.position.set(size.w / 2, y + 0.002, size.d / 2);
    layerOutline.position.y = y + 0.004;
    const raised = layer > 0;
    layerPlane.material.opacity = raised ? 0.09 : 0;
    layerOutline.visible = raised;
  }

  // --- Blocks ---------------------------------------------------------------

  function blockMaterial(v: Voxel, fixed: boolean): THREE.MeshStandardMaterial {
    if (fixed) return graphiteMaterial;
    const index = Math.abs(v.x * 7 + v.y * 13 + v.z * 3) % blockMaterials.length;
    return blockMaterials[index] ?? graphiteMaterial;
  }

  function addBlock(v: Voxel, options: { fixed?: boolean; animate?: boolean } = {}): void {
    const key = voxelKey(v);
    if (blockMeshes.has(key)) return;
    const mesh: BlockMesh = new THREE.Mesh(blockGeometry, blockMaterial(v, options.fixed ?? false));
    mesh.position.set(v.x + 0.5, v.y + 0.5, v.z + 0.5);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.voxel = { ...v };
    blocks.add(mesh);
    blockMeshes.set(key, mesh);
    if (options.animate) {
      mesh.scale.setScalar(0.01);
      animations.push({ mesh, start: performance.now(), kind: 'in' });
    }
  }

  function removeBlock(v: Voxel, animate = true): void {
    const key = voxelKey(v);
    const mesh = blockMeshes.get(key);
    if (!mesh) return;
    blockMeshes.delete(key);
    if (animate) {
      animations.push({ mesh, start: performance.now(), kind: 'out' });
    } else {
      blocks.remove(mesh);
    }
  }

  /** Solved feedback: a ripple through the structure, bottom to top. */
  function celebrate(): void {
    const now = performance.now();
    [...blockMeshes.values()]
      .sort((a, b) => a.position.y - b.position.y || a.position.x + a.position.z - (b.position.x + b.position.z))
      .forEach((mesh, i) => animations.push({ mesh, start: now + i * 45, kind: 'pulse' }));
  }

  function clearBlocks(): void {
    blockMeshes.clear();
    animations.length = 0;
    blocks.clear();
  }

  // --- Wall overlays --------------------------------------------------------

  /** Draws grid, target outline, matched fill and extra-shadow hatching. */
  function drawOverlay(overlay: WallOverlay | null, status: WallStatus, cols: number, toColumn: (a: number) => number): void {
    if (!overlay) return;
    const ctx = overlay.canvas.getContext('2d');
    if (!ctx) return;
    const rows = size.h;
    const px = CELL_PX;
    ctx.clearRect(0, 0, overlay.canvas.width, overlay.canvas.height);

    const cell = (key: string): [number, number] => {
      const [a = 0, y = 0] = key.split(',').map(Number);
      return [toColumn(a) * px, (rows - 1 - y) * px];
    };

    // Fine grid.
    ctx.strokeStyle = 'rgba(42, 44, 48, 0.14)';
    ctx.lineWidth = 2;
    for (let c = 0; c <= cols; c++) line(ctx, c * px, 0, c * px, rows * px);
    for (let r = 0; r <= rows; r++) line(ctx, 0, r * px, cols * px, r * px);

    const target = new Set([...status.matched, ...status.missing]);
    for (const key of status.missing) {
      const [x, y] = cell(key);
      ctx.fillStyle = 'rgba(217, 149, 56, 0.16)';
      ctx.fillRect(x, y, px, px);
    }
    for (const key of status.matched) {
      const [x, y] = cell(key);
      ctx.fillStyle = 'rgba(217, 149, 56, 0.34)';
      ctx.fillRect(x, y, px, px);
    }
    // Extra shadow: hatched in muted red.
    ctx.strokeStyle = 'rgba(178, 64, 44, 0.75)';
    ctx.lineWidth = 3;
    for (const key of status.extra) {
      const [x, y] = cell(key);
      for (let i = -px; i < px; i += 14) line(ctx, x + Math.max(0, i), y + Math.max(0, -i), x + Math.min(px, px + i), y + Math.min(px, px - i));
    }
    // Target outline: edges between target and non-target cells.
    ctx.strokeStyle = 'rgba(217, 149, 56, 1)';
    ctx.lineWidth = 5;
    for (const key of target) {
      const [a = 0, y = 0] = key.split(',').map(Number);
      const [x0, y0] = cell(key);
      const has = (da: number, dy: number): boolean => target.has(`${a + da},${y + dy}`);
      // Which index step is one canvas column to the left (side wall is mirrored).
      const leftStep = toColumn(a + 1) > toColumn(a) ? -1 : 1;
      if (!has(leftStep, 0)) line(ctx, x0, y0, x0, y0 + px);
      if (!has(-leftStep, 0)) line(ctx, x0 + px, y0, x0 + px, y0 + px);
      if (!has(0, 1)) line(ctx, x0, y0, x0 + px, y0);
      if (!has(0, -1)) line(ctx, x0, y0 + px, x0 + px, y0 + px);
    }
    overlay.texture.needsUpdate = true;
  }

  function line(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }

  function showEvaluation(evaluation: Evaluation): void {
    drawOverlay(frontOverlay, evaluation.front, size.w, (x) => x);
    drawOverlay(sideOverlay, evaluation.side, size.d, (z) => size.d - 1 - z);
  }

  // --- Picking --------------------------------------------------------------

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();

  function pick(clientX: number, clientY: number, layer: number, includePlane = true): Pick | null {
    const rect = canvas.getBoundingClientRect();
    pointer.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    // Erasing ignores the layer plane so it never hides blocks at that height.
    const targets: THREE.Object3D[] = includePlane ? [...blockMeshes.values(), layerPlane] : [...blockMeshes.values()];
    const hits = raycaster.intersectObjects(targets, false);
    for (const hit of hits) {
      if (hit.object === layerPlane) {
        const voxel = { x: Math.floor(hit.point.x), y: layer, z: Math.floor(hit.point.z) };
        if (voxel.x < 0 || voxel.z < 0 || voxel.x >= size.w || voxel.z >= size.d) continue;
        return { kind: 'plane', voxel };
      }
      const data: unknown = hit.object.userData.voxel;
      if (!isVoxel(data) || !hit.face) continue;
      const n = hit.face.normal;
      const ax = Math.abs(n.x);
      const ay = Math.abs(n.y);
      const az = Math.abs(n.z);
      const normal =
        ax >= ay && ax >= az
          ? new THREE.Vector3(Math.sign(n.x), 0, 0)
          : ay >= az
            ? new THREE.Vector3(0, Math.sign(n.y), 0)
            : new THREE.Vector3(0, 0, Math.sign(n.z));
      return { kind: 'block', voxel: data, normal };
    }
    return null;
  }

  function isVoxel(value: unknown): value is Voxel {
    return typeof value === 'object' && value !== null && 'x' in value && 'y' in value && 'z' in value;
  }

  function showGhost(v: Voxel | null, erase: boolean): void {
    ghost.visible = v !== null;
    if (!v) return;
    ghost.position.set(v.x + 0.5, v.y + 0.5, v.z + 0.5);
    ghost.scale.setScalar(erase ? 1.06 : 1);
    ghost.material.color.set(erase ? 0xb2402c : COLORS.amber);
  }

  function showHint(v: Voxel, remove: boolean): void {
    hintMarker.position.set(v.x + 0.5, v.y + 0.5, v.z + 0.5);
    hintMarker.material.color.set(remove ? 0xb2402c : COLORS.amber);
    hintMarker.visible = true;
    hintUntil = performance.now() + 2600;
  }

  // --- Camera ---------------------------------------------------------------

  // Orbit state: azimuth around the vertical axis, elevation above the floor.
  const DEFAULT_AZIMUTH = Math.PI / 4;
  const DEFAULT_ELEVATION = Math.asin(VIEW_DIRECTION.y);
  const MIN_ELEVATION = THREE.MathUtils.degToRad(12);
  const MAX_ELEVATION = THREE.MathUtils.degToRad(72);
  const orbit = {
    azimuth: DEFAULT_AZIMUTH,
    elevation: DEFAULT_ELEVATION,
    targetAzimuth: DEFAULT_AZIMUTH,
    targetElevation: DEFAULT_ELEVATION,
  };
  let fittedElevation = Number.NaN;
  let viewWidth = 1;
  let viewHeight = 1;

  function directionFor(azimuth: number, elevation: number): THREE.Vector3 {
    const c = Math.cos(elevation);
    return new THREE.Vector3(c * Math.sin(azimuth), Math.sin(elevation), c * Math.cos(azimuth));
  }

  function resize(): void {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width === 0 || height === 0) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    viewWidth = width;
    viewHeight = height;
    fittedElevation = Number.NaN;
    updateCamera();
  }

  /**
   * Fits the room for the current elevation using the worst case over all
   * azimuths, so the zoom stays steady while the player orbits horizontally.
   */
  function fitProjection(target: THREE.Vector3): void {
    const { w, d, h } = size;
    const up = new THREE.Vector3(0, 1, 0);
    let maxX = 0;
    let maxY = 0;
    // A fixed view (menu preview) fits its own angle tightly; anything the
    // player can orbit fits the worst case over all angles so zoom stays put.
    const azimuths = region && !autoRotate ? [orbit.azimuth] : Array.from({ length: 24 }, (_, i) => (i / 24) * Math.PI * 2);
    for (const azimuth of azimuths) {
      const dir = directionFor(azimuth, orbit.elevation);
      const right = new THREE.Vector3().crossVectors(up, dir).normalize();
      const viewUp = new THREE.Vector3().crossVectors(dir, right);
      for (const cx of [-WALL_THICKNESS, w]) {
        for (const cy of [-0.2, h + 0.4]) {
          for (const cz of [-WALL_THICKNESS, d]) {
            const p = new THREE.Vector3(cx, cy, cz).sub(target);
            maxX = Math.max(maxX, Math.abs(p.dot(right)));
            maxY = Math.max(maxY, Math.abs(p.dot(viewUp)));
          }
        }
      }
    }
    const aspect = viewWidth / viewHeight;
    if (region) {
      // Fit the room into a screen region (CSS px) and centre it there.
      const rw = Math.max(40, region.right - region.left);
      const rh = Math.max(40, region.bottom - region.top);
      const margin = 1.05;
      const halfH = Math.max((maxY * margin * viewHeight) / rh, (maxX * margin * viewWidth) / (rw * aspect));
      const halfW = halfH * aspect;
      const cx = (region.left + region.right) / viewWidth - 1;
      const cy = 1 - (region.top + region.bottom) / viewHeight;
      camera.left = -halfW * (1 + cx);
      camera.right = halfW * (1 - cx);
      camera.top = halfH * (1 - cy);
      camera.bottom = -halfH * (1 + cy);
    } else {
      // Gameplay: leave room for the HUD (top bar and bottom dock).
      const halfH = Math.max(maxY * 1.42, (maxX * 1.12) / aspect);
      const shift = halfH * 0.06;
      camera.left = -halfH * aspect;
      camera.right = halfH * aspect;
      camera.top = halfH - shift;
      camera.bottom = -halfH - shift;
    }
    camera.updateProjectionMatrix();
    fittedElevation = orbit.elevation;
  }

  function updateCamera(): void {
    const { w, d, h } = size;
    const target = new THREE.Vector3(w / 2, h / 2 - 0.3, d / 2);
    const dir = directionFor(orbit.azimuth, orbit.elevation);
    camera.position.copy(dir).multiplyScalar(40).add(target);
    camera.lookAt(target);
    camera.updateMatrixWorld();
    if (Math.abs(fittedElevation - orbit.elevation) > 0.002 || Number.isNaN(fittedElevation)) {
      fitProjection(target);
    }
    // Fade a wall when the camera swings behind it, keeping its target readable.
    fadeWall(backWallMaterial, backOverlay, dir.z);
    fadeWall(leftWallMaterial, sideOverlayMesh, dir.x);
  }

  function fadeWall(material: THREE.MeshStandardMaterial | null, overlay: THREE.Mesh | null, facing: number): void {
    const behind = facing < 0.08;
    if (material) {
      material.opacity = behind ? 0.14 : 1;
      // A faded wall must not hide its own target overlay behind it.
      material.depthWrite = !behind;
    }
    // Overlays always draw after the walls: distance sorting alone can put a
    // wall box in front of its own overlay at some angles and room sizes.
    if (overlay) overlay.renderOrder = 2;
  }

  /** Immediate orbit (drag). Angles in radians. */
  function orbitBy(deltaAzimuth: number, deltaElevation: number): void {
    orbit.azimuth += deltaAzimuth;
    orbit.elevation = THREE.MathUtils.clamp(orbit.elevation + deltaElevation, MIN_ELEVATION, MAX_ELEVATION);
    orbit.targetAzimuth = orbit.azimuth;
    orbit.targetElevation = orbit.elevation;
    updateCamera();
  }

  /** Animated 45° step around the puzzle. */
  function rotateStep(direction: 1 | -1): void {
    orbit.targetAzimuth += (direction * Math.PI) / 4;
  }

  function resetView(): void {
    // Return by the shortest way round to the default isometric angle.
    const turns = Math.round((orbit.azimuth - DEFAULT_AZIMUTH) / (Math.PI * 2));
    orbit.targetAzimuth = DEFAULT_AZIMUTH + turns * Math.PI * 2;
    orbit.targetElevation = DEFAULT_ELEVATION;
  }

  /** x/y: fraction of the viewport to move the structure (right/up); zoom > 1 shrinks it. */
  /** Screen area (CSS px) the room should fill; null = gameplay framing. */
  type Region = { left: number; top: number; right: number; bottom: number };
  let region: Region | null = null;

  function setFraming(next: Region | null): void {
    const same =
      next === region ||
      (next !== null &&
        region !== null &&
        next.left === region.left &&
        next.top === region.top &&
        next.right === region.right &&
        next.bottom === region.bottom);
    if (same) return;
    region = next ? { ...next } : null;
    fittedElevation = Number.NaN;
    updateCamera();
  }

  /** Jumps straight to the default isometric view (used when a puzzle loads). */
  function snapView(): void {
    orbit.azimuth = DEFAULT_AZIMUTH;
    orbit.elevation = DEFAULT_ELEVATION;
    orbit.targetAzimuth = DEFAULT_AZIMUTH;
    orbit.targetElevation = DEFAULT_ELEVATION;
    fittedElevation = Number.NaN;
    updateCamera();
  }

  function isDefaultView(): boolean {
    const da = Math.abs(((orbit.targetAzimuth - DEFAULT_AZIMUTH) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2));
    return Math.min(da, Math.PI * 2 - da) < 0.01 && Math.abs(orbit.targetElevation - DEFAULT_ELEVATION) < 0.01;
  }

  let autoRotate = false;

  function setAutoRotate(enabled: boolean): void {
    if (autoRotate === enabled) return;
    autoRotate = enabled;
    fittedElevation = Number.NaN;
    updateCamera();
  }

  function stepOrbit(): void {
    if (autoRotate) orbit.targetAzimuth += 0.0025;
    const da = orbit.targetAzimuth - orbit.azimuth;
    const de = orbit.targetElevation - orbit.elevation;
    if (Math.abs(da) < 1e-4 && Math.abs(de) < 1e-4) return;
    orbit.azimuth += da * 0.18;
    orbit.elevation += de * 0.18;
    if (Math.abs(da) < 1e-3) orbit.azimuth = orbit.targetAzimuth;
    if (Math.abs(de) < 1e-3) orbit.elevation = orbit.targetElevation;
    updateCamera();
  }

  // --- Frame ----------------------------------------------------------------

  function easeOutBack(t: number): number {
    const c = 1.6;
    return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
  }

  function render(now: number): void {
    stepOrbit();
    for (let i = animations.length - 1; i >= 0; i--) {
      const anim = animations[i];
      if (!anim) continue;
      if (now < anim.start) continue;
      const t = Math.min(1, (now - anim.start) / (anim.kind === 'pulse' ? 420 : 220));
      if (anim.kind === 'pulse') {
        anim.mesh.scale.setScalar(1 + 0.09 * Math.sin(Math.PI * t));
      } else if (anim.kind === 'in') {
        anim.mesh.scale.setScalar(Math.max(0.01, easeOutBack(t)));
      } else {
        anim.mesh.scale.setScalar(Math.max(0.01, 1 - t));
      }
      if (t >= 1) {
        if (anim.kind === 'out') blocks.remove(anim.mesh);
        animations.splice(i, 1);
      }
    }
    if (hintMarker.visible) {
      const remaining = hintUntil - now;
      hintMarker.material.opacity = 0.55 + 0.45 * Math.abs(Math.sin(now / 180));
      if (remaining <= 0) hintMarker.visible = false;
    }
    renderer.render(scene, camera);
  }

  return {
    renderer,
    setGrid,
    setLayer,
    addBlock,
    removeBlock,
    clearBlocks,
    celebrate,
    showEvaluation,
    pick,
    showGhost,
    showHint,
    resize,
    render,
    orbitBy,
    setAutoRotate,
    rotateStep,
    resetView,
    snapView,
    setFraming,
    isDefaultView,
  };
}
