import { createShadowScene } from './scene';
import { CHAPTERS, LEVELS, type Level } from '../shared/levels';
import {
  evaluate,
  inBounds,
  nextHint,
  starsFor,
  voxelKey,
  type Hint,
  type Puzzle,
  type Voxel,
} from '../shared/voxel';
import {
  isUnlocked,
  levelStars,
  loadLocalProgress,
  nextLevelId,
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
  moves: requireElement('moves', HTMLSpanElement),
  par: requireElement('par', HTMLSpanElement),
  matchValue: requireElement('match-value', HTMLSpanElement),
  matchBar: requireElement('match-bar', HTMLElement),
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
  campaignSub: requireElement('campaign-sub', HTMLSpanElement),
  dailySub: requireElement('daily-sub', HTMLSpanElement),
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
};

const view = createShadowScene(el.canvas);

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

type Session = {
  puzzle: Puzzle;
  par: number;
  level: Level | null;
};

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

function startSession(next: Session): void {
  session = next;
  view.setGrid(next.puzzle.size);
  view.clearBlocks();
  voxels = new Map(next.puzzle.start.map((v) => [voxelKey(v), { ...v }]));
  next.puzzle.start.forEach((v) => view.addBlock(v, { fixed: true }));
  history = [];
  moves = 0;
  solved = false;
  setLayer(0);
  setTool('build');
  el.par.textContent = String(next.par);
  refresh();
}

function startLevel(level: Level): void {
  el.eyebrow.textContent = `Chapter ${level.chapter + 1} · ${CHAPTERS[level.chapter] ?? ''}`;
  el.title.textContent = `${level.id}. ${level.title}`;
  el.tip.textContent = level.tip;
  startSession({ puzzle: level.puzzle, par: level.par, level });
  showScreen('play');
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

function perform(action: Hint): void {
  if (!session || solved) return;
  apply(action, true);
  refresh();
  checkSolved();
}

function undo(): void {
  const last = history.pop();
  if (!last || solved) return;
  apply({ type: last.type === 'add' ? 'remove' : 'add', voxel: last.voxel }, false);
  moves = Math.max(0, moves - 1);
  refresh();
}

function reset(): void {
  if (session) startSession(session);
}

function hint(): void {
  if (!session || solved) return;
  const next = nextHint(session.puzzle, currentVoxels());
  if (!next) return;
  if (next.type === 'add' && next.voxel.y !== layer) setLayer(next.voxel.y);
  setTool(next.type === 'add' ? 'build' : 'erase');
  view.showHint(next.voxel, next.type === 'remove');
}

function refresh(): void {
  if (!session) return;
  const evaluation = evaluate(session.puzzle, currentVoxels());
  view.showEvaluation(evaluation);
  const percent = Math.round(evaluation.score * 100);
  el.matchValue.textContent = `${percent}%`;
  el.matchBar.style.width = `${percent}%`;
  el.moves.textContent = String(moves);
  el.undo.disabled = history.length === 0;
}

function checkSolved(): void {
  if (!session || solved) return;
  if (!evaluate(session.puzzle, currentVoxels()).solved) return;
  solved = true;
  view.showGhost(null, false);
  window.setTimeout(() => showLevelComplete(), 450);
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
function actionAt(clientX: number, clientY: number): Hint | null {
  if (!session) return null;
  const picked = view.pick(clientX, clientY, layer);
  if (!picked) return null;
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

el.build.addEventListener('click', () => setTool('build'));
el.erase.addEventListener('click', () => setTool('erase'));
el.layerDown.addEventListener('click', () => setLayer(layer - 1));
el.layerUp.addEventListener('click', () => setLayer(layer + 1));
el.undo.addEventListener('click', undo);
el.hint.addEventListener('click', hint);
el.reset.addEventListener('click', reset);

window.addEventListener('keydown', (event) => {
  if (document.body.dataset.screen !== 'play') return;
  if (event.key === 'b' || event.key === 'B') setTool('build');
  else if (event.key === 'e' || event.key === 'E') setTool('erase');
  else if (event.key === 'ArrowUp') setLayer(layer + 1);
  else if (event.key === 'ArrowDown') setLayer(layer - 1);
  else if ((event.key === 'z' || event.key === 'Z') && (event.ctrlKey || event.metaKey)) undo();
});

// ---------------------------------------------------------------------------
// Pointer input: tap to act, hover to preview
// ---------------------------------------------------------------------------

const TAP_TOLERANCE_PX = 10;
let pointerStart: { id: number; x: number; y: number } | null = null;

el.canvas.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary) return;
  pointerStart = { id: event.pointerId, x: event.clientX, y: event.clientY };
});

el.canvas.addEventListener('pointerup', (event) => {
  if (!pointerStart || event.pointerId !== pointerStart.id) return;
  const moved = Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y);
  pointerStart = null;
  if (moved > TAP_TOLERANCE_PX || document.body.dataset.screen !== 'play') return;
  const action = actionAt(event.clientX, event.clientY);
  if (action) perform(action);
  if (event.pointerType === 'mouse') preview(event.clientX, event.clientY);
});

el.canvas.addEventListener('pointercancel', () => {
  pointerStart = null;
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

el.canvas.addEventListener('pointermove', (event) => {
  if (event.pointerType === 'mouse') preview(event.clientX, event.clientY);
});
el.canvas.addEventListener('pointerleave', () => view.showGhost(null, false));

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------

type ScreenName = 'home' | 'levels' | 'play';

function showScreen(name: ScreenName): void {
  document.body.dataset.screen = name;
  el.home.hidden = name !== 'home';
  el.levels.hidden = name !== 'levels';
  el.complete.hidden = true;
  if (name !== 'play') view.showGhost(null, false);
  if (name === 'home') renderHome();
  if (name === 'levels') renderLevels();
}

const STAR_PATH = 'M12 2l2.9 6.6 7.1.6-5.4 4.7 1.6 7L12 17.3 5.8 20.9l1.6-7L2 9.2l7.1-.6z';

function starIcons(count: number, total = 3): SVGSVGElement[] {
  return Array.from({ length: total }, (_, i) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', i < count ? 'star on' : 'star');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', STAR_PATH);
    svg.append(path);
    return svg;
  });
}

function renderHome(): void {
  const stars = totalStars(progress);
  const done = Object.keys(progress).length;
  el.campaignSub.textContent = done ? `${done}/${LEVELS.length} levels · ${stars}/${LEVELS.length * 3} stars` : '15 levels · 3 chapters';
}

function renderLevels(): void {
  el.totalStars.textContent = `★ ${totalStars(progress)}/${LEVELS.length * 3}`;
  const current = nextLevelId(progress);
  el.chapters.replaceChildren(
    ...CHAPTERS.map((name, chapter) => {
      const section = document.createElement('section');
      section.className = 'chapter';
      const head = document.createElement('div');
      head.className = 'chapter-head';
      const title = document.createElement('span');
      title.className = 'chapter-name';
      title.textContent = name;
      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = `Chapter ${chapter + 1}`;
      head.append(title, label);
      const grid = document.createElement('div');
      grid.className = 'level-grid';
      for (const level of LEVELS.filter((l) => l.chapter === chapter)) {
        const tile = document.createElement('button');
        tile.className = level.id === current ? 'level-tile current' : 'level-tile';
        tile.disabled = !isUnlocked(progress, level.id);
        tile.title = level.title;
        tile.setAttribute('aria-label', `Level ${level.id}: ${level.title}`);
        const number = document.createElement('span');
        number.textContent = String(level.id);
        const stars = document.createElement('span');
        stars.className = 'mini-stars';
        stars.append(...starIcons(levelStars(progress, level.id)));
        tile.append(number, stars);
        tile.addEventListener('click', () => startLevel(level));
        grid.append(tile);
      }
      section.append(head, grid);
      return section;
    })
  );
}

function showLevelComplete(): void {
  if (!session?.level) return;
  const level = session.level;
  const stars = starsFor(moves, level.par);
  const best = progress[level.id];
  if (best === undefined || moves < best) {
    progress = { ...progress, [level.id]: moves };
    saveLocalProgress(progress);
  }
  el.completeEyebrow.textContent = `Level ${level.id} · ${level.title}`;
  el.completeTitle.textContent = stars === 3 ? 'Perfect projection' : 'Level complete';
  el.completeStars.replaceChildren(...starIcons(stars));
  el.completeDetail.textContent =
    `${moves} move${moves === 1 ? '' : 's'} · par ${level.par}` +
    (stars < 3 ? ` · reach par for three stars` : '');
  const next = LEVELS.find((l) => l.id === level.id + 1);
  el.completePrimary.textContent = next ? 'Next level' : 'All levels';
  el.completePrimary.onclick = () => (next ? startLevel(next) : showScreen('levels'));
  el.completeSecondary.textContent = 'Replay';
  el.completeSecondary.onclick = () => {
    el.complete.hidden = true;
    reset();
  };
  el.complete.hidden = false;
}

el.menu.addEventListener('click', () => showScreen('home'));
el.openCampaign.addEventListener('click', () => showScreen('levels'));
el.levelsBack.addEventListener('click', () => showScreen('home'));
el.openDaily.disabled = true;
el.dailySub.textContent = 'Coming soon';

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

const firstLevel = LEVELS.find((l) => l.id === nextLevelId(progress)) ?? LEVELS[0];
if (firstLevel) {
  startSession({ puzzle: firstLevel.puzzle, par: firstLevel.par, level: firstLevel });
}
showScreen('home');

new ResizeObserver(() => view.resize()).observe(el.canvas);
view.renderer.setAnimationLoop((time: number) => view.render(time));
