import { redis } from '@devvit/web/server';
import type {
  LeaderboardEntry,
  LeaderboardResponse,
  PlayerResult,
  StreakInfo,
} from '../../shared/api';
import {
  START,
  generatePuzzle,
  isValidArrangement,
  matchesSolution,
  minMoves,
  previousDateKey,
  type Arrangement,
} from '../../shared/puzzle';

const DAY_SECONDS = 86_400;
const DAILY_TTL_SECONDS = 45 * DAY_SECONDS;
const MAX_MOVES = 10_000;
/** Composite leaderboard score: fewer moves first, then faster time. */
const TIME_FACTOR = 1_000_000;

const keys = {
  /** Server timestamp of the player's first fetch of a day's puzzle. */
  start: (date: string, user: string) => `sc:start:${date}:${user}`,
  /** Hash with the player's best result for a day. */
  result: (date: string, user: string) => `sc:result:${date}:${user}`,
  /** Sorted set of usernames by composite score (lower is better). */
  leaderboard: (date: string) => `sc:lb:${date}`,
  /** Hash: current, longest, lastDate. */
  streak: (user: string) => `sc:streak:${user}`,
};

function toInt(value: string | undefined): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function composite(moves: number, timeMs: number): number {
  return moves * TIME_FACTOR + Math.min(Math.floor(timeMs / 1000), TIME_FACTOR - 1);
}

function toEntry(rank: number, username: string, score: number): LeaderboardEntry {
  return {
    rank,
    username,
    moves: Math.floor(score / TIME_FACTOR),
    timeSec: score % TIME_FACTOR,
  };
}

/** Records the first time the player opened the day's puzzle (idempotent). */
export async function markStarted(date: string, user: string): Promise<void> {
  await redis.set(keys.start(date, user), String(Date.now()), {
    nx: true,
    expiration: new Date(Date.now() + 3 * DAY_SECONDS * 1000),
  });
}

export async function getResult(date: string, user: string): Promise<PlayerResult | null> {
  const hash = await redis.hGetAll(keys.result(date, user));
  if (!hash.moves) return null;
  return {
    moves: toInt(hash.moves),
    timeMs: toInt(hash.timeMs),
    score: toInt(hash.score),
    completedAt: toInt(hash.completedAt),
  };
}

/** Streak as displayed today: broken streaks read as 0. */
export async function getStreak(user: string, today: string): Promise<StreakInfo> {
  const hash = await redis.hGetAll(keys.streak(user));
  const current = toInt(hash.current);
  const alive = hash.lastDate === today || hash.lastDate === previousDateKey(today);
  return { current: alive ? current : 0, longest: toInt(hash.longest) };
}

async function advanceStreak(user: string, date: string): Promise<StreakInfo> {
  const key = keys.streak(user);
  const hash = await redis.hGetAll(key);
  if (hash.lastDate === date) {
    return { current: toInt(hash.current), longest: toInt(hash.longest) };
  }
  const current = hash.lastDate === previousDateKey(date) ? toInt(hash.current) + 1 : 1;
  const longest = Math.max(current, toInt(hash.longest));
  await redis.hSet(key, {
    current: String(current),
    longest: String(longest),
    lastDate: date,
  });
  return { current, longest };
}

export type SubmitOutcome =
  | { ok: false; status: 400 | 409; message: string }
  | {
      ok: true;
      result: PlayerResult;
      improved: boolean;
      firstCompletion: boolean;
      streak: StreakInfo;
      rank: number | null;
    };

/**
 * Validates a submission against the day's generated solution and records it.
 * The client's score is never trusted: the server checks the final arrangement
 * itself, derives the time from its own start timestamp and only keeps the
 * player's best result, so repeated submissions cannot add leaderboard entries.
 */
export async function submitResult(
  user: string,
  date: string,
  moves: number,
  arrangement: Arrangement
): Promise<SubmitOutcome> {
  const solution = generatePuzzle(date);
  if (!isValidArrangement(arrangement) || !matchesSolution(arrangement, solution)) {
    return { ok: false, status: 400, message: 'Submission does not match the target shadow' };
  }
  if (!Number.isInteger(moves) || moves < minMoves(START, solution) || moves > MAX_MOVES) {
    return { ok: false, status: 400, message: 'Invalid move count' };
  }

  const started = toInt((await redis.get(keys.start(date, user))) ?? undefined);
  if (!started) {
    return { ok: false, status: 409, message: 'Puzzle session not found; reload the puzzle' };
  }
  const now = Date.now();
  const timeMs = Math.max(0, now - started);
  const resultKey = keys.result(date, user);
  const lbKey = keys.leaderboard(date);

  // Atomic claim of the first completion so concurrent duplicates cannot
  // advance the streak twice.
  const firstCompletion = (await redis.hSetNX(resultKey, 'completedAt', String(now))) === 1;
  const previous = firstCompletion ? null : await getResult(date, user);
  const improved =
    previous === null ||
    composite(moves, timeMs) < composite(previous.moves, previous.timeMs);

  if (improved) {
    await redis.hSet(resultKey, {
      moves: String(moves),
      timeMs: String(timeMs),
      score: '100',
      completedAt: String(now),
    });
    await redis.zAdd(lbKey, { member: user, score: composite(moves, timeMs) });
    await Promise.all([
      redis.expire(resultKey, DAILY_TTL_SECONDS),
      redis.expire(lbKey, DAILY_TTL_SECONDS),
    ]);
  }

  const [result, streak, rank] = await Promise.all([
    getResult(date, user),
    firstCompletion ? advanceStreak(user, date) : getStreak(user, date),
    redis.zRank(lbKey, user),
  ]);
  if (!result) {
    return { ok: false, status: 409, message: 'Result could not be saved' };
  }
  return {
    ok: true,
    result,
    improved,
    firstCompletion,
    streak,
    rank: rank === undefined ? null : rank + 1,
  };
}

export async function getLeaderboard(
  date: string,
  user: string | null,
  limit = 10
): Promise<LeaderboardResponse> {
  const lbKey = keys.leaderboard(date);
  const [top, total, playerRank, playerScore] = await Promise.all([
    redis.zRange(lbKey, 0, limit - 1, { by: 'rank' }),
    redis.zCard(lbKey),
    user ? redis.zRank(lbKey, user) : Promise.resolve(undefined),
    user ? redis.zScore(lbKey, user) : Promise.resolve(undefined),
  ]);
  return {
    type: 'leaderboard',
    date,
    total,
    entries: top.map((item, index) => toEntry(index + 1, item.member, item.score)),
    player:
      user && playerRank !== undefined && playerScore !== undefined
        ? toEntry(playerRank + 1, user, playerScore)
        : null,
  };
}
