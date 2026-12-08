import { Hono } from 'hono';
import { context, reddit } from '@devvit/web/server';
import type {
  CampaignResponse,
  ErrorResponse,
  LeaderboardResponse,
  PuzzleResponse,
  SubmitResponse,
} from '../../shared/api';
import { isDateKey, previousDateKey, puzzleNumber, utcDateKey } from '../../shared/daily';
import {
  getCampaign,
  getLeaderboard,
  getResult,
  getStreak,
  markStarted,
  submitCampaign,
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
    // The timer starts when the player opens the daily challenge (`?start=1`).
    if (c.req.query('start') === '1') await markStarted(date, username);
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
    const voxels = 'voxels' in body ? body.voxels : null;
    // Allow yesterday's puzzle so a game started just before midnight UTC still counts.
    const today = utcDateKey();
    if (!isDateKey(date) || (date !== today && date !== previousDateKey(today))) {
      return c.json<ErrorResponse>({ status: 'error', message: 'This puzzle has closed.' }, 400);
    }
    if (typeof moves !== 'number' || voxels === null) {
      return c.json<ErrorResponse>({ status: 'error', message: 'Malformed submission' }, 400);
    }

    const outcome = await submitResult(username, date, moves, voxels);
    if (!outcome.ok) {
      console.warn(`daily submit rejected ${JSON.stringify({ user: username, date, moves, reason: outcome.message })}`);
      return c.json<ErrorResponse>({ status: 'error', message: outcome.message }, outcome.status);
    }
    console.log(
      `daily submit ${JSON.stringify({ user: username, date, moves, timeMs: outcome.result.timeMs, stored: outcome.result.moves, improved: outcome.improved, firstCompletion: outcome.firstCompletion, streak: outcome.streak, rank: outcome.rank })}`
    );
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

api.get('/campaign', async (c) => {
  try {
    const username = await reddit.getCurrentUsername();
    const progress = username ? await getCampaign(username) : {};
    return c.json<CampaignResponse>({ type: 'campaign', progress });
  } catch (error) {
    console.error('GET /api/campaign failed:', error);
    return c.json<ErrorResponse>({ status: 'error', message: errorMessage(error) }, 500);
  }
});

api.post('/campaign', async (c) => {
  try {
    const username = await reddit.getCurrentUsername();
    if (!username) {
      return c.json<ErrorResponse>({ status: 'error', message: 'Log in to save progress' }, 401);
    }
    const body: unknown = await c.req.json().catch(() => null);
    if (typeof body !== 'object' || body === null) {
      return c.json<ErrorResponse>({ status: 'error', message: 'Malformed submission' }, 400);
    }
    const outcome = await submitCampaign(
      username,
      'levelId' in body ? body.levelId : null,
      'moves' in body ? body.moves : null,
      'voxels' in body ? body.voxels : null
    );
    if (!outcome.ok) {
      return c.json<ErrorResponse>({ status: 'error', message: outcome.message }, 400);
    }
    return c.json<CampaignResponse>({ type: 'campaign', progress: outcome.progress });
  } catch (error) {
    console.error('POST /api/campaign failed:', error);
    return c.json<ErrorResponse>({ status: 'error', message: errorMessage(error) }, 500);
  }
});
