import { showToast } from '@devvit/web/client';
import { createShadowScene } from './scene';
import {
  getAudioPrefs,
  initAudio,
  playSound,
  setMusicEnabled,
  setMusicScene,
  setMusicVolume,
  setSoundEnabled,
  setVolume,
} from './audio';
import { fetchCampaign, fetchLeaderboard, fetchPuzzle, submitCampaign, submitResult } from './api';
import { generateDailyPuzzle, puzzleNumber, utcDateKey } from '../shared/daily';
import type { LeaderboardResponse, PlayerResult, StreakInfo } from '../shared/api';
import { CHAPTERS, LEVELS, type Level } from '../shared/levels';
import {
  evaluate,
  inBounds,
  nextHint,
  planMoves,
  starsFor,
  voxelKey,
  type Hint,
  type Puzzle,
  type Voxel,
  type WallStatus,
} from '../shared/voxel';
import {
  isUnlocked,
  levelStars,
  loadLocalProgress,
  mergeProgress,
  nextLevelId,
  sanitize,
  saveLocalProgress,
  totalStars,
  type CampaignProgress,
} from './progress';

function requireElement<T extends HTMLElement>(id: string, type: { new (): T; prototype: T }): T {
  const element = document.getElementById(id);
  if (!(element instanceof type)) throw new Error(`Missing #${id} element`);
  return element;
}

const el = {
  canvas: requireElement('scene', HTMLCanvasElement),
  menu: requireElement('menu-button', HTMLButtonElement),
  eyebrow: requireElement('level-eyebrow', HTMLSpanElement),
  title: requireElement('level-title', HTMLHeadingElement),
  moves: requireElement('moves', HTMLElement),
  par: requireElement('par', HTMLElement),
  matchValue: requireElement('match-value', HTMLSpanElement),
  wallLeft: requireElement('wall-left', HTMLDivElement),
  wallBack: requireElement('wall-back', HTMLDivElement),
  wallLeftCount: requireElement('wall-left-count', HTMLSpanElement),
  wallBackCount: requireElement('wall-back-count', HTMLSpanElement),
  wallLeftBar: requireElement('wall-left-bar', HTMLElement),
  wallBackBar: requireElement('wall-back-bar', HTMLElement),
  continueButton: requireElement('continue-button', HTMLButtonElement),
  continueSub: requireElement('continue-sub', HTMLSpanElement),
  dailyScreen: requireElement('daily-screen', HTMLElement),
  dailyBack: requireElement('daily-back', HTMLButtonElement),
  dailyTitle: requireElement('daily-title', HTMLSpanElement),
  dailyDate: requireElement('daily-date', HTMLSpanElement),
  dailyBoardCount: requireElement('daily-board-count', HTMLSpanElement),
  continueLabel: requireElement('continue-label', HTMLSpanElement),
  campaignProgress: requireElement('campaign-progress', HTMLSpanElement),
  campaignBar: requireElement('campaign-bar', HTMLElement),
  homeHead: requireElement('home-head', HTMLElement),
  homeNav: requireElement('home-nav', HTMLElement),
  dailyHead: requireElement('daily-head', HTMLElement),
  dailySheet: requireElement('daily-sheet', HTMLDivElement),
  dailyStatus: requireElement('daily-status', HTMLSpanElement),
  dailyMeta: requireElement('daily-meta', HTMLSpanElement),
  dailyStreak: requireElement('daily-streak', HTMLElement),
  dailyLongest: requireElement('daily-longest', HTMLElement),
  dailyToday: requireElement('daily-today', HTMLElement),
  dailyPlay: requireElement('daily-play', HTMLButtonElement),
  dailyPlayLabel: requireElement('daily-play-label', HTMLSpanElement),
  dailyBoard: requireElement('daily-board', HTMLOListElement),
  dailyBoardStatus: requireElement('daily-board-status', HTMLParagraphElement),
  tip: requireElement('tip', HTMLParagraphElement),
  build: requireElement('tool-build', HTMLButtonElement),
  erase: requireElement('tool-erase', HTMLButtonElement),
  layerDown: requireElement('layer-down', HTMLButtonElement),
  layerUp: requireElement('layer-up', HTMLButtonElement),
  layerValue: requireElement('layer-value', HTMLSpanElement),
  undo: requireElement('undo', HTMLButtonElement),
  hint: requireElement('hint', HTMLButtonElement),
  reset: requireElement('reset', HTMLButtonElement),
  home: requireElement('home-screen', HTMLElement),
  levels: requireElement('levels-screen', HTMLElement),
  openCampaign: requireElement('open-campaign', HTMLButtonElement),
  openDaily: requireElement('open-daily', HTMLButtonElement),
  levelsBack: requireElement('levels-back', HTMLButtonElement),
  chapters: requireElement('chapters', HTMLDivElement),
  totalStars: requireElement('total-stars', HTMLSpanElement),
  complete: requireElement('complete', HTMLDivElement),
  completeEyebrow: requireElement('complete-eyebrow', HTMLSpanElement),
  completeTitle: requireElement('complete-title', HTMLHeadingElement),
  completeStars: requireElement('complete-stars', HTMLDivElement),
  completeDetail: requireElement('complete-detail', HTMLParagraphElement),
  completePrimary: requireElement('complete-primary', HTMLButtonElement),
  completeSecondary: requireElement('complete-secondary', HTMLButtonElement),
  completeRetry: requireElement('complete-retry', HTMLButtonElement),
  completeStatus: requireElement('complete-status', HTMLParagraphElement),
  resultStats: requireElement('result-stats', HTMLDivElement),
  statMoves: requireElement('stat-moves', HTMLSpanElement),
  statTime: requireElement('stat-time', HTMLSpanElement),
  statStreak: requireElement('stat-streak', HTMLSpanElement),
  leaderboard: requireElement('leaderboard', HTMLOListElement),
  blocksMetric: requireElement('blocks-metric', HTMLDivElement),
  blocks: requireElement('blocks', HTMLElement),
  rotateLeft: requireElement('rotate-left', HTMLButtonElement),
  rotateRight: requireElement('rotate-right', HTMLButtonElement),
  resetView: requireElement('reset-view', HTMLButtonElement),
  soundHome: requireElement('sound-button-home', HTMLButtonElement),
  soundGame: requireElement('sound-button-game', HTMLButtonElement),
  soundPanel: requireElement('sound-panel', HTMLDivElement),
  soundEnabled: requireElement('sound-enabled', HTMLInputElement),
  soundVolume: requireElement('sound-volume', HTMLInputElement),
  musicEnabled: requireElement('music-enabled', HTMLInputElement),
  musicVolume: requireElement('music-volume', HTMLInputElement),
};

const view = createShadowScene(el.canvas);

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

type Session = {
  puzzle: Puzzle;
  par: number;
  level: Level | null;
  /** Set for the daily challenge. */
  dailyDate: string | null;
};

// Server state (daily challenge, identity). Falls back to offline play.
let online = false;
let username: string | null = null;
let dailyDate = utcDateKey();
let dailyResult: PlayerResult | null = null;
let streak: StreakInfo = { current: 0, longest: 0 };

let progress: CampaignProgress = loadLocalProgress();
let session: Session | null = null;
let voxels = new Map<string, Voxel>();
let history: Hint[] = [];
let moves = 0;
let layer = 0;
let tool: 'build' | 'erase' = 'build';
let solved = false;

function currentVoxels(): Voxel[] {
  return [...voxels.values()];
}

/** Which non-game structure is on screen behind the menus. */
let backdrop: 'showcase' | 'daily' | null = null;

function startSession(next: Session, fixedStart = true): void {
  backdrop = null;
  // Soft fade between puzzles.
  el.canvas.classList.remove('enter');
  void el.canvas.offsetWidth;
  el.canvas.classList.add('enter');
  session = next;
  view.setGrid(next.puzzle.size);
  view.clearBlocks();
  voxels = new Map(next.puzzle.start.map((v) => [voxelKey(v), { ...v }]));
  next.puzzle.start.forEach((v) => view.addBlock(v, { fixed: fixedStart }));
  history = [];
  moves = 0;
  solved = false;
  setLayer(0);
  setTool('build');
  el.par.textContent = String(next.par);
  view.snapView();
  updateViewButton();
  refresh();
}

function startLevel(level: Level): void {
  el.eyebrow.textContent = `Chapter ${level.chapter + 1} · ${CHAPTERS[level.chapter] ?? ''}`;
  el.title.textContent = `${level.id}. ${level.title}`;
  el.tip.textContent = level.tip;
  startSession({ puzzle: level.puzzle, par: level.par, level, dailyDate: null });
  showScreen('play');
}

function startDaily(): void {
  const { puzzle, par } = generateDailyPuzzle(dailyDate);
  el.eyebrow.textContent = 'Daily challenge';
  el.title.textContent = `ShadowCraft #${puzzleNumber(dailyDate)}`;
  el.tip.textContent = 'Match both walls. Fewer moves rank higher.';
  startSession({ puzzle, par, level: null, dailyDate });
  showScreen('play');
  // Starts the server-side timer; failures leave the game playable offline.
  if (online) fetchPuzzle(true).catch((error: unknown) => console.error('Daily start failed:', error));
}

// ---------------------------------------------------------------------------
// Moves
// ---------------------------------------------------------------------------

function apply(action: Hint, record: boolean): void {
  const key = voxelKey(action.voxel);
  if (action.type === 'add') {
    voxels.set(key, { ...action.voxel });
    view.addBlock(action.voxel, { animate: true });
  } else {
    voxels.delete(key);
    view.removeBlock(action.voxel);
  }
  if (record) {
    history.push(action);
    moves++;
  }
}

function atBlockLimit(): boolean {
  const limit = session?.puzzle.maxBlocks ?? null;
  return limit !== null && voxels.size >= limit;
}

function flashLimit(): void {
  el.blocksMetric.classList.remove('flash');
  void el.blocksMetric.offsetWidth;
  el.blocksMetric.classList.add('flash');
}

function perform(action: Hint): void {
  if (!session || solved) return;
  if (action.type === 'add' && atBlockLimit()) {
    flashLimit();
    playSound('limit');
    return;
  }
  apply(action, true);
  playSound(action.type === 'add' ? 'place' : 'remove');
  refresh(true);
  checkSolved();
}

function undo(): void {
  const last = history.pop();
  if (!last || solved) return;
  apply({ type: last.type === 'add' ? 'remove' : 'add', voxel: last.voxel }, false);
  moves = Math.max(0, moves - 1);
  playSound('undo');
  refresh();
}

function reset(): void {
  if (session) startSession(session);
}

function hint(): void {
  if (!session || solved) return;
  const next = nextHint(session.puzzle, currentVoxels());
  if (!next) return;
  playSound('hint');
  if (next.type === 'add' && next.voxel.y !== layer) setLayer(next.voxel.y);
  setTool(next.type === 'add' ? 'build' : 'erase');
  view.showHint(next.voxel, next.type === 'remove');
}

/** Last evaluation, so feedback sounds react only to changes the player made. */
let lastScore = 0;
let lastWalls = { front: false, side: false };

function refresh(feedback = false): void {
  if (!session) return;
  const evaluation = evaluate(session.puzzle, currentVoxels());
  const walls = {
    front: evaluation.front.missing.length === 0 && evaluation.front.extra.length === 0,
    side: evaluation.side.missing.length === 0 && evaluation.side.extra.length === 0,
  };
  if (feedback && !evaluation.solved) {
    if ((walls.front && !lastWalls.front) || (walls.side && !lastWalls.side)) playSound('wallMatch');
    else if (evaluation.score > lastScore + 1e-9) playSound('improve');
  }
  lastScore = evaluation.score;
  lastWalls = walls;
  view.showEvaluation(evaluation);
  const percent = Math.round(evaluation.score * 100);
  el.matchValue.textContent = `${percent}%`;
  showWall(el.wallBack, el.wallBackCount, el.wallBackBar, evaluation.front);
  showWall(el.wallLeft, el.wallLeftCount, el.wallLeftBar, evaluation.side);
  el.moves.textContent = String(moves);
  el.undo.disabled = history.length === 0;
  const limit = session.puzzle.maxBlocks;
  el.blocksMetric.hidden = limit === null;
  el.blocks.textContent = limit === null ? '' : `${voxels.size}/${limit}`;
  el.blocksMetric.classList.toggle('full', limit !== null && voxels.size >= limit);
}

/** Per-wall readout: matched target cells, with extra shadow flagged. */
function showWall(row: HTMLElement, count: HTMLElement, bar: HTMLElement, status: WallStatus): void {
  const total = status.matched.length + status.missing.length;
  count.textContent = status.extra.length
    ? `${status.matched.length}/${total} · +${status.extra.length}`
    : `${status.matched.length}/${total}`;
  bar.style.width = `${total ? (status.matched.length / total) * 100 : 0}%`;
  row.classList.toggle('done', status.missing.length === 0 && status.extra.length === 0);
  row.classList.toggle('over', status.extra.length > 0);
}

function checkSolved(): void {
  if (!session || solved) return;
  if (!evaluate(session.puzzle, currentVoxels()).solved) return;
  solved = true;
  view.showGhost(null, false);
  view.celebrate();
  playSound('complete');
  window.setTimeout(() => (session?.dailyDate ? showDailyComplete() : showLevelComplete()), 900);
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

function setTool(next: 'build' | 'erase'): void {
  tool = next;
  el.build.classList.toggle('active', tool === 'build');
  el.erase.classList.toggle('active', tool === 'erase');
  el.build.setAttribute('aria-pressed', String(tool === 'build'));
  el.erase.setAttribute('aria-pressed', String(tool === 'erase'));
}

function setLayer(next: number): void {
  const max = (session?.puzzle.size.h ?? 1) - 1;
  layer = Math.max(0, Math.min(max, next));
  el.layerValue.textContent = String(layer + 1);
  el.layerDown.disabled = layer === 0;
  el.layerUp.disabled = layer === max;
  view.setLayer(layer);
}

/** Resolves what a tap at the given point would do. */
let lastPickHit = false;

function actionAt(clientX: number, clientY: number): Hint | null {
  lastPickHit = false;
  if (!session) return null;
  const picked = view.pick(clientX, clientY, layer, tool === 'build');
  if (!picked) return null;
  lastPickHit = true;
  if (tool === 'erase') {
    return picked.kind === 'block' ? { type: 'remove', voxel: picked.voxel } : null;
  }
  const voxel =
    picked.kind === 'plane'
      ? picked.voxel
      : {
          x: picked.voxel.x + picked.normal.x,
          y: picked.voxel.y + picked.normal.y,
          z: picked.voxel.z + picked.normal.z,
        };
  if (!inBounds(session.puzzle.size, voxel) || voxels.has(voxelKey(voxel))) return null;
  return { type: 'add', voxel };
}

/** Player-initiated tool and layer changes (with a click of feedback). */
function chooseTool(next: 'build' | 'erase'): void {
  if (tool !== next) playSound('select');
  setTool(next);
}

function stepLayer(delta: number): void {
  const before = layer;
  setLayer(layer + delta);
  if (layer !== before) playSound('layer');
}

el.build.addEventListener('click', () => chooseTool('build'));
el.erase.addEventListener('click', () => chooseTool('erase'));
el.layerDown.addEventListener('click', () => stepLayer(-1));
el.layerUp.addEventListener('click', () => stepLayer(1));
el.undo.addEventListener('click', undo);
el.hint.addEventListener('click', hint);
el.reset.addEventListener('click', () => {
  if (!session || moves === 0) return reset();
  playSound('reset');
  reset();
});

window.addEventListener('keydown', (event) => {
  if (document.body.dataset.screen !== 'play') return;
  if (event.key === 'b' || event.key === 'B') chooseTool('build');
  else if (event.key === 'e' || event.key === 'E') chooseTool('erase');
  else if (event.key === 'ArrowLeft') el.rotateLeft.click();
  else if (event.key === 'ArrowRight') el.rotateRight.click();
  else if (event.key === 'v' || event.key === 'V') el.resetView.click();
  else if (event.key === 'ArrowUp') stepLayer(1);
  else if (event.key === 'ArrowDown') stepLayer(-1);
  else if ((event.key === 'z' || event.key === 'Z') && (event.ctrlKey || event.metaKey)) undo();
});

// ---------------------------------------------------------------------------
// Pointer input: tap to act, hover to preview
// ---------------------------------------------------------------------------

// A press is either a tap (place/erase) or a drag (orbit the camera), never
// both: once the pointer travels past the tolerance it can no longer act.
const TAP_TOLERANCE_PX = 8;
const ORBIT_SPEED = 0.009;
type Press = { id: number; startX: number; startY: number; lastX: number; lastY: number; dragging: boolean; turned: number };
const ORBIT_TICK = Math.PI / 4;
let press: Press | null = null;
let extraPointers = 0;

el.canvas.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary) {
    // Second finger: treat as a gesture, never a tap.
    extraPointers++;
    if (press) press.dragging = true;
    return;
  }
  press = { id: event.pointerId, startX: event.clientX, startY: event.clientY, lastX: event.clientX, lastY: event.clientY, dragging: false, turned: 0 };
  el.canvas.setPointerCapture(event.pointerId);
});

el.canvas.addEventListener('pointermove', (event) => {
  if (press && event.pointerId === press.id) {
    if (!press.dragging && Math.hypot(event.clientX - press.startX, event.clientY - press.startY) > TAP_TOLERANCE_PX) {
      press.dragging = true;
      view.showGhost(null, false);
      el.canvas.classList.add('orbiting');
    }
    if (press.dragging && extraPointers === 0) {
      const turn = -(event.clientX - press.lastX) * ORBIT_SPEED;
      view.orbitBy(turn, (event.clientY - press.lastY) * ORBIT_SPEED * 0.7);
      updateViewButton();
      press.turned += Math.abs(turn);
      if (press.turned >= ORBIT_TICK) {
        press.turned %= ORBIT_TICK;
        playSound('rotate');
      }
    }
    press.lastX = event.clientX;
    press.lastY = event.clientY;
    return;
  }
  if (!press && event.pointerType === 'mouse') preview(event.clientX, event.clientY);
});

function endPress(event: PointerEvent): void {
  if (!event.isPrimary) {
    extraPointers = Math.max(0, extraPointers - 1);
    return;
  }
  if (!press || event.pointerId !== press.id) return;
  const wasTap = !press.dragging && event.type === 'pointerup';
  press = null;
  el.canvas.classList.remove('orbiting');
  if (!wasTap || document.body.dataset.screen !== 'play') return;
  const action = actionAt(event.clientX, event.clientY);
  if (action) perform(action);
  else if (lastPickHit && !solved) playSound('invalid');
  if (event.pointerType === 'mouse') preview(event.clientX, event.clientY);
}

el.canvas.addEventListener('pointerup', endPress);
el.canvas.addEventListener('pointercancel', endPress);

function updateViewButton(): void {
  el.resetView.disabled = view.isDefaultView();
}

el.rotateLeft.addEventListener('click', () => {
  playSound('rotate');
  view.rotateStep(-1);
  updateViewButton();
});
el.rotateRight.addEventListener('click', () => {
  playSound('rotate');
  view.rotateStep(1);
  updateViewButton();
});
el.resetView.addEventListener('click', () => {
  playSound('rotate');
  view.resetView();
  updateViewButton();
});

function preview(clientX: number, clientY: number): void {
  if (document.body.dataset.screen !== 'play' || solved) {
    view.showGhost(null, false);
    return;
  }
  const action = actionAt(clientX, clientY);
  view.showGhost(action ? action.voxel : null, action?.type === 'remove');
  el.canvas.style.cursor = action ? 'pointer' : 'default';
}

el.canvas.addEventListener('pointerleave', () => view.showGhost(null, false));

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------

type ScreenName = 'home' | 'levels' | 'daily' | 'play';

function showScreen(name: ScreenName): void {
  document.body.dataset.screen = name;
  el.home.hidden = name !== 'home';
  el.levels.hidden = name !== 'levels';
  el.dailyScreen.hidden = name !== 'daily';
  el.complete.hidden = true;
  closeSoundPanel();
  setMusicScene(name === 'play' ? 'play' : 'menu');
  // Menus slowly turn the scene; gameplay returns to the default view.
  // Only the home showcase turns; the daily preview holds the isometric view.
  view.setAutoRotate(name === 'home' || name === 'levels');
  if (name === 'daily') view.snapView();
  if (name === 'play') {
    view.snapView();
    updateViewButton();
  } else {
    view.showGhost(null, false);
  }
  if (name === 'home') {
    if (!hasLevelInProgress() && !hasDailyInProgress()) showShowcase();
    renderHome();
  }
  if (name === 'levels') renderLevels();
  if (name === 'daily') renderDaily();
  applyFraming();
  // Re-fit once layout has settled (fonts, Reddit's frame sizing).
  requestAnimationFrame(applyFraming);
}

/**
 * Fits the 3D room into the free space each screen leaves: between the
 * header and the menu on phones, beside the text column on wider screens.
 */
function applyFraming(): void {
  const screen = document.body.dataset.screen;
  // Measure against the canvas, not the window: inside Reddit's frame the two can differ.
  const canvas = el.canvas.getBoundingClientRect();
  const W = canvas.width;
  const H = canvas.height;
  const rel = (r: DOMRect) => ({
    left: r.left - canvas.left,
    right: r.right - canvas.left,
    top: r.top - canvas.top,
    bottom: r.bottom - canvas.top,
  });
  const wide = W >= 760;
  if (screen === 'play') {
    view.setFraming(null);
  } else if (screen === 'daily') {
    const head = rel(el.dailyHead.getBoundingClientRect());
    const sheet = rel(el.dailySheet.getBoundingClientRect());
    view.setFraming(
      wide
        ? { left: 24, top: head.bottom + 16, right: sheet.left - 24, bottom: H - 24 }
        : { left: head.left, top: head.bottom + 8, right: head.right, bottom: sheet.top - 8 }
    );
  } else if (screen === 'home') {
    const head = rel(el.homeHead.getBoundingClientRect());
    const nav = rel(el.homeNav.getBoundingClientRect());
    view.setFraming(
      wide
        ? { left: nav.right + 40, top: 32, right: W - 32, bottom: H - 32 }
        : { left: nav.left, top: head.bottom + 16, right: nav.right, bottom: nav.top - 16 }
    );
  } else {
    view.setFraming({ left: 16, top: 16, right: W - 16, bottom: H - 16 });
  }
}

const STAR_PATH = 'M12 2l2.9 6.6 7.1.6-5.4 4.7 1.6 7L12 17.3 5.8 20.9l1.6-7L2 9.2l7.1-.6z';
const LOCK_PATHS = ['M7 11V8a5 5 0 0 1 10 0v3', 'M5 11h14v10H5z'];

function svgIcon(className: string, paths: string[], filled = false): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    if (filled) path.setAttribute('stroke', 'none');
    svg.append(path);
  }
  return svg;
}

function starIcons(count: number, total = 3): SVGSVGElement[] {
  return Array.from({ length: total }, (_, i) => svgIcon(i < count ? 'star on' : 'star', [STAR_PATH], true));
}

function span(className: string, text: string): HTMLSpanElement {
  const element = document.createElement('span');
  element.className = className;
  element.textContent = text;
  return element;
}

/** True when the current session is an unfinished, started campaign level. */
function hasLevelInProgress(): boolean {
  return session?.level !== null && session?.level !== undefined && !solved && moves > 0;
}

function formatDate(dateKey: string): string {
  return new Date(`${dateKey}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });
}

function hasDailyInProgress(): boolean {
  return session?.dailyDate === dailyDate && !solved && moves > 0;
}

function renderHome(): void {
  const done = Object.keys(progress).length;
  const stars = totalStars(progress);
  const complete = done >= LEVELS.length;
  const resume = hasLevelInProgress() ? (session?.level ?? null) : null;
  const next = resume ?? LEVELS.find((l) => l.id === nextLevelId(progress)) ?? LEVELS[0];

  if (complete && !resume) {
    el.continueLabel.textContent = 'Replay a level';
    el.continueSub.textContent = `All ${LEVELS.length} levels completed`;
  } else {
    el.continueLabel.textContent = done || resume ? 'Continue playing' : 'Start playing';
    el.continueSub.textContent = next ? `Level ${next.id} · ${next.title}${resume ? ' · in progress' : ''}` : '';
  }
  el.campaignProgress.textContent = done
    ? `${done} of ${LEVELS.length} levels completed · ${stars} star${stars === 1 ? '' : 's'}`
    : `${LEVELS.length} levels in ${CHAPTERS.length} chapters`;
  el.campaignBar.style.width = `${(done / LEVELS.length) * 100}%`;
  renderDailyCard();
}

function renderDailyCard(): void {
  const number = `#${puzzleNumber(dailyDate)}`;
  el.dailyStatus.textContent = dailyResult
    ? `${number} · Solved in ${dailyResult.moves} moves`
    : `${number} · Ready to play`;
  el.openDaily.classList.toggle('solved', dailyResult !== null);
}

function showDailyPreview(): void {
  if (hasDailyInProgress() || backdrop === 'daily') return;
  const { puzzle, par } = generateDailyPuzzle(dailyDate);
  startSession({ puzzle, par, level: null, dailyDate: null });
  backdrop = 'daily';
}

function renderLevels(): void {
  el.totalStars.replaceChildren(...starIcons(1, 1), `${totalStars(progress)}/${LEVELS.length * 3}`);
  const current = nextLevelId(progress);
  el.chapters.replaceChildren(
    ...CHAPTERS.map((name, chapter) => {
      const levels = LEVELS.filter((l) => l.chapter === chapter);
      const unlocked = levels.some((l) => isUnlocked(progress, l.id));
      const section = document.createElement('section');
      section.className = unlocked ? 'chapter' : 'chapter locked';
      const head = document.createElement('div');
      head.className = 'chapter-head';
      const chapterStars = levels.reduce((sum, l) => sum + levelStars(progress, l.id), 0);
      head.append(
        span('chapter-index', String(chapter + 1).padStart(2, '0')),
        span('chapter-name', name),
        span('chapter-stars', unlocked ? `${chapterStars}/${levels.length * 3}` : 'Locked')
      );
      const grid = document.createElement('div');
      grid.className = 'level-grid';
      for (const level of levels) {
        const tile = document.createElement('button');
        const open = isUnlocked(progress, level.id);
        const done = progress[level.id] !== undefined;
        tile.className = ['level-tile', done ? 'done' : '', level.id === current ? 'current' : ''].join(' ').trim();
        tile.disabled = !open;
        tile.title = open ? level.title : 'Locked';
        tile.setAttribute('aria-label', `Level ${level.id}: ${level.title}${open ? '' : ' (locked)'}`);
        if (open) {
          const stars = document.createElement('span');
          stars.className = 'mini-stars';
          stars.append(...starIcons(levelStars(progress, level.id)));
          tile.append(span('', String(level.id)), stars);
          tile.addEventListener('click', () => startLevel(level));
        } else {
          tile.append(svgIcon('lock', LOCK_PATHS));
        }
        grid.append(tile);
      }
      section.append(head, grid);
      return section;
    })
  );
}

function renderDaily(): void {
  const { puzzle, par } = generateDailyPuzzle(dailyDate);
  el.dailyTitle.textContent = `#${puzzleNumber(dailyDate)}`;
  el.dailyDate.textContent = formatDate(dailyDate);
  el.dailyStreak.textContent = String(streak.current);
  el.dailyLongest.textContent = String(streak.longest);
  el.dailyToday.textContent = dailyResult
    ? `${dailyResult.moves} moves · ${formatTime(dailyResult.timeMs)}`
    : 'Not played';
  el.dailyPlayLabel.textContent = hasDailyInProgress()
    ? 'Resume today’s puzzle'
    : dailyResult
      ? 'Play again'
      : 'Play today’s puzzle';
  el.dailyMeta.textContent = `Par ${par} · ${puzzle.size.w}×${puzzle.size.d} grid · ${puzzle.size.h} layers`;
  showDailyPreview();
  // The sheet grows once the leaderboard arrives; re-fit the preview then.
  void loadLeaderboard(el.dailyBoard, el.dailyBoardStatus, el.dailyBoardCount).then(applyFraming);
}

function openSheet(eyebrow: string, title: string, stars: number | null, detail: string): void {
  el.completeEyebrow.textContent = eyebrow;
  el.completeTitle.textContent = title;
  el.completeStars.replaceChildren(...(stars === null ? [] : starIcons(stars)));
  el.completeDetail.textContent = detail;
  el.resultStats.hidden = true;
  el.leaderboard.replaceChildren();
  el.completeStatus.textContent = '';
  el.completeRetry.hidden = true;
  el.completeSecondary.hidden = false;
  el.complete.hidden = false;
}

function formatTime(ms: number): string {
  const total = Math.floor(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown error';
}

function showStats(result: PlayerResult): void {
  el.statMoves.textContent = String(result.moves);
  el.statTime.textContent = formatTime(result.timeMs);
  el.statStreak.textContent = String(streak.current);
  el.resultStats.hidden = false;
}

function leaderboardRow(rank: number, name: string, rowMoves: number, timeSec: number, isPlayer: boolean): HTMLLIElement {
  const item = document.createElement('li');
  item.className = isPlayer ? 'row player' : 'row';
  item.append(
    span('rank', String(rank)),
    span('name', `u/${name}`),
    span('moves', `${rowMoves} mv`),
    span('time', formatTime(timeSec * 1000))
  );
  return item;
}

function renderLeaderboard(
  board: LeaderboardResponse,
  list: HTMLOListElement,
  status: HTMLElement,
  count: HTMLElement | null
): void {
  list.replaceChildren(
    ...board.entries.map((e) => leaderboardRow(e.rank, e.username, e.moves, e.timeSec, e.username === username))
  );
  const player = board.player;
  if (player && !board.entries.some((e) => e.username === player.username)) {
    list.append(leaderboardRow(player.rank, player.username, player.moves, player.timeSec, true));
  }
  const players = `${board.total} player${board.total === 1 ? '' : 's'}`;
  if (count) count.textContent = board.total ? players : '';
  status.textContent = board.total ? (count ? '' : players) : 'No solves yet.';
}

async function loadLeaderboard(list: HTMLOListElement, status: HTMLElement, count: HTMLElement | null = null): Promise<void> {
  if (!online) {
    list.replaceChildren();
    status.textContent = 'Offline. Leaderboard unavailable.';
    return;
  }
  status.textContent = 'Loading…';
  try {
    renderLeaderboard(await fetchLeaderboard(dailyDate), list, status, count);
  } catch (error) {
    status.textContent = `Couldn’t load leaderboard: ${errorText(error)}`;
  }
}

async function submitDaily(date: string, finalMoves: number, finalVoxels: Voxel[]): Promise<void> {
  if (!online || !username) {
    el.completeStatus.textContent = online ? 'Log in to save your result.' : 'Offline. Result not saved.';
    return;
  }
  el.completeRetry.hidden = true;
  el.completeStatus.textContent = 'Saving…';
  try {
    const response = await submitResult({ date, moves: finalMoves, voxels: finalVoxels });
    streak = response.streak;
    dailyResult = response.result;
    showStats(response.result);
    if (!response.firstCompletion) {
      el.completeDetail.textContent = response.improved ? 'New best for today.' : 'Your earlier result stands.';
    }
    await loadLeaderboard(el.leaderboard, el.completeStatus);
  } catch (error) {
    el.completeStatus.textContent = `Couldn’t save result: ${errorText(error)}`;
    el.completeRetry.hidden = false;
    el.completeRetry.onclick = () => void submitDaily(date, finalMoves, finalVoxels);
  }
}

function showDailyComplete(): void {
  if (!session?.dailyDate) return;
  const stars = starsFor(moves, session.par);
  if (stars === 3) playSound('threeStars', 250);
  openSheet(
    `Daily challenge · #${puzzleNumber(session.dailyDate)}`,
    stars === 3 ? 'Perfect projection' : 'Shadows matched',
    stars,
    `${moves} move${moves === 1 ? '' : 's'} · par ${session.par}`
  );
  el.completePrimary.textContent = 'Done';
  el.completePrimary.onclick = () => showScreen('daily');
  el.completeSecondary.textContent = 'Replay';
  el.completeSecondary.onclick = () => {
    el.complete.hidden = true;
    reset();
  };
  void submitDaily(session.dailyDate, moves, currentVoxels());
}

function syncCampaign(levelId: number, finalMoves: number, finalVoxels: Voxel[]): void {
  if (!online || !username) return;
  submitCampaign({ levelId, moves: finalMoves, voxels: finalVoxels })
    .then((response) => {
      progress = mergeProgress(progress, sanitize(response.progress));
      saveLocalProgress(progress);
    })
    .catch((error: unknown) => console.error('Campaign sync failed:', error));
}

function showLevelComplete(): void {
  if (!session?.level) return;
  const level = session.level;
  const stars = starsFor(moves, level.par);
  const best = progress[level.id];
  const newBest = best === undefined || moves < best;
  if (newBest) {
    progress = { ...progress, [level.id]: moves };
    saveLocalProgress(progress);
  }
  syncCampaign(level.id, moves, currentVoxels());
  const detail =
    `${moves} move${moves === 1 ? '' : 's'} · par ${level.par}` +
    (best !== undefined ? (newBest ? ' · new best' : ` · best ${best}`) : '') +
    (stars < 3 ? ' · three stars at par' : '');
  openSheet(`Level ${level.id} · ${level.title}`, stars === 3 ? 'Perfect projection' : 'Level complete', stars, detail);
  if (stars === 3) playSound('threeStars', 250);
  // First clear opens the next level.
  if (best === undefined && LEVELS.some((l) => l.id === level.id + 1)) playSound('unlock', stars === 3 ? 1150 : 400);
  const next = LEVELS.find((l) => l.id === level.id + 1);
  el.completePrimary.textContent = next ? 'Next level' : 'All levels';
  el.completePrimary.onclick = () => (next ? startLevel(next) : showScreen('levels'));
  el.completeSecondary.textContent = 'Replay';
  el.completeSecondary.onclick = () => {
    el.complete.hidden = true;
    reset();
  };
}

el.menu.addEventListener('click', () => showScreen(session?.dailyDate ? 'daily' : 'home'));
el.openCampaign.addEventListener('click', () => showScreen('levels'));
el.levelsBack.addEventListener('click', () => showScreen('home'));
el.openDaily.addEventListener('click', () => showScreen('daily'));
el.dailyBack.addEventListener('click', () => showScreen('home'));
el.dailyPlay.addEventListener('click', () => (hasDailyInProgress() ? showScreen('play') : startDaily()));
el.continueButton.addEventListener('click', () => {
  if (hasLevelInProgress()) {
    showScreen('play');
    return;
  }
  if (Object.keys(progress).length >= LEVELS.length) {
    showScreen('levels');
    return;
  }
  const next = LEVELS.find((l) => l.id === nextLevelId(progress)) ?? LEVELS[0];
  if (next) startLevel(next);
});

// ---------------------------------------------------------------------------
// Sound settings
// ---------------------------------------------------------------------------

function renderSoundControls(): void {
  const prefs = getAudioPrefs();
  el.soundEnabled.checked = prefs.enabled;
  el.soundVolume.value = String(Math.round(prefs.volume * 100));
  el.soundVolume.disabled = !prefs.enabled;
  el.musicEnabled.checked = prefs.musicEnabled;
  el.musicVolume.value = String(Math.round(prefs.musicVolume * 100));
  el.musicVolume.disabled = !prefs.musicEnabled;
  const effectsOff = !prefs.enabled || prefs.volume === 0;
  const musicOff = !prefs.musicEnabled || prefs.musicVolume === 0;
  for (const button of [el.soundHome, el.soundGame]) {
    button.classList.toggle('muted', effectsOff && musicOff);
    button.setAttribute('aria-expanded', String(!el.soundPanel.hidden));
  }
}

function closeSoundPanel(): void {
  if (el.soundPanel.hidden) return;
  el.soundPanel.hidden = true;
  renderSoundControls();
}

function toggleSoundPanel(anchor: HTMLElement): void {
  if (!el.soundPanel.hidden) return closeSoundPanel();
  const rect = anchor.getBoundingClientRect();
  el.soundPanel.style.top = `${rect.bottom + 8}px`;
  el.soundPanel.style.right = `${Math.max(8, window.innerWidth - rect.right)}px`;
  el.soundPanel.hidden = false;
  renderSoundControls();
}

el.soundHome.addEventListener('click', () => toggleSoundPanel(el.soundHome));
el.soundGame.addEventListener('click', () => toggleSoundPanel(el.soundGame));
el.soundEnabled.addEventListener('change', () => {
  setSoundEnabled(el.soundEnabled.checked);
  renderSoundControls();
  playSound('select');
});
el.soundVolume.addEventListener('input', () => {
  setVolume(Number(el.soundVolume.value) / 100);
  renderSoundControls();
});
// Preview the new level once the slider is released.
el.soundVolume.addEventListener('change', () => playSound('place'));
el.musicEnabled.addEventListener('change', () => {
  setMusicEnabled(el.musicEnabled.checked);
  renderSoundControls();
});
el.musicVolume.addEventListener('input', () => {
  setMusicVolume(Number(el.musicVolume.value) / 100);
  renderSoundControls();
});
document.addEventListener('pointerdown', (event) => {
  const target = event.target;
  if (el.soundPanel.hidden || !(target instanceof Node)) return;
  if (el.soundPanel.contains(target) || el.soundHome.contains(target) || el.soundGame.contains(target)) return;
  closeSoundPanel();
});
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeSoundPanel();
});

initAudio();
renderSoundControls();

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

async function loadServerState(): Promise<void> {
  try {
    const [puzzle, campaign] = await Promise.all([fetchPuzzle(false), fetchCampaign()]);
    online = true;
    username = puzzle.username;
    dailyDate = puzzle.date;
    dailyResult = puzzle.result;
    streak = puzzle.streak;
    progress = mergeProgress(progress, sanitize(campaign.progress));
    saveLocalProgress(progress);
  } catch (error) {
    console.error('Server unavailable, playing offline:', error);
    showToast('Offline. Progress saves to this device.');
  }
  const screen = document.body.dataset.screen;
  if (screen === 'home') renderHome();
  if (screen === 'levels') renderLevels();
  if (screen === 'daily') renderDaily();
}

/** Menu backdrop: a finished structure, slowly turning. */
function showShowcase(): void {
  if (backdrop === 'showcase') return;
  const level = LEVELS.find((l) => l.title === 'Penrose Steps') ?? LEVELS[0];
  if (!level) return;
  let blocks = level.puzzle.start.map((b) => ({ ...b }));
  for (const move of planMoves(level.puzzle, blocks)) {
    blocks = move.type === 'add' ? [...blocks, move.voxel] : blocks.filter((b) => voxelKey(b) !== voxelKey(move.voxel));
  }
  startSession({ puzzle: { ...level.puzzle, start: blocks }, par: level.par, level: null, dailyDate: null }, false);
  backdrop = 'showcase';
}

showScreen('home');
void loadServerState();

new ResizeObserver(() => {
  view.resize();
  applyFraming();
}).observe(el.canvas);
window.addEventListener('resize', () => requestAnimationFrame(applyFraming));
view.renderer.setAnimationLoop((time: number) => view.render(time));
