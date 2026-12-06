import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const store = new Map<string, string>();
  const runJob = vi.fn<(...args: unknown[]) => Promise<string>>();
  const cancelJob = vi.fn<(jobId: string) => Promise<void>>();
  const sendPrivateMessage = vi.fn<
    (opts: { to: string; subject: string; text: string }) => Promise<void>
  >();

  return {
    store,
    runJob,
    cancelJob,
    sendPrivateMessage,
    context: {
      subredditName: 'atoz_1v1_dev',
      userId: 't2_uzair',
    },
    redis: {
      get: vi.fn(async (key: string) => store.get(key) ?? undefined),
      set: vi.fn(
        async (key: string, value: string, opts?: { nx?: boolean; expiration?: Date }) => {
          if (opts?.nx && store.has(key)) return undefined;
          store.set(key, value);
          return 'OK';
        }
      ),
      del: vi.fn(async (key: string) => {
        store.delete(key);
        return 1;
      }),
    },
  };
});

vi.mock('@devvit/web/server', () => ({
  context: mocks.context,
  redis: mocks.redis,
  scheduler: {
    runJob: mocks.runJob,
    cancelJob: mocks.cancelJob,
  },
  reddit: {
    sendPrivateMessage: mocks.sendPrivateMessage,
  },
}));

import {
  CUP_REMINDER_TASK_NAME,
  cancelCupReminder,
  deliverCupReminder,
  getCupReminderStatus,
  scheduleTestCupReminder,
  setCupReminder,
} from '../src/server/core/cupReminder';
import { REDIS_KEYS } from '../src/server/core/redisStore';

const ROOT = resolve(process.cwd());

describe('v0.0.42 — Daily Cup Remind me (Devvit scheduler + PM)', () => {
  beforeEach(() => {
    mocks.store.clear();
    mocks.runJob.mockReset();
    mocks.cancelJob.mockReset();
    mocks.sendPrivateMessage.mockReset();
    mocks.redis.get.mockClear();
    mocks.redis.set.mockClear();
    mocks.redis.del.mockClear();
    let seq = 0;
    mocks.runJob.mockImplementation(async () => `job-${++seq}`);
    mocks.cancelJob.mockResolvedValue(undefined);
    mocks.sendPrivateMessage.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('schedules Cup start + 10m-early jobs once per user per Cup (no duplicates)', async () => {
    const nowMs = Date.UTC(2026, 11, 6, 18, 0, 0); // 6h before 00:00 UTC reset
    const first = await setCupReminder({
      userId: 't2_uzair',
      username: 'uzair_dev',
      nowMs,
    });

    expect(first.reminded).toBe(true);
    expect(first.alreadySet).toBe(false);
    expect(first.targetDayKey).toBe('2026-12-07');
    expect(first.fireAtMs).toBe(Date.UTC(2026, 11, 7, 0, 0, 0));
    expect(first.preFireAtMs).toBe(Date.UTC(2026, 11, 6, 23, 50, 0));
    expect(mocks.runJob).toHaveBeenCalledTimes(2);
    expect(mocks.runJob).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        name: CUP_REMINDER_TASK_NAME,
        data: expect.objectContaining({
          userId: 't2_uzair',
          username: 'uzair_dev',
          targetDayKey: '2026-12-07',
          kind: 'start',
        }),
      })
    );
    expect(mocks.runJob).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        name: CUP_REMINDER_TASK_NAME,
        data: expect.objectContaining({
          userId: 't2_uzair',
          username: 'uzair_dev',
          targetDayKey: '2026-12-07',
          kind: 'pre-10m',
        }),
      })
    );

    // Second call for same user + same Cup is idempotent (zero duplicate jobs)
    const second = await setCupReminder({
      userId: 't2_uzair',
      username: 'uzair_dev',
      nowMs: nowMs + 5000,
    });
    expect(second.reminded).toBe(true);
    expect(second.alreadySet).toBe(true);
    expect(mocks.runJob).toHaveBeenCalledTimes(2);

    const status = await getCupReminderStatus('t2_uzair', nowMs + 10000);
    expect(status.reminded).toBe(true);
    expect(status.targetDayKey).toBe('2026-12-07');
  });

  it('cancels both scheduled jobs and removes Redis flag when user toggles off', async () => {
    const nowMs = Date.UTC(2026, 11, 6, 18, 0, 0);
    await setCupReminder({
      userId: 't2_uzair',
      username: 'uzair_dev',
      nowMs,
    });

    const cancelled = await cancelCupReminder({
      userId: 't2_uzair',
      username: 'uzair_dev',
      nowMs: nowMs + 2000,
    });

    expect(cancelled.reminded).toBe(false);
    expect(mocks.cancelJob).toHaveBeenCalledWith('job-1');
    expect(mocks.cancelJob).toHaveBeenCalledWith('job-2');

    const status = await getCupReminderStatus('t2_uzair', nowMs + 3000);
    expect(status.reminded).toBe(false);
  });

  it('delivers PM with post link, logs [cup-reminder], deduplicates, and skips cancelled reminders', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const nowMs = Date.UTC(2026, 11, 6, 18, 0, 0);
    mocks.store.set(REDIS_KEYS.dailyPost('2026-12-07'), 't3_abc123');

    await setCupReminder({
      userId: 't2_uzair',
      username: 'uzair_dev',
      nowMs,
    });

    // Deliver 10m-early reminder
    const preRes = await deliverCupReminder({
      userId: 't2_uzair',
      username: 'uzair_dev',
      targetDayKey: '2026-12-07',
      kind: 'pre-10m',
    });
    expect(preRes.sent).toBe(true);
    expect(preRes.result).toBe('sent');
    expect(preRes.postUrl).toBe('https://www.reddit.com/r/atoz_1v1_dev/comments/abc123/');
    expect(mocks.sendPrivateMessage).toHaveBeenCalledTimes(1);
    expect(mocks.sendPrivateMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'uzair_dev',
        text: expect.stringContaining('https://www.reddit.com/r/atoz_1v1_dev/comments/abc123/'),
      })
    );
    expect(infoSpy).toHaveBeenCalledWith(
      expect.stringContaining('[cup-reminder] user=uzair_dev kind=pre-10m')
    );

    // Duplicate pre-10m trigger must not send a second PM
    const dupRes = await deliverCupReminder({
      userId: 't2_uzair',
      username: 'uzair_dev',
      targetDayKey: '2026-12-07',
      kind: 'pre-10m',
    });
    expect(dupRes.sent).toBe(false);
    expect(dupRes.result).toBe('skipped_duplicate');
    expect(mocks.sendPrivateMessage).toHaveBeenCalledTimes(1);

    // Deliver start reminder
    const startRes = await deliverCupReminder({
      userId: 't2_uzair',
      username: 'uzair_dev',
      targetDayKey: '2026-12-07',
      kind: 'start',
    });
    expect(startRes.sent).toBe(true);
    expect(mocks.sendPrivateMessage).toHaveBeenCalledTimes(2);

    // Cancelled reminder is skipped cleanly
    const skippedRes = await deliverCupReminder({
      userId: 't2_other',
      username: 'other_user',
      targetDayKey: '2026-12-07',
      kind: 'start',
    });
    expect(skippedRes.sent).toBe(false);
    expect(skippedRes.result).toBe('skipped_cancelled');
  });

  it('schedules early test reminder job and registers devvit.json scheduler + mod menu', async () => {
    const testJob = await scheduleTestCupReminder({
      userId: 't2_uzair',
      username: 'uzair_dev',
      delayMs: 5000,
    });
    expect(testJob.jobId).toBe('job-1');
    expect(mocks.runJob).toHaveBeenCalledWith(
      expect.objectContaining({
        name: CUP_REMINDER_TASK_NAME,
        data: expect.objectContaining({ kind: 'test', username: 'uzair_dev' }),
      })
    );

    const devvitJson = JSON.parse(readFileSync(resolve(ROOT, 'devvit.json'), 'utf8')) as {
      scheduler?: { tasks?: Record<string, { endpoint?: string }> };
      menu?: { items?: Array<{ endpoint?: string; label?: string }> };
    };
    expect(devvitJson.scheduler?.tasks?.['cup-reminder']?.endpoint).toBe('/internal/cup-reminder');
    expect(
      devvitJson.menu?.items?.some((item) => item.endpoint === '/internal/menu/test-cup-reminder')
    ).toBe(true);
  });
});

describe('v0.0.42 — Cup layout, Groups UI & Ready Check tiles', () => {
  it('keeps CupView centered, prevents mid-word breaks, and uses Reminder set ✓', () => {
    const cupSrc = readFileSync(resolve(ROOT, 'src/client/components/CupView.tsx'), 'utf8');
    expect(cupSrc).toContain('Reminder set ✓');
    expect(cupSrc).toContain('max-w-2xl');
    expect(cupSrc).toContain('pb-16');
    expect(cupSrc).toContain('sm:pb-14');
    expect(cupSrc).toContain('whitespace-nowrap">single-elimination</span>');
    expect(cupSrc).not.toContain('break-all');
    expect(cupSrc).toContain('xl:grid-cols-2');
    expect(cupSrc).toContain('truncate whitespace-nowrap');
  });

  it('stacks and centers Ready Check player tiles without repeating opponent name in status', () => {
    const arenaSrc = readFileSync(resolve(ROOT, 'src/client/views/ArenaView.tsx'), 'utf8');
    const breakSrc = readFileSync(resolve(ROOT, 'src/client/components/RoundBreakPanel.tsx'), 'utf8');

    expect(arenaSrc).not.toContain('is ready ✔');
    expect(arenaSrc).toContain('ready-check-self-tile');
    expect(arenaSrc).toContain('ready-check-opp-tile');
    expect(arenaSrc).toContain("selfReady ? 'Ready ✔' : 'Waiting...'");
    expect(arenaSrc).toContain("? 'Ready ✔'");
    expect(arenaSrc).toContain('flex min-w-0 flex-col items-center justify-center gap-1.5');

    expect(breakSrc).toContain("oppReady ? 'Ready ✔'");
    expect(breakSrc).toContain('flex min-w-0 flex-col items-center justify-center gap-1');
    expect(breakSrc).not.toContain('break-words');
  });
});
