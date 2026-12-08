import { Hono } from 'hono';
import { context, reddit } from '@devvit/web/server';
import type {
  ErrorResponse,
  LeaderboardResponse,
  PuzzleResponse,
  SubmitResponse,
} from '../../shared/api';
import {
  isDateKey,
  parseArrangement,
  previousDateKey,
  puzzleNumber,
  utcDateKey,
} from '../../shared/puzzle';
import {
  getLeaderboard,
  getResult,
  getStreak,
  markStarted,
  submitResult,
} from '../core/daily';

export const api = new Hono();

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error';
}

/**
 * The puzzle a post shows: the date stored in its postData while that puzzle
 * is still submittable (today or yesterday), otherwise today's puzzle.
 */
function activePuzzleDate(): string {
  const today = utcDateKey();
  const postDate = context.postData?.puzzleDate;
  if (isDateKey(postDate) && (postDate === today || postDate === previousDateKey(today))) {
    return postDate;
  }
  return today;
}

api.get('/puzzle', async (c) => {
  const date = activePuzzleDate();
  try {
    const username = (await reddit.getCurrentUsername()) ?? null;
    if (!username) {
      return c.json<PuzzleResponse>({
        type: 'puzzle',
        date,
        number: puzzleNumber(date),
        username: null,
        result: null,
        streak: { current: 0, longest: 0 },
      });
    }
    await markStarted(date, username);
    const [result, streak] = await Promise.all([
      getResult(date, username),
      getStreak(username, date),
    ]);
    return c.json<PuzzleResponse>({
      type: 'puzzle',
      date,
      number: puzzleNumber(date),
      username,
      result,
      streak,
    });
  } catch (error) {
    console.error('GET /api/puzzle failed:', error);
    return c.json<ErrorResponse>({ status: 'error', message: errorMessage(error) }, 500);
  }
});

api.post('/submit', async (c) => {
  try {
    const username = await reddit.getCurrentUsername();
    if (!username) {
      return c.json<ErrorResponse>({ status: 'error', message: 'Log in to save results' }, 401);
    }

    const body: unknown = await c.req.json().catch(() => null);
    if (typeof body !== 'object' || body === null || !('date' in body) || !('moves' in body)) {
      return c.json<ErrorResponse>({ status: 'error', message: 'Malformed submission' }, 400);
    }
    const { date, moves } = body;
    const arrangement = parseArrangement('arrangement' in body ? body.arrangement : null);
    // Allow yesterday's puzzle so a game started just before midnight UTC still counts.
    const today = utcDateKey();
    if (!isDateKey(date) || (date !== today && date !== previousDateKey(today))) {
      return c.json<ErrorResponse>({ status: 'error', message: 'Puzzle date is not active' }, 400);
    }
    if (typeof moves !== 'number' || !arrangement) {
      return c.json<ErrorResponse>({ status: 'error', message: 'Malformed submission' }, 400);
    }

    const outcome = await submitResult(username, date, moves, arrangement);
    if (!outcome.ok) {
      return c.json<ErrorResponse>({ status: 'error', message: outcome.message }, outcome.status);
    }
    return c.json<SubmitResponse>({
      type: 'submit',
      result: outcome.result,
      improved: outcome.improved,
      firstCompletion: outcome.firstCompletion,
      streak: outcome.streak,
      rank: outcome.rank,
    });
  } catch (error) {
    console.error('POST /api/submit failed:', error);
    return c.json<ErrorResponse>({ status: 'error', message: errorMessage(error) }, 500);
  }
});

api.get('/leaderboard', async (c) => {
  const requested = c.req.query('date');
  const date = isDateKey(requested) ? requested : utcDateKey();
  try {
    const username = (await reddit.getCurrentUsername()) ?? null;
    return c.json<LeaderboardResponse>(await getLeaderboard(date, username));
  } catch (error) {
    console.error('GET /api/leaderboard failed:', error);
    return c.json<ErrorResponse>({ status: 'error', message: errorMessage(error) }, 500);
  }
});
