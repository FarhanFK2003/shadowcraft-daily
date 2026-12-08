import { Hono } from 'hono';
import type { TaskRequest, TaskResponse } from '@devvit/web/server';
import type { ErrorResponse } from '../../shared/api';
import { ensureDailyPost } from '../core/post';

export const scheduler = new Hono();

/** Cron task (see `scheduler.tasks.daily-post` in devvit.json). */
scheduler.post('/daily-post', async (c) => {
  const task = await c.req.json<TaskRequest>().catch(() => null);
  try {
    const outcome = await ensureDailyPost();
    console.log(
      `Scheduled task ${task?.name ?? 'daily-post'}: ${outcome.status} post for ${outcome.date}` +
        (outcome.postId ? ` (${outcome.postId})` : '')
    );
    return c.json<TaskResponse>({}, 200);
  } catch (error) {
    console.error('Scheduled daily post failed:', error);
    const message = error instanceof Error ? error.message : 'Unknown error';
    return c.json<ErrorResponse>({ status: 'error', message }, 500);
  }
});
