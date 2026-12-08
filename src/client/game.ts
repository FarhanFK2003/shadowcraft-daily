import * as THREE from 'three';
import { createGameScene, KEY_LIGHT_POSITION, type PuzzleShape } from './scene';
import {
  SHAPES,
  SHAPE_KINDS,
  SOLUTION,
  START,
  WIN_THRESHOLD,
  YAW_STEPS,
  cloneArrangement,
  constrain,
  hasOverlap,
  iou,
  poseFor,
  sameState,
  type Pose,
  type ShapeKind,
  type ShapeState,
} from './puzzle';
import { createShadowScorer, drawPanel } from './shadow';

const TAP_MOVE_TOLERANCE_PX = 8;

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
const targetCanvas = requireElement('target-canvas', HTMLCanvasElement);
const scoreValue = requireElement('score-value', HTMLSpanElement);
const meterFill = requireElement('meter-fill', HTMLDivElement);
const movesValue = requireElement('moves-value', HTMLSpanElement);
const selectionPill = requireElement('selection-pill', HTMLDivElement);
const selectionLabel = requireElement('selection-label', HTMLSpanElement);
const selectionSwatch = requireElement('selection-swatch', HTMLSpanElement);
const rotateLeftButton = requireElement('rotate-left', HTMLButtonElement);
const rotateRightButton = requireElement('rotate-right', HTMLButtonElement);
const tipButton = requireElement('tip', HTMLButtonElement);
const resetButton = requireElement('reset', HTMLButtonElement);
const victory = requireElement('victory', HTMLDivElement);
const victoryDetail = requireElement('victory-detail', HTMLParagraphElement);
const playAgainButton = requireElement('play-again', HTMLButtonElement);

const { scene, camera, renderer, shapes, selectionRing, resize } = createGameScene(canvas);
const scorer = createShadowScorer(renderer, KEY_LIGHT_POSITION, SOLUTION);
scene.add(scorer.ghost);

const shapeByKind = new Map<ShapeKind, PuzzleShape>(shapes.map((s) => [s.def.kind, s]));

// ---------------------------------------------------------------------------
// Game state
// ---------------------------------------------------------------------------

let arrangement = cloneArrangement(START);
const poses = new Map<ShapeKind, Pose>();
let moves = 0;
let score = 0;
let won = false;
let selected: ShapeKind | null = null;
let hovered: ShapeKind | null = null;

function updatePose(kind: ShapeKind, snapVisual: boolean): void {
  const pose = poseFor(SHAPES[kind], arrangement[kind]);
  poses.set(kind, pose);
  const shape = shapeByKind.get(kind);
  if (shape && snapVisual) {
    shape.mesh.position.copy(pose.position);
    shape.mesh.quaternion.copy(pose.quaternion);
  }
}

function rescore(): void {
  const playerMask = scorer.measure(arrangement);
  score = iou(scorer.targetMask, playerMask);
  const percent = Math.floor(score * 100);
  scoreValue.textContent = `${percent}%`;
  meterFill.style.width = `${percent}%`;
  meterFill.classList.toggle('matched', score >= WIN_THRESHOLD);
  drawPanel(targetCanvas, scorer.targetMask, playerMask, scorer.crop);
}

function checkVictory(): void {
  if (won || score < WIN_THRESHOLD) return;
  won = true;
  setSelected(null);
  victoryDetail.textContent = `${Math.floor(score * 100)}% match in ${moves} move${moves === 1 ? '' : 's'}`;
  victory.hidden = false;
}

function setMoves(value: number): void {
  moves = value;
  movesValue.textContent = String(moves);
}

/**
 * Applies a new state for one object if it is on the board and does not
 * collide with the others. Returns whether the state changed.
 */
function tryApply(kind: ShapeKind, candidate: ShapeState): boolean {
  const next = constrain(SHAPES[kind], candidate);
  const previous = arrangement[kind];
  if (sameState(next, previous)) return false;
  arrangement[kind] = next;
  if (hasOverlap(arrangement, kind)) {
    arrangement[kind] = previous;
    return false;
  }
  updatePose(kind, false);
  rescore();
  return true;
}

// ---------------------------------------------------------------------------
// Selection & controls
// ---------------------------------------------------------------------------

function setSelected(kind: ShapeKind | null): void {
  selected = kind;
  const def = kind ? SHAPES[kind] : null;
  selectionPill.classList.toggle('active', def !== null);
  selectionLabel.textContent = def ? def.label : 'Tap a shape to select it';
  selectionSwatch.style.background = def ? `#${new THREE.Color(def.color).getHexString()}` : '';
  rotateLeftButton.disabled = !def?.canYaw;
  rotateRightButton.disabled = !def?.canYaw;
  tipButton.disabled = !def?.canTip;
  if (def) {
    selectionRing.visible = true;
    selectionRing.material.opacity = 0;
  }
}

selectionPill.addEventListener('animationend', () => selectionPill.classList.remove('blocked'));

function flashBlocked(): void {
  selectionPill.classList.remove('blocked');
  void selectionPill.offsetWidth; // restart the CSS animation
  selectionPill.classList.add('blocked');
}

function rotateSelected(direction: 1 | -1): void {
  if (won || !selected || !SHAPES[selected].canYaw) return;
  const state = arrangement[selected];
  const yaw = (state.yaw + direction + YAW_STEPS) % YAW_STEPS;
  if (tryApply(selected, { ...state, yaw })) {
    setMoves(moves + 1);
    checkVictory();
  } else {
    flashBlocked();
  }
}

function tipSelected(): void {
  if (won || !selected || !SHAPES[selected].canTip) return;
  const state = arrangement[selected];
  if (tryApply(selected, { ...state, tipped: !state.tipped })) {
    setMoves(moves + 1);
    checkVictory();
  } else {
    flashBlocked();
  }
}

function resetGame(): void {
  arrangement = cloneArrangement(START);
  SHAPE_KINDS.forEach((kind) => updatePose(kind, true));
  setMoves(0);
  won = false;
  victory.hidden = true;
  drag = null;
  setSelected(null);
  rescore();
}

rotateLeftButton.addEventListener('click', () => rotateSelected(1));
rotateRightButton.addEventListener('click', () => rotateSelected(-1));
tipButton.addEventListener('click', tipSelected);
resetButton.addEventListener('click', resetGame);
playAgainButton.addEventListener('click', resetGame);

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') setSelected(null);
  else if (event.key === 'q' || event.key === 'Q') rotateSelected(1);
  else if (event.key === 'e' || event.key === 'E') rotateSelected(-1);
  else if (event.key === 't' || event.key === 'T') tipSelected();
});

// ---------------------------------------------------------------------------
// Pointer input: tap to select, drag to move (mouse, touch and pen)
// ---------------------------------------------------------------------------

type DragState = {
  kind: ShapeKind;
  pointerId: number;
  offsetX: number;
  offsetZ: number;
  start: ShapeState;
};

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const boardPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const planeHit = new THREE.Vector3();
const meshes = shapes.map((shape) => shape.mesh);

let drag: DragState | null = null;
let tap: { pointerId: number; x: number; y: number } | null = null;

function setRay(clientX: number, clientY: number): void {
  const rect = canvas.getBoundingClientRect();
  pointer.set(
    ((clientX - rect.left) / rect.width) * 2 - 1,
    -((clientY - rect.top) / rect.height) * 2 + 1
  );
  raycaster.setFromCamera(pointer, camera);
}

function pickShape(clientX: number, clientY: number): ShapeKind | null {
  setRay(clientX, clientY);
  const hit = raycaster.intersectObjects(meshes, false)[0];
  return shapes.find((shape) => shape.mesh === hit?.object)?.def.kind ?? null;
}

function boardPoint(clientX: number, clientY: number): THREE.Vector3 | null {
  setRay(clientX, clientY);
  return raycaster.ray.intersectPlane(boardPlane, planeHit);
}

canvas.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary || won) return;
  const kind = pickShape(event.clientX, event.clientY);
  const point = kind ? boardPoint(event.clientX, event.clientY) : null;
  if (kind && point) {
    const state = arrangement[kind];
    setSelected(kind);
    drag = {
      kind,
      pointerId: event.pointerId,
      offsetX: state.x - point.x,
      offsetZ: state.z - point.z,
      start: { ...state },
    };
    canvas.setPointerCapture(event.pointerId);
    canvas.style.cursor = 'grabbing';
  } else {
    tap = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  }
});

canvas.addEventListener('pointermove', (event) => {
  if (drag && event.pointerId === drag.pointerId) {
    const point = boardPoint(event.clientX, event.clientY);
    if (!point) return;
    const state = arrangement[drag.kind];
    const x = point.x + drag.offsetX;
    const z = point.z + drag.offsetZ;
    // Slide along one axis when the diagonal move is blocked by another object.
    if (!tryApply(drag.kind, { ...state, x, z })) {
      if (!tryApply(drag.kind, { ...state, x })) tryApply(drag.kind, { ...state, z });
    }
    return;
  }
  if (event.pointerType === 'mouse' && !drag) {
    hovered = pickShape(event.clientX, event.clientY);
    canvas.style.cursor = hovered ? 'grab' : 'default';
  }
});

function endPointer(event: PointerEvent): void {
  if (drag && event.pointerId === drag.pointerId) {
    if (!sameState(drag.start, arrangement[drag.kind])) {
      setMoves(moves + 1);
      checkVictory();
    }
    drag = null;
    canvas.style.cursor = hovered ? 'grab' : 'default';
    return;
  }
  if (tap && event.pointerId === tap.pointerId) {
    const moved = Math.hypot(event.clientX - tap.x, event.clientY - tap.y);
    if (event.type === 'pointerup' && moved <= TAP_MOVE_TOLERANCE_PX) setSelected(null);
    tap = null;
  }
}

canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('pointerleave', () => {
  hovered = null;
  if (!drag) canvas.style.cursor = 'default';
});

new ResizeObserver(resize).observe(canvas);

// ---------------------------------------------------------------------------
// Render loop
// ---------------------------------------------------------------------------

resetGame();

const timer = new THREE.Timer();

renderer.setAnimationLoop((time) => {
  timer.update(time);
  const dt = Math.min(timer.getDelta(), 0.1);
  const elapsed = timer.getElapsed();
  const ease = 1 - Math.exp(-dt * 16);

  for (const shape of shapes) {
    const kind = shape.def.kind;
    const pose = poses.get(kind);
    if (pose) {
      shape.mesh.position.lerp(pose.position, ease);
      shape.mesh.quaternion.slerp(pose.quaternion, ease);
    }
    const glow =
      kind === selected ? 0.22 + Math.sin(elapsed * 3) * 0.06 : kind === hovered ? 0.1 : 0;
    const material = shape.mesh.material;
    material.emissiveIntensity += (glow - material.emissiveIntensity) * ease;
  }

  const selectedPose = selected ? poses.get(selected) : undefined;
  if (selected && selectedPose) {
    const mesh = shapeByKind.get(selected)?.mesh;
    if (mesh) selectionRing.position.set(mesh.position.x, 0.01, mesh.position.z);
    const pulse = 1 + Math.sin(elapsed * 3) * 0.04;
    selectionRing.scale.setScalar(Math.max(selectedPose.halfX, selectedPose.halfZ) * 1.3 * pulse);
    selectionRing.material.opacity += (0.9 - selectionRing.material.opacity) * ease;
  } else if (selectionRing.visible) {
    selectionRing.material.opacity += (0 - selectionRing.material.opacity) * ease;
    if (selectionRing.material.opacity < 0.01) selectionRing.visible = false;
  }

  renderer.render(scene, camera);
});
