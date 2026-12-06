import { context, reddit, redis, scheduler } from '@devvit/web/server';
import { getNextUtcResetMs, getUtcDayKey } from '../../shared/calendar';
import { REDIS_KEYS } from './redisStore';

export type CupReminderKind = 'start' | 'pre-10m' | 'test';

export type StoredCupReminder = {
  userId: string;
  username: string;
  targetDayKey: string;
  fireAtMs: number;
  preFireAtMs: number | null;
  startJobId: string;
  preJobId: string | null;
  createdAtMs: number;
};

export type CupReminderStatus = {
  reminded: boolean;
  targetDayKey: string;
  fireAtMs: number;
  preFireAtMs: number | null;
};

export type CupReminderSchedulerLike = {
  runJob: (job: {
    name: string;
    runAt: Date;
    data: {
      userId: string;
      username: string;
      targetDayKey: string;
      kind: CupReminderKind;
    };
  }) => Promise<string>;
  cancelJob: (jobId: string) => Promise<void>;
};

export type CupReminderPmSender = (opts: {
  to: string;
  subject: string;
  text: string;
}) => Promise<void>;

export const CUP_REMINDER_TASK_NAME = 'cup-reminder';
export const CUP_REMINDER_PRE_OFFSET_MS = 10 * 60 * 1000;
const REMINDER_TTL_SEC = 72 * 3600;

export function getNextCupTarget(nowMs: number = Date.now()): {
  targetDayKey: string;
  fireAtMs: number;
} {
  const fireAtMs = getNextUtcResetMs(nowMs);
  const targetDayKey = getUtcDayKey(fireAtMs);
  return { targetDayKey, fireAtMs };
}

export async function getCupReminderStatus(
  userId: string,
  nowMs: number = Date.now()
): Promise<CupReminderStatus> {
  const { targetDayKey, fireAtMs } = getNextCupTarget(nowMs);
  const raw = await redis.get(REDIS_KEYS.cupReminder(targetDayKey, userId));
  if (!raw) {
    return {
      reminded: false,
      targetDayKey,
      fireAtMs,
      preFireAtMs: null,
    };
  }
  try {
    const parsed = JSON.parse(raw) as StoredCupReminder;
    return {
      reminded: true,
      targetDayKey: parsed.targetDayKey || targetDayKey,
      fireAtMs: parsed.fireAtMs || fireAtMs,
      preFireAtMs: parsed.preFireAtMs ?? null,
    };
  } catch {
    return {
      reminded: false,
      targetDayKey,
      fireAtMs,
      preFireAtMs: null,
    };
  }
}

export async function setCupReminder(params: {
  userId: string;
  username: string;
  nowMs?: number | undefined;
  schedulerClient?: CupReminderSchedulerLike | undefined;
}): Promise<CupReminderStatus & { alreadySet: boolean }> {
  const nowMs = params.nowMs ?? Date.now();
  const { targetDayKey, fireAtMs } = getNextCupTarget(nowMs);
  const key = REDIS_KEYS.cupReminder(targetDayKey, params.userId);

  const existingRaw = await redis.get(key);
  if (existingRaw) {
    try {
      const existing = JSON.parse(existingRaw) as StoredCupReminder;
      return {
        reminded: true,
        alreadySet: true,
        targetDayKey: existing.targetDayKey || targetDayKey,
        fireAtMs: existing.fireAtMs || fireAtMs,
        preFireAtMs: existing.preFireAtMs ?? null,
      };
    } catch {
      // Fall through to recreate cleanly
    }
  }

  const sched: CupReminderSchedulerLike = params.schedulerClient ?? {
    runJob: (job) => scheduler.runJob(job),
    cancelJob: (jobId) => scheduler.cancelJob(jobId),
  };

  const startJobId = await sched.runJob({
    name: CUP_REMINDER_TASK_NAME,
    runAt: new Date(fireAtMs),
    data: {
      userId: params.userId,
      username: params.username,
      targetDayKey,
      kind: 'start',
    },
  });

  let preJobId: string | null = null;
  let preFireAtMs: number | null = null;
  if (fireAtMs - nowMs > CUP_REMINDER_PRE_OFFSET_MS + 30_000) {
    preFireAtMs = fireAtMs - CUP_REMINDER_PRE_OFFSET_MS;
    try {
      preJobId = await sched.runJob({
        name: CUP_REMINDER_TASK_NAME,
        runAt: new Date(preFireAtMs),
        data: {
          userId: params.userId,
          username: params.username,
          targetDayKey,
          kind: 'pre-10m',
        },
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.warn(
        `[cup-reminder] user=${params.username} result=pre_schedule_failed targetDay=${targetDayKey} detail=${detail}`
      );
      preJobId = null;
      preFireAtMs = null;
    }
  }

  const stored: StoredCupReminder = {
    userId: params.userId,
    username: params.username,
    targetDayKey,
    fireAtMs,
    preFireAtMs,
    startJobId,
    preJobId,
    createdAtMs: nowMs,
  };

  await redis.set(key, JSON.stringify(stored), {
    expiration: new Date(nowMs + REMINDER_TTL_SEC * 1000),
  });

  console.info(
    `[cup-reminder] user=${params.username} result=scheduled targetDay=${targetDayKey} startJobId=${startJobId} preJobId=${preJobId ?? 'none'}`
  );

  return {
    reminded: true,
    alreadySet: false,
    targetDayKey,
    fireAtMs,
    preFireAtMs,
  };
}

export async function cancelCupReminder(params: {
  userId: string;
  username: string;
  nowMs?: number | undefined;
  schedulerClient?: CupReminderSchedulerLike | undefined;
}): Promise<CupReminderStatus> {
  const nowMs = params.nowMs ?? Date.now();
  const { targetDayKey, fireAtMs } = getNextCupTarget(nowMs);
  const key = REDIS_KEYS.cupReminder(targetDayKey, params.userId);
  const raw = await redis.get(key);

  const sched: CupReminderSchedulerLike = params.schedulerClient ?? {
    runJob: (job) => scheduler.runJob(job),
    cancelJob: (jobId) => scheduler.cancelJob(jobId),
  };

  if (raw) {
    try {
      const parsed = JSON.parse(raw) as StoredCupReminder;
      if (parsed.startJobId) {
        await sched.cancelJob(parsed.startJobId).catch(() => undefined);
      }
      if (parsed.preJobId) {
        await sched.cancelJob(parsed.preJobId).catch(() => undefined);
      }
    } catch {
      // Ignore parse errors
    }
    await redis.del(key);
    console.info(
      `[cup-reminder] user=${params.username} result=cancelled targetDay=${targetDayKey}`
    );
  }

  return {
    reminded: false,
    targetDayKey,
    fireAtMs,
    preFireAtMs: null,
  };
}

export async function scheduleTestCupReminder(params: {
  userId: string;
  username: string;
  delayMs?: number | undefined;
  schedulerClient?: CupReminderSchedulerLike | undefined;
}): Promise<{ jobId: string; runAtMs: number; targetDayKey: string }> {
  const delayMs = Math.max(1000, params.delayMs ?? 5000);
  const runAtMs = Date.now() + delayMs;
  const targetDayKey = getUtcDayKey(runAtMs);
  const sched: CupReminderSchedulerLike = params.schedulerClient ?? {
    runJob: (job) => scheduler.runJob(job),
    cancelJob: (jobId) => scheduler.cancelJob(jobId),
  };

  const jobId = await sched.runJob({
    name: CUP_REMINDER_TASK_NAME,
    runAt: new Date(runAtMs),
    data: {
      userId: params.userId,
      username: params.username,
      targetDayKey,
      kind: 'test',
    },
  });

  console.info(
    `[cup-reminder] user=${params.username} result=test_scheduled targetDay=${targetDayKey} jobId=${jobId} delayMs=${delayMs}`
  );
  return { jobId, runAtMs, targetDayKey };
}

async function resolveCupPostUrl(targetDayKey: string): Promise<string> {
  const sub = context.subredditName?.trim();
  const postId =
    (await redis.get(REDIS_KEYS.dailyPost(targetDayKey)).catch(() => undefined)) ??
    (await redis.get(REDIS_KEYS.dailyPost(getUtcDayKey())).catch(() => undefined));

  if (sub && postId) {
    const slug = postId.replace(/^t3_/, '');
    return `https://www.reddit.com/r/${sub}/comments/${slug}/`;
  }
  if (sub) {
    return `https://www.reddit.com/r/${sub}/`;
  }
  return 'https://www.reddit.com/';
}

export async function deliverCupReminder(params: {
  userId: string;
  username: string;
  targetDayKey: string;
  kind: CupReminderKind;
  pmSender?: CupReminderPmSender | undefined;
}): Promise<{ sent: boolean; result: string; postUrl?: string }> {
  const { userId, username, targetDayKey, kind } = params;

  if (kind !== 'test') {
    const activeRaw = await redis.get(REDIS_KEYS.cupReminder(targetDayKey, userId));
    if (!activeRaw) {
      console.info(
        `[cup-reminder] user=${username} kind=${kind} targetDay=${targetDayKey} result=skipped_cancelled`
      );
      return { sent: false, result: 'skipped_cancelled' };
    }

    const dedupeKey = REDIS_KEYS.cupReminderSent(targetDayKey, userId, kind);
    const acquired = await redis.set(dedupeKey, '1', {
      nx: true,
      expiration: new Date(Date.now() + REMINDER_TTL_SEC * 1000),
    });
    if (!acquired) {
      console.info(
        `[cup-reminder] user=${username} kind=${kind} targetDay=${targetDayKey} result=skipped_duplicate`
      );
      return { sent: false, result: 'skipped_duplicate' };
    }
  }

  const postUrl = await resolveCupPostUrl(targetDayKey);
  const subject =
    kind === 'pre-10m'
      ? 'AtoZ Daily Cup starts in 10 minutes!'
      : kind === 'test'
        ? '[Test] AtoZ Daily Cup Reminder'
        : 'AtoZ Daily Cup is open — sign-ups live now!';

  const text =
    kind === 'pre-10m'
      ? `Hey u/${username}!\n\nToday's **AtoZ Daily Cup** opens in **10 minutes**.\n\nHead to today's post, open the **Cup** tab, and tap **Join** to lock your spot:\n${postUrl}`
      : kind === 'test'
        ? `Hey u/${username}!\n\nThis is your **AtoZ Daily Cup** test reminder — reminders are working!\n\nOpen today's post here:\n${postUrl}`
        : `Hey u/${username}!\n\n**AtoZ Daily Cup** sign-ups are live now!\n\nOpen today's post, switch to the **Cup** tab, and tap **Join** before sign-ups close:\n${postUrl}`;

  const sendPm: CupReminderPmSender =
    params.pmSender ?? ((opts) => reddit.sendPrivateMessage(opts));

  try {
    await sendPm({
      to: username,
      subject,
      text,
    });
    if (kind === 'start') {
      await redis.del(REDIS_KEYS.cupReminder(targetDayKey, userId)).catch(() => undefined);
    }
    console.info(
      `[cup-reminder] user=${username} kind=${kind} targetDay=${targetDayKey} result=sent postUrl=${postUrl}`
    );
    return { sent: true, result: 'sent', postUrl };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.warn(
      `[cup-reminder] user=${username} kind=${kind} targetDay=${targetDayKey} result=error detail=${detail}`
    );
    return { sent: false, result: `error:${detail}`, postUrl };
  }
}
