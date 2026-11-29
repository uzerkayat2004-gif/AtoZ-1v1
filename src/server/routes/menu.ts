import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { formatMs } from '../../shared/typingEngine';
import { listPendingFlaggedRuns } from '../core/redisStore';

export const menu = new Hono();

menu.post('/flagged-runs', async (c) => {
  try {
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
