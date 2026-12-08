import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context, reddit } from '@devvit/web/server';
import { createPost, recordDailyPost } from '../core/post';
import { resetDailyForUser } from '../core/daily';
import { utcDateKey } from '../../shared/daily';

export const menu = new Hono();

menu.post('/post-create', async (c) => {
  try {
    // Manual fallback always posts; it also claims the day's record (if still
    // free) so a later scheduler run or retry does not post a duplicate.
    const date = utcDateKey();
    const post = await createPost(date);
    await recordDailyPost(date, post.id).catch((error: unknown) =>
      console.error('Failed to record manual daily post:', error)
    );

    return c.json<UiResponse>(
      {
        navigateTo: `https://reddit.com/r/${context.subredditName}/comments/${post.id}`,
      },
      200
    );
  } catch (error) {
    console.error(`Error creating post: ${error}`);
    return c.json<UiResponse>(
      {
        showToast: 'Failed to create post',
      },
      400
    );
  }
});

menu.post('/example-form', async (c) => {
  return c.json<UiResponse>(
    {
      showForm: {
        name: 'exampleForm',
        form: {
          title: 'Example form',
          fields: [{ name: 'message', label: 'Message', type: 'string' }],
        },
      },
    },
    200
  );
});

// TEMPORARY moderator-only playtest helper: resets the caller's own daily
// result for today (streak kept). Remove after daily-challenge testing.
menu.post('/reset-my-daily', async (c) => {
  const user = await reddit.getCurrentUsername();
  if (!user) return c.json<UiResponse>({ showToast: 'Log in to reset.' }, 200);
  const date = utcDateKey();
  const removed = await resetDailyForUser(date, user);
  console.log(`reset-my-daily ${JSON.stringify({ user, date, leaderboardMembersRemoved: removed })}`);
  return c.json<UiResponse>({ showToast: `Daily ${date} reset for u/${user}` }, 200);
});
