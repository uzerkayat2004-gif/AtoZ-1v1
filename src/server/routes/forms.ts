import { Hono } from 'hono';
import { context, reddit } from '@devvit/web/server';
import type { UiResponse } from '@devvit/web/shared';
import { formatMs } from '../../shared/typingEngine';
import { resolveFlaggedRun } from '../core/redisStore';

type ApproveFlaggedFormValues = {
  runId?: string[];
  decision?: string[];
};

export const forms = new Hono();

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

forms.post('/approve-flagged', async (c) => {
  if (!(await isCurrentUserModerator())) {
    return c.json<UiResponse>({ showToast: 'Moderator permissions required.' }, 403);
  }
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
