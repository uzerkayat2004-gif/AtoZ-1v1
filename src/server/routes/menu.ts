import { Hono } from 'hono';
import { context, reddit } from '@devvit/web/server';
import type { UiResponse } from '@devvit/web/shared';
import { formatMs } from '../../shared/typingEngine';
import { deliverCupReminder, scheduleTestCupReminder } from '../core/cupReminder';
import { runDailyPostJob } from '../core/dailyPostJob';
import { createDemoPost, pinTodaysDailyPost } from '../core/post';
import { listPendingFlaggedRuns } from '../core/redisStore';

export const menu = new Hono();

async function isCurrentUserModerator(): Promise<boolean> {
  const sub = context.subredditName?.trim();
  if (!sub) return true;
  try {
    const user = await reddit.getCurrentUser();
    if (!user) return false;
    const perms = await user.getModPermissionsForSubreddit(sub);
    return Array.isArray(perms) && perms.length > 0;
  } catch {
    return false;
  }
}

menu.post('/flagged-runs', async (c) => {
  try {
    if (!(await isCurrentUserModerator())) {
      return c.json<UiResponse>({ showToast: 'Moderator permissions required.' }, 403);
    }
    const pending = await listPendingFlaggedRuns();
    if (pending.length === 0) {
      return c.json<UiResponse>(
        {
          showToast: 'No pending flagged sub-2.6s runs to review.',
        },
        200
      );
    }

    const options = pending.slice(0, 25).map((run) => ({
      label: `u/${run.username} · ${run.mode} (${run.dayKey}) · ${formatMs(run.timeMs)} [26-eq: ${formatMs(run.equivalent26Ms)}]`,
      value: run.id,
    }));

    return c.json<UiResponse>(
      {
        showForm: {
          name: 'approveFlaggedForm',
          form: {
            title: 'Review Flagged Speed Runs',
            description: 'Runs faster than a 2.600s 26-letter pace are held for mod review.',
            acceptLabel: 'Apply Decision',
            fields: [
              {
                type: 'select',
                name: 'runId',
                label: 'Select flagged run',
                required: true,
                options,
              },
              {
                type: 'select',
                name: 'decision',
                label: 'Decision',
                required: true,
                options: [
                  { label: 'Approve (publish to leaderboard)', value: 'approve' },
                  { label: 'Reject (keep hidden)', value: 'reject' },
                ],
              },
            ],
          },
        },
      },
      200
    );
  } catch (error) {
    console.error('Error listing flagged runs:', error);
    return c.json<UiResponse>({ showToast: 'Failed to load flagged runs.' }, 400);
  }
});

menu.post('/create-today', async (c) => {
  try {
    if (!(await isCurrentUserModerator())) {
      return c.json<UiResponse>({ showToast: 'Moderator permissions required.' }, 403);
    }
    const { post: result } = await runDailyPostJob();
    const postSlug = result.postId.replace(/^t3_/, '');
    const sub = context.subredditName?.trim();
    const response: UiResponse = {
      showToast: {
        appearance: 'success',
        text: result.created
          ? `Created ${result.postTitle}`
          : `Today's post already exists (${result.dayKey})`,
      },
      ...(sub ? { navigateTo: `https://reddit.com/r/${sub}/comments/${postSlug}` } : {}),
    };
    return c.json<UiResponse>(response, 200);
  } catch (error) {
    console.error('[daily-post] Error in /internal/menu/create-today:', error);
    return c.json<UiResponse>({ showToast: "Failed to create today's daily post." }, 400);
  }
});

menu.post('/create-demo', async (c) => {
  try {
    if (!(await isCurrentUserModerator())) {
      return c.json<UiResponse>({ showToast: 'Moderator permissions required.' }, 403);
    }
    const result = await createDemoPost();
    const postSlug = result.postId.replace(/^t3_/, '');
    const sub = context.subredditName?.trim();
    const response: UiResponse = {
      showToast: {
        appearance: 'success',
        text: 'Created evergreen AtoZ demo post!',
      },
      ...(sub ? { navigateTo: `https://reddit.com/r/${sub}/comments/${postSlug}` } : {}),
    };
    return c.json<UiResponse>(response, 200);
  } catch (error) {
    console.error('[demo-post] Error in /internal/menu/create-demo:', error);
    return c.json<UiResponse>({ showToast: 'Failed to create demo post.' }, 400);
  }
});

menu.post('/pin-today', async (c) => {
  try {
    if (!(await isCurrentUserModerator())) {
      return c.json<UiResponse>({ showToast: 'Moderator permissions required.' }, 403);
    }

    const result = await pinTodaysDailyPost();
    if (!result.found) {
      return c.json<UiResponse>(
        {
          showToast: `No AtoZ daily post found for ${result.dayKey}. Run "AtoZ: create today's post" first.`,
        },
        200
      );
    }

    if (!result.pinned) {
      return c.json<UiResponse>(
        {
          showToast: `Could not pin today's post (${result.dayKey}): ${result.error ?? 'unknown error'}`,
        },
        200
      );
    }

    const postSlug = result.postId.replace(/^t3_/, '');
    const sub = context.subredditName?.trim();
    const response: UiResponse = {
      showToast: {
        appearance: 'success',
        text: `Pinned today's AtoZ post (${result.dayKey}) to slot 1.`,
      },
      ...(sub ? { navigateTo: `https://reddit.com/r/${sub}/comments/${postSlug}` } : {}),
    };
    return c.json<UiResponse>(response, 200);
  } catch (error) {
    console.error('[daily-pin] Error in /internal/menu/pin-today:', error);
    return c.json<UiResponse>({ showToast: "Failed to pin today's AtoZ post." }, 400);
  }
});

menu.post('/test-cup-reminder', async (c) => {
  try {
    if (!(await isCurrentUserModerator())) {
      return c.json<UiResponse>({ showToast: 'Moderator permissions required.' }, 403);
    }
    const userId = context.userId;
    const username = (await reddit.getCurrentUsername().catch(() => undefined)) ?? context.username;
    if (!userId || !username) {
      return c.json<UiResponse>({ showToast: 'Log in required to test Cup reminder.' }, 401);
    }
    try {
      const scheduled = await scheduleTestCupReminder({
        userId,
        username,
        delayMs: 5000,
      });
      return c.json<UiResponse>(
        {
          showToast: {
            appearance: 'success',
            text: `Scheduled test Cup reminder for u/${username} in 5s (job ${scheduled.jobId}). Check your inbox & logs!`,
          },
        },
        200
      );
    } catch (schedErr) {
      // Fallback: deliver directly so mods can still verify PM delivery even if scheduler rejects short delay
      const detail = schedErr instanceof Error ? schedErr.message : String(schedErr);
      console.warn(`[cup-reminder] user=${username} result=test_schedule_fallback detail=${detail}`);
      const res = await deliverCupReminder({
        userId,
        username,
        targetDayKey: new Date().toISOString().slice(0, 10),
        kind: 'test',
      });
      return c.json<UiResponse>(
        {
          showToast: {
            appearance: res.sent ? 'success' : 'neutral',
            text: res.sent
              ? `Sent test Cup reminder PM directly to u/${username}.`
              : `Test Cup reminder failed: ${res.result}`,
          },
        },
        200
      );
    }
  } catch (error) {
    console.error('[cup-reminder] Error in /internal/menu/test-cup-reminder:', error);
    return c.json<UiResponse>({ showToast: 'Failed to trigger test Cup reminder.' }, 400);
  }
});
