import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import type { UiResponse } from '@devvit/web/shared';
import { type TaskResponse, context, createServer, getServerPort, redis } from '@devvit/web/server';
import { getUtcDayKey, getYesterdayDayKey } from '../shared/calendar';
import { syncCupStateForDay } from './core/cupEngine';
import { ensureTodaysDailyPost, getOrAssignPostNumber } from './core/post';
import { updatePinnedResultsComment } from './core/redditHelpers';
import { REDIS_KEYS, applyRankedDecaySweep } from './core/redisStore';
import { api } from './routes/api';
import { forms } from './routes/forms';
import { menu } from './routes/menu';
import { triggers } from './routes/triggers';

const app = new Hono();
const internal = new Hono();

/**
 * Shared idempotent handler for BOTH the daily UTC 00:00 cron task
 * and the moderator "AtoZ: create today's post" menu action.
 */
internal.post('/daily-post', async (c) => {
  let isSchedulerTask = false;
  try {
    const rawBody = await c.req.json<Record<string, unknown>>();
    if (rawBody && typeof rawBody['name'] === 'string' && 'data' in rawBody) {
      isSchedulerTask = true;
    }
  } catch {
    // Empty or non-JSON body treated cleanly
  }

  try {
    const nowMs = Date.now();
    const todayKey = getUtcDayKey(nowMs);
    await syncCupStateForDay(getYesterdayDayKey(todayKey), nowMs).catch((err) => {
      console.warn('[cup] Yesterday cup finalization error:', err);
    });
    const result = await ensureTodaysDailyPost();
    await syncCupStateForDay(result.dayKey, nowMs).catch(() => undefined);
    await applyRankedDecaySweep().catch(() => 0);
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
    console.error(`Error in /internal/daily-post:`, error);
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
