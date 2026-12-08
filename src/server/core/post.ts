import { reddit, redis } from '@devvit/web/server';
import { puzzleNumber, utcDateKey } from '../../shared/puzzle';

const LOCK_TIMEOUT_MS = 10 * 60 * 1000;
const RECORD_TTL_SECONDS = 7 * 86_400;

/** Hash per UTC date: `postId` once a post exists, `lockedAt` while one is being created. */
const dailyPostKey = (date: string) => `sc:daily-post:${date}`;

/** Creates a ShadowCraft post bound to the given day's puzzle. */
export const createPost = async (date: string = utcDateKey()) => {
  return await reddit.submitCustomPost({
    title: `ShadowCraft #${puzzleNumber(date)}`,
    postData: { puzzleDate: date },
  });
};

/** Records a post as the day's post unless one is already recorded. */
export async function recordDailyPost(date: string, postId: string): Promise<void> {
  const key = dailyPostKey(date);
  await redis.hSetNX(key, 'postId', postId);
  await redis.expire(key, RECORD_TTL_SECONDS);
}

export type DailyPostOutcome = {
  date: string;
  status: 'created' | 'exists' | 'in-progress';
  postId: string | null;
};

/**
 * Idempotently creates the day's post. Safe under scheduler retries and
 * concurrent runs: an atomic `hSetNX` lock admits one creator, the post id is
 * recorded only after a successful submit, and failures release the lock so a
 * retry can try again. A lock left by a crashed run expires after 10 minutes.
 */
export async function ensureDailyPost(date: string = utcDateKey()): Promise<DailyPostOutcome> {
  const key = dailyPostKey(date);
  const record = await redis.hGetAll(key);
  if (record.postId) return { date, status: 'exists', postId: record.postId };

  const lockedAt = Number.parseInt(record.lockedAt ?? '', 10);
  if (Number.isFinite(lockedAt)) {
    if (Date.now() - lockedAt < LOCK_TIMEOUT_MS) {
      return { date, status: 'in-progress', postId: null };
    }
    await redis.hDel(key, ['lockedAt']); // stale lock from a crashed run
  }

  const acquired = (await redis.hSetNX(key, 'lockedAt', String(Date.now()))) === 1;
  if (!acquired) return { date, status: 'in-progress', postId: null };

  try {
    const post = await createPost(date);
    await redis.hSet(key, { postId: post.id });
    await redis.expire(key, RECORD_TTL_SECONDS);
    return { date, status: 'created', postId: post.id };
  } catch (error) {
    await redis.hDel(key, ['lockedAt']);
    throw error;
  }
}
