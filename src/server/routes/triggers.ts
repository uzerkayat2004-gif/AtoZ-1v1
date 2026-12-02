import { Hono } from 'hono';
import type { OnAppInstallRequest, TriggerResponse } from '@devvit/web/shared';
import { context } from '@devvit/web/server';
import { backfillLegacyCustomChallenges } from '../core/customChallengeStore';
import { ensureTodaysDailyPost } from '../core/post';

export const triggers = new Hono();

triggers.post('/on-app-install', async (c) => {
  try {
    const result = await ensureTodaysDailyPost();
    await backfillLegacyCustomChallenges({ subredditName: context.subredditName }).catch(
      () => undefined
    );
    const input = await c.req.json<OnAppInstallRequest>();

    return c.json<TriggerResponse>(
      {
        status: 'success',
        message: `AtoZ daily post ready (${result.postId}) in r/${context.subredditName} (trigger: ${input.type})`,
      },
      200
    );
  } catch (error) {
    console.error(`Error creating initial daily post: ${error}`);
    return c.json<TriggerResponse>(
      {
        status: 'error',
        message: 'Failed to create initial daily post',
      },
      400
    );
  }
});

triggers.post('/on-app-upgrade', async (c) => {
  try {
    const stats = await backfillLegacyCustomChallenges({
      subredditName: context.subredditName,
    }).catch(() => ({ scanned: 0, indexed: 0, alreadyRan: false }));
    return c.json<TriggerResponse>(
      {
        status: 'success',
        message: `AtoZ upgraded in r/${context.subredditName} (backfilled ${stats.indexed}/${stats.scanned} legacy challenges)`,
      },
      200
    );
  } catch (error) {
    console.error(`Error running upgrade backfill: ${error}`);
    return c.json<TriggerResponse>({ status: 'success', message: 'Upgrade complete' }, 200);
  }
});
