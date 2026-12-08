import { showToast } from '@devvit/web/client';
import { createShadowScene } from './scene';
import { fetchCampaign, fetchLeaderboard, fetchPuzzle, submitCampaign, submitResult } from './api';
import { generateDailyPuzzle, puzzleNumber, utcDateKey } from '../shared/daily';
import type { LeaderboardResponse, PlayerResult, StreakInfo } from '../shared/api';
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
  completeRetry: requireElement('complete-retry', HTMLButtonElement),
  completeStatus: requireElement('complete-status', HTMLParagraphElement),
  resultStats: requireElement('result-stats', HTMLDivElement),
  statMoves: requireElement('stat-moves', HTMLSpanElement),
  statTime: requireElement('stat-time', HTMLSpanElement),
  statStreak: requireElement('stat-streak', HTMLSpanElement),
  leaderboard: requireElement('leaderboard', HTMLOListElement),
  openLeaderboard: requireElement('open-leaderboard', HTMLButtonElement),
  blocksMetric: requireElement('blocks-metric', HTMLDivElement),
  blocks: requireElement('blocks', HTMLSpanElement),
  rotateLeft: requireElement('rotate-left', HTMLButtonElement),
  rotateRight: requireElement('rotate-right', HTMLButtonElement),
  resetView: requireElement('reset-view', HTMLButtonElement),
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

function startSession(next: Session): void {
  // Soft fade between puzzles.
  el.canvas.classList.remove('enter');
  void el.canvas.offsetWidth;
  el.canvas.classList.add('enter');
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
  view.resetView();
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
  el.tip.textContent = 'One structure, two shadows. Match both walls in as few moves as you can.';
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
    return;
  }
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
  const limit = session.puzzle.maxBlocks;
  el.blocksMetric.hidden = limit === null;
  el.blocks.textContent = limit === null ? '' : `${voxels.size}/${limit}`;
  el.blocksMetric.classList.toggle('full', limit !== null && voxels.size >= limit);
}

function checkSolved(): void {
  if (!session || solved) return;
  if (!evaluate(session.puzzle, currentVoxels()).solved) return;
  solved = true;
  view.showGhost(null, false);
  view.celebrate();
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
function actionAt(clientX: number, clientY: number): Hint | null {
  if (!session) return null;
  const picked = view.pick(clientX, clientY, layer, tool === 'build');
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
  else if (event.key === 'ArrowLeft') el.rotateLeft.click();
  else if (event.key === 'ArrowRight') el.rotateRight.click();
  else if (event.key === 'v' || event.key === 'V') el.resetView.click();
  else if (event.key === 'ArrowUp') setLayer(layer + 1);
  else if (event.key === 'ArrowDown') setLayer(layer - 1);
  else if ((event.key === 'z' || event.key === 'Z') && (event.ctrlKey || event.metaKey)) undo();
});

// ---------------------------------------------------------------------------
// Pointer input: tap to act, hover to preview
// ---------------------------------------------------------------------------

// A press is either a tap (place/erase) or a drag (orbit the camera), never
// both: once the pointer travels past the tolerance it can no longer act.
const TAP_TOLERANCE_PX = 8;
const ORBIT_SPEED = 0.009;
type Press = { id: number; startX: number; startY: number; lastX: number; lastY: number; dragging: boolean };
let press: Press | null = null;
let extraPointers = 0;

el.canvas.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary) {
    // Second finger: treat as a gesture, never a tap.
    extraPointers++;
    if (press) press.dragging = true;
    return;
  }
  press = { id: event.pointerId, startX: event.clientX, startY: event.clientY, lastX: event.clientX, lastY: event.clientY, dragging: false };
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
      view.orbitBy(-(event.clientX - press.lastX) * ORBIT_SPEED, (event.clientY - press.lastY) * ORBIT_SPEED * 0.7);
      updateViewButton();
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
  if (event.pointerType === 'mouse') preview(event.clientX, event.clientY);
}

el.canvas.addEventListener('pointerup', endPress);
el.canvas.addEventListener('pointercancel', endPress);

function updateViewButton(): void {
  el.resetView.disabled = view.isDefaultView();
}

el.rotateLeft.addEventListener('click', () => {
  view.rotateStep(-1);
  updateViewButton();
});
el.rotateRight.addEventListener('click', () => {
  view.rotateStep(1);
  updateViewButton();
});
el.resetView.addEventListener('click', () => {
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
  const cells: [string, string][] = [
    ['rank', `#${rank}`],
    ['name', `u/${name}`],
    ['moves', `${rowMoves} mv`],
    ['time', formatTime(timeSec * 1000)],
  ];
  for (const [className, text] of cells) {
    const span = document.createElement('span');
    span.className = className;
    span.textContent = text;
    item.append(span);
  }
  return item;
}

function renderLeaderboard(board: LeaderboardResponse): void {
  el.leaderboard.replaceChildren(
    ...board.entries.map((e) => leaderboardRow(e.rank, e.username, e.moves, e.timeSec, e.username === username))
  );
  const player = board.player;
  if (player && !board.entries.some((e) => e.username === player.username)) {
    el.leaderboard.append(leaderboardRow(player.rank, player.username, player.moves, player.timeSec, true));
  }
  el.completeStatus.textContent = board.total
    ? `${board.total} solver${board.total === 1 ? '' : 's'} today`
    : 'No solves yet today. Be the first.';
}

async function loadLeaderboard(): Promise<void> {
  if (!online) {
    el.completeStatus.textContent = 'Leaderboard unavailable offline.';
    return;
  }
  el.completeStatus.textContent = 'Loading leaderboard…';
  try {
    renderLeaderboard(await fetchLeaderboard(dailyDate));
  } catch (error) {
    el.completeStatus.textContent = `Couldn’t load leaderboard: ${errorText(error)}`;
  }
}

async function submitDaily(date: string, finalMoves: number, finalVoxels: Voxel[]): Promise<void> {
  if (!online || !username) {
    el.completeStatus.textContent = online ? 'Log in to Reddit to save your result.' : 'Offline: result not saved.';
    return;
  }
  el.completeRetry.hidden = true;
  el.completeStatus.textContent = 'Saving result…';
  try {
    const response = await submitResult({ date, moves: finalMoves, voxels: finalVoxels });
    streak = response.streak;
    dailyResult = response.result;
    showStats(response.result);
    if (!response.firstCompletion) {
      el.completeDetail.textContent = response.improved ? 'New personal best for today.' : 'Your best result today is kept.';
    }
    await loadLeaderboard();
  } catch (error) {
    el.completeStatus.textContent = `Couldn’t save result: ${errorText(error)}`;
    el.completeRetry.hidden = false;
    el.completeRetry.onclick = () => void submitDaily(date, finalMoves, finalVoxels);
  }
}

function showDailyComplete(): void {
  if (!session?.dailyDate) return;
  const stars = starsFor(moves, session.par);
  openSheet(
    `Daily challenge · #${puzzleNumber(session.dailyDate)}`,
    'Shadows matched',
    stars,
    `${moves} move${moves === 1 ? '' : 's'} · par ${session.par}`
  );
  el.completePrimary.textContent = 'Done';
  el.completePrimary.onclick = () => showScreen('home');
  el.completeSecondary.textContent = 'Replay';
  el.completeSecondary.onclick = () => {
    el.complete.hidden = true;
    reset();
  };
  void submitDaily(session.dailyDate, moves, currentVoxels());
}

function showLeaderboardSheet(): void {
  openSheet(`Daily challenge · #${puzzleNumber(dailyDate)}`, 'Today’s leaderboard', null, '');
  if (dailyResult) showStats(dailyResult);
  el.completeSecondary.hidden = true;
  el.completePrimary.textContent = 'Close';
  el.completePrimary.onclick = () => (el.complete.hidden = true);
  void loadLeaderboard();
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
  if (best === undefined || moves < best) {
    progress = { ...progress, [level.id]: moves };
    saveLocalProgress(progress);
  }
  syncCampaign(level.id, moves, currentVoxels());
  openSheet(`Level ${level.id} · ${level.title}`, '', stars, '');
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
el.openDaily.addEventListener('click', startDaily);
el.openLeaderboard.addEventListener('click', showLeaderboardSheet);

function renderDailyCard(): void {
  const number = `#${puzzleNumber(dailyDate)}`;
  const streakText = streak.current ? ` · ${streak.current}-day streak` : '';
  el.dailySub.textContent = dailyResult
    ? `${number} · solved in ${dailyResult.moves} moves${streakText}`
    : `${number} · a new structure every day${streakText}`;
  el.openLeaderboard.hidden = !online;
}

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
    showToast('Offline mode: progress is saved on this device only');
  }
  renderDailyCard();
  if (document.body.dataset.screen === 'home') renderHome();
  if (document.body.dataset.screen === 'levels') renderLevels();
}

const firstLevel = LEVELS.find((l) => l.id === nextLevelId(progress)) ?? LEVELS[0];
if (firstLevel) {
  startSession({ puzzle: firstLevel.puzzle, par: firstLevel.par, level: firstLevel, dailyDate: null });
}
showScreen('home');
renderDailyCard();
void loadServerState();

new ResizeObserver(() => view.resize()).observe(el.canvas);
view.renderer.setAnimationLoop((time: number) => view.render(time));
