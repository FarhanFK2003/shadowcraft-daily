import * as THREE from 'three';
import { createGameScene, type PuzzleShape } from './scene';

const TAP_MOVE_TOLERANCE_PX = 8;
const SELECTED_LIFT = 0.25;

function requireElement<T extends HTMLElement>(
  id: string,
  type: { new (): T; prototype: T }
): T {
  const element = document.getElementById(id);
  if (!(element instanceof type)) {
    throw new Error(`Missing #${id} element`);
  }
  return element;
}

const canvas = requireElement('scene', HTMLCanvasElement);
const selectionLabel = requireElement('selection-label', HTMLSpanElement);
const selectionSwatch = requireElement('selection-swatch', HTMLSpanElement);
const selectionPill = requireElement('selection-pill', HTMLDivElement);

const { scene, camera, renderer, shapes, selectionRing, resize } =
  createGameScene(canvas);

let selected: PuzzleShape | null = null;
let hovered: PuzzleShape | null = null;

// ---------------------------------------------------------------------------
// Picking
// ---------------------------------------------------------------------------

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const meshes = shapes.map((shape) => shape.mesh);

function pickShape(clientX: number, clientY: number): PuzzleShape | null {
  const rect = canvas.getBoundingClientRect();
  pointer.set(
    ((clientX - rect.left) / rect.width) * 2 - 1,
    -((clientY - rect.top) / rect.height) * 2 + 1
  );
  raycaster.setFromCamera(pointer, camera);
  const hit = raycaster.intersectObjects(meshes, false)[0];
  if (!hit) return null;
  return shapes.find((shape) => shape.mesh === hit.object) ?? null;
}

function setSelected(shape: PuzzleShape | null): void {
  selected = shape;
  if (shape) {
    selectionLabel.textContent = shape.label;
    selectionSwatch.style.background = `#${shape.color.getHexString()}`;
    selectionPill.classList.add('active');
    selectionRing.visible = true;
    selectionRing.material.opacity = 0;
  } else {
    selectionLabel.textContent = 'Tap a shape to select it';
    selectionPill.classList.remove('active');
  }
}

// ---------------------------------------------------------------------------
// Input (Pointer Events cover mouse, touch and pen)
// ---------------------------------------------------------------------------

let downX = 0;
let downY = 0;
let activePointer: number | null = null;

canvas.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary) return;
  activePointer = event.pointerId;
  downX = event.clientX;
  downY = event.clientY;
});

canvas.addEventListener('pointerup', (event) => {
  if (event.pointerId !== activePointer) return;
  activePointer = null;
  const moved = Math.hypot(event.clientX - downX, event.clientY - downY);
  if (moved > TAP_MOVE_TOLERANCE_PX) return;
  const shape = pickShape(event.clientX, event.clientY);
  setSelected(shape === selected ? null : shape);
});

canvas.addEventListener('pointercancel', () => {
  activePointer = null;
});

canvas.addEventListener('pointermove', (event) => {
  if (event.pointerType !== 'mouse') return;
  hovered = pickShape(event.clientX, event.clientY);
  canvas.style.cursor = hovered ? 'pointer' : 'default';
});

canvas.addEventListener('pointerleave', () => {
  hovered = null;
  canvas.style.cursor = 'default';
});

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') setSelected(null);
});

new ResizeObserver(resize).observe(canvas);

// ---------------------------------------------------------------------------
// Render loop
// ---------------------------------------------------------------------------

const timer = new THREE.Timer();

renderer.setAnimationLoop((time) => {
  timer.update(time);
  const dt = Math.min(timer.getDelta(), 0.1);
  const elapsed = timer.getElapsed();
  // Frame-rate independent easing factor.
  const ease = 1 - Math.exp(-dt * 12);

  for (const shape of shapes) {
    const isSelected = shape === selected;
    const targetY = shape.baseY + (isSelected ? SELECTED_LIFT : 0);
    shape.mesh.position.y += (targetY - shape.mesh.position.y) * ease;

    const glow = isSelected ? 0.22 + Math.sin(elapsed * 3) * 0.06 : shape === hovered ? 0.1 : 0;
    const material = shape.mesh.material;
    material.emissiveIntensity += (glow - material.emissiveIntensity) * ease;
  }

  if (selected) {
    selectionRing.position.x = selected.mesh.position.x;
    selectionRing.position.z = selected.mesh.position.z;
    const pulse = 1 + Math.sin(elapsed * 3) * 0.04;
    selectionRing.scale.setScalar(selected.footprint * pulse);
    selectionRing.material.opacity += (0.9 - selectionRing.material.opacity) * ease;
  } else if (selectionRing.visible) {
    selectionRing.material.opacity += (0 - selectionRing.material.opacity) * ease;
    if (selectionRing.material.opacity < 0.01) selectionRing.visible = false;
  }

  renderer.render(scene, camera);
});
