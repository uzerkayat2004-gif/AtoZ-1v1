import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { formatMs } from '../../shared/typingEngine';
import { resolveFlaggedRun } from '../core/redisStore';

type ApproveFlaggedFormValues = {
  runId?: string[];
  decision?: string[];
};

export const forms = new Hono();

forms.post('/approve-flagged', async (c) => {
  const body = await c.req.json<ApproveFlaggedFormValues>();
  const runId = Array.isArray(body.runId) ? body.runId[0] : undefined;
  const decision = Array.isArray(body.decision) ? body.decision[0] : undefined;

  if (!runId || !decision) {
    return c.json<UiResponse>(
      { showToast: 'Please select a flagged run and a decision.' },
      400
    );
  }

  const approve = decision === 'approve';
  const resolved = await resolveFlaggedRun(runId, approve);
  if (!resolved) {
    return c.json<UiResponse>({ showToast: 'Flagged run not found.' }, 404);
  }

  return c.json<UiResponse>(
    {
      showToast: {
        appearance: approve ? 'success' : 'neutral',
        text: approve
          ? `Approved u/${resolved.username}'s ${formatMs(resolved.timeMs)} run onto the board.`
          : `Rejected u/${resolved.username}'s flagged run.`,
      },
    },
    200
  );
});
