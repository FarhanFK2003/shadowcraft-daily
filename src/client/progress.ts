import { LEVELS } from '../shared/levels';
import { starsFor } from '../shared/voxel';

/** Best move count per completed level id. */
export type CampaignProgress = Record<number, number>;

const STORAGE_KEY = 'shadowcraft:campaign:v1';

export function loadLocalProgress(): CampaignProgress {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return sanitize(parsed);
  } catch {
    return {};
  }
}

export function saveLocalProgress(progress: CampaignProgress): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Storage can be unavailable inside the Reddit iframe; progress stays in memory.
  }
}

export function sanitize(value: unknown): CampaignProgress {
  const progress: CampaignProgress = {};
  if (typeof value !== 'object' || value === null) return progress;
  for (const level of LEVELS) {
    const moves: unknown = Reflect.get(value, String(level.id));
    if (typeof moves === 'number' && Number.isInteger(moves) && moves > 0) progress[level.id] = moves;
  }
  return progress;
}

/** Keeps the better (lower) of two move counts per level. */
export function mergeProgress(a: CampaignProgress, b: CampaignProgress): CampaignProgress {
  const merged: CampaignProgress = { ...a };
  for (const level of LEVELS) {
    const mb = b[level.id];
    const ma = merged[level.id];
    if (mb !== undefined && (ma === undefined || mb < ma)) merged[level.id] = mb;
  }
  return merged;
}

export function levelStars(progress: CampaignProgress, levelId: number): number {
  const level = LEVELS.find((l) => l.id === levelId);
  const moves = progress[levelId];
  return level && moves !== undefined ? starsFor(moves, level.par) : 0;
}

export function isUnlocked(progress: CampaignProgress, levelId: number): boolean {
  return levelId === 1 || progress[levelId - 1] !== undefined;
}

export function totalStars(progress: CampaignProgress): number {
  return LEVELS.reduce((sum, level) => sum + levelStars(progress, level.id), 0);
}

/** First unlocked level that is not yet completed (or the last level). */
export function nextLevelId(progress: CampaignProgress): number {
  return LEVELS.find((l) => progress[l.id] === undefined)?.id ?? LEVELS.length;
}
