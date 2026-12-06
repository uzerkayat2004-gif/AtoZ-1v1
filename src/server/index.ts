import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import type { UiResponse } from '@devvit/web/shared';
import { type TaskResponse, context, createServer, getServerPort, redis } from '@devvit/web/server';
import { getUtcDayKey } from '../shared/calendar';
import { syncCupStateForDay } from './core/cupEngine';
import { deliverCupReminder, type CupReminderKind } from './core/cupReminder';
import { runDailyPostJob } from './core/dailyPostJob';
import { getOrAssignPostNumber } from './core/post';
import { updatePinnedResultsComment } from './core/redditHelpers';
import { REDIS_KEYS } from './core/redisStore';
import { api } from './routes/api';
import { forms } from './routes/forms';
import { menu } from './routes/menu';
import { triggers } from './routes/triggers';

const app = new Hono();
const internal = new Hono();

/**
 * Idempotent scheduler handler for BOTH the 00:00 UTC daily-post cron
 * and the 00:15 UTC daily-post-backup cron.
 * Creates today's post FIRST, then runs cup sync and ranked decay in isolated try/catch blocks.
 */
internal.post('/daily-post', async (c) => {
  let isSchedulerTask = true;
  try {
    const rawBody = await c.req.json<Record<string, unknown>>();
    if (rawBody && !('name' in rawBody) && !('data' in rawBody) && 'location' in rawBody) {
      isSchedulerTask = false;
    }
  } catch {
    // Empty or non-JSON body treated cleanly as scheduler call
  }

  try {
    const { post: result } = await runDailyPostJob();
    if (isSchedulerTask) {
      return c.json<TaskResponse>({}, 200);
    }

    const postSlug = result.postId.replace(/^t3_/, '');
    return c.json<UiResponse>(
      {
        navigateTo: `https://reddit.com/r/${context.subredditName}/comments/${postSlug}`,
        showToast: {
          appearance: 'success',
          text: result.created
            ? `Created ${result.postTitle}`
            : `Today's post already exists (${result.dayKey})`,
        },
      },
      200
    );
  } catch (error) {
    console.error(`[daily-post] Error in /internal/daily-post:`, error);
    if (isSchedulerTask) {
      return c.json<TaskResponse>({}, 500);
    }
    return c.json<UiResponse>({ showToast: 'Failed to create today’s daily post.' }, 400);
  }
});

/**
 * Scheduled Daily Cup round window advancement (+6h/+12h/+16h/+20h UTC):
 * resolves no-show forfeits and advances players through GSL groups and playoffs.
 */
internal.post('/cup-advance', async (c) => {
  try {
    const nowMs = Date.now();
    const todayKey = getUtcDayKey(nowMs);
    await syncCupStateForDay(todayKey, nowMs);
    return c.json<TaskResponse>({}, 200);
  } catch (error) {
    console.error('[cup] Error in /internal/cup-advance:', error);
    return c.json<TaskResponse>({}, 500);
  }
});

/**
 * Scheduled job (every 5m): updates today's pinned daily results comment with live Top 10.
 */
internal.post('/update-pinned-results', async (c) => {
  try {
    const dayKey = getUtcDayKey();
    const postId = await redis.get(REDIS_KEYS.dailyPost(dayKey));
    if (postId) {
      const postNumber = await getOrAssignPostNumber(dayKey, false);
      await updatePinnedResultsComment({
        postId,
        dayKey,
        postNumber,
        isFinal: false,
      });
    }
    return c.json<TaskResponse>({}, 200);
  } catch (error) {
    console.warn('[pinned] Error in /internal/update-pinned-results:', error);
    return c.json<TaskResponse>({}, 500);
  }
});

/**
 * Scheduled one-shot Daily Cup reminder job (fires 10m early, at Cup start, or on mod test).
 */
internal.post('/cup-reminder', async (c) => {
  try {
    const body = await c.req.json<{
      data?: {
        userId?: string;
        username?: string;
        targetDayKey?: string;
        kind?: CupReminderKind;
      };
    }>();
    const d = body?.data;
    if (!d?.userId || !d?.username || !d?.targetDayKey) {
      console.warn('[cup-reminder] user=unknown result=invalid_payload');
      return c.json<TaskResponse>({}, 200);
    }
    const kind: CupReminderKind =
      d.kind === 'pre-10m' || d.kind === 'test' ? d.kind : 'start';
    await deliverCupReminder({
      userId: d.userId,
      username: d.username,
      targetDayKey: d.targetDayKey,
      kind,
    });
    return c.json<TaskResponse>({}, 200);
  } catch (error) {
    console.warn('[cup-reminder] user=unknown result=handler_error', error);
    return c.json<TaskResponse>({}, 500);
  }
});

internal.route('/menu', menu);
internal.route('/form', forms);
internal.route('/triggers', triggers);

app.route('/api', api);
app.route('/internal', internal);

serve({
  fetch: app.fetch,
  createServer,
  port: getServerPort(),
});
