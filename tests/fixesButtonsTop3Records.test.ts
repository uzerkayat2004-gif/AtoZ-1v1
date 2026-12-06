import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { kvStore, zSets, hashStore, mockRedis } = vi.hoisted(() => {
  const kvStore = new Map<string, string>();
  const zSets = new Map<string, Map<string, number>>();
  const hashStore = new Map<string, Record<string, string>>();

  const getZ = (key: string) => {
    let m = zSets.get(key);
    if (!m) {
      m = new Map<string, number>();
      zSets.set(key, m);
    }
    return m;
  };

  const mockRedis = {
    get: vi.fn(async (key: string) => kvStore.get(key)),
    set: vi.fn(async (key: string, value: string, opts?: { nx?: boolean }) => {
      if (opts?.nx && kvStore.has(key)) return null;
      kvStore.set(key, value);
      return 'OK';
    }),
    del: vi.fn(async (...keys: string[]) => {
      let n = 0;
      for (const k of keys) {
        if (kvStore.delete(k)) n += 1;
        zSets.delete(k);
        hashStore.delete(k);
      }
      return n;
    }),
    expire: vi.fn(async () => 1),
    incrBy: vi.fn(async (key: string, val: number) => {
      const next = Number.parseInt(kvStore.get(key) ?? '0', 10) + val;
      kvStore.set(key, String(next));
      return next;
    }),
    hSet: vi.fn(async (key: string, fields: Record<string, string>) => {
      const cur = hashStore.get(key) ?? {};
      hashStore.set(key, { ...cur, ...fields });
      return Object.keys(fields).length;
    }),
    hGet: vi.fn(async (key: string, field: string) => hashStore.get(key)?.[field]),
    hGetAll: vi.fn(async (key: string) => ({ ...(hashStore.get(key) ?? {}) })),
    hIncrBy: vi.fn(async (key: string, field: string, val: number) => {
      const cur = hashStore.get(key) ?? {};
      const next = Number.parseInt(cur[field] ?? '0', 10) + val;
      hashStore.set(key, { ...cur, [field]: String(next) });
      return next;
    }),
    zAdd: vi.fn(async (key: string, ...entries: Array<{ member: string; score: number }>) => {
      const z = getZ(key);
      for (const e of entries) z.set(e.member, e.score);
      return entries.length;
    }),
    zIncrBy: vi.fn(async (key: string, member: string, val: number) => {
      const z = getZ(key);
      const next = (z.get(member) ?? 0) + val;
      z.set(member, next);
      return next;
    }),
    zScore: vi.fn(async (key: string, member: string) => {
      const z = zSets.get(key);
      return z?.has(member) ? z.get(member)! : undefined;
    }),
    zRank: vi.fn(async (key: string, member: string) => {
      const z = zSets.get(key);
      if (!z || !z.has(member)) return undefined;
      const sorted = [...z.entries()].sort((a, b) => a[1] - b[1]);
      return sorted.findIndex(([m]) => m === member);
    }),
    zCard: vi.fn(async (key: string) => zSets.get(key)?.size ?? 0),
    zRange: vi.fn(
      async (key: string, start: number, stop: number, opts?: { reverse?: boolean }) => {
        const z = zSets.get(key);
        if (!z) return [];
        const sorted = [...z.entries()]
          .sort((a, b) => (opts?.reverse ? b[1] - a[1] : a[1] - b[1]))
          .map(([member, score]) => ({ member, score }));
        const end = stop < 0 ? sorted.length + stop + 1 : stop + 1;
        return sorted.slice(start, end);
      }
    ),
  };

  return { kvStore, zSets, hashStore, mockRedis };
});

vi.mock('@devvit/web/server', () => ({
  context: {
    appName: 'atoz-1v1',
    subredditName: 'atoz_1v1_dev',
    postId: 't3_today_post',
  },
  reddit: {
    getSnoovatarUrl: vi.fn(async () => null),
  },
  redis: mockRedis,
  realtime: {
    send: vi.fn(async () => undefined),
  },
}));

import {
  REDIS_KEYS,
  backfillUserRecordsBoards,
  fetchBoard,
  getOrCreateProfile,
  incrementCupChampionWin,
  incrementHumanWinsBoards,
  updateSprintPbIfFaster,
} from '../src/server/core/redisStore';
import { getCupSummaryForInit } from '../src/server/core/cupEngine';
import { APP_VERSION } from '../src/shared/config';

describe('Fix 1: Challenge card buttons size & Daily Solo primary color', () => {
  it('defines .btn-card-cta (~25% bigger than .btn-sm, smaller than .btn-lg) and uses btn-primary on all challenge cards', () => {
    const css = fs.readFileSync(path.resolve(process.cwd(), 'src/client/index.css'), 'utf8');
    expect(css).toContain('.btn-card-cta');
    expect(css).toContain('height: 42px;');
    expect(css).toContain('padding: 0 18px;');
    expect(css).toContain('font-size: 14px;');

    const home = fs.readFileSync(path.resolve(process.cwd(), 'src/client/views/HomeView.tsx'), 'utf8');
    // Every challenge card side CTA uses btn-primary btn-card-cta (exact Daily Solo peach/orange token)
    const primaryCardMatches = home.match(/btn btn-primary btn-card-cta/g) ?? [];
    expect(primaryCardMatches.length).toBeGreaterThanOrEqual(7);
    expect(home).not.toMatch(/data-testid="(today-1v1-btn|play-twist-btn|play-troll-btn|today-cup-action-btn)"[\s\S]{0,60}btn-secondary/);
  });
});

describe('Fix 2: Twist / Troll / Cup Top 3 cards under More (centered empty state, single font, no bots)', () => {
  beforeEach(() => {
    kvStore.clear();
    zSets.clear();
    hashStore.clear();
  });

  it('uses uniform height, centered empty state, aligned 3-column single-font rows with ellipsis, and excludes bots in UI', () => {
    const home = fs.readFileSync(path.resolve(process.cwd(), 'src/client/views/HomeView.tsx'), 'utf8');
    expect(home).toContain('min-h-[132px]');
    expect(home).toContain('grid-cols-[1.5rem_minmax(0,1fr)_auto]');
    expect(home).toContain('min-w-0 truncate font-bold text-ink');
    expect(home).toContain('home-more-board-empty-');
    expect(home).toContain('home-more-board-you-');
    expect(home).not.toContain('[BOT]');
  });

  it('excludes bots from Cup Top 3 podium in cupEngine even when bots win the Cup', async () => {
    const dayKey = '2026-12-06';
    const lateUtc = Date.UTC(2026, 11, 6, 23, 30);
    const summary = await getCupSummaryForInit(dayKey, null, lateUtc);
    expect(summary.champion?.isBot).toBe(true);
    expect(summary.topPodium ?? []).toHaveLength(0);
  });
});

describe('Fix 3: Rankings > Records writes, reads, and backfill (Sprint PBs, Most Wins, Cup Wins)', () => {
  beforeEach(() => {
    kvStore.clear();
    zSets.clear();
    hashStore.clear();
  });

  it('writes and reads Sprint PBs, Most Wins (Today & Month), and Cup Wins boards', async () => {
    const userId = 't2_uzkay2525';
    const dayKey = '2026-12-06';
    const monthKey = '2026-12';
    await getOrCreateProfile({ userId, username: 'uzkay2525', snoovatarUrl: null });

    const pbRes = await updateSprintPbIfFaster(userId, 4120, false, Date.UTC(2026, 11, 6, 12, 0));
    expect(pbRes.isNewPb).toBe(true);
    expect(pbRes.pbMs).toBe(4120);

    await incrementHumanWinsBoards(userId, dayKey, monthKey);
    await incrementHumanWinsBoards(userId, dayKey, monthKey);
    await incrementCupChampionWin(userId, Date.UTC(2026, 11, 6, 13, 0));

    const sprintBoard = await fetchBoard('sprint', userId, dayKey, monthKey);
    expect(sprintBoard.rows).toHaveLength(1);
    expect(sprintBoard.rows[0]?.userId).toBe(userId);
    expect(sprintBoard.rows[0]?.score).toBe(4120);

    const winsToday = await fetchBoard('wins-today', userId, dayKey, monthKey);
    expect(winsToday.rows).toHaveLength(1);
    expect(winsToday.rows[0]?.score).toBe(2);

    const winsMonth = await fetchBoard('wins-month', userId, dayKey, monthKey);
    expect(winsMonth.rows).toHaveLength(1);
    expect(winsMonth.rows[0]?.score).toBe(2);

    const cupBoard = await fetchBoard('cup-wins', userId, dayKey, monthKey);
    expect(cupBoard.rows).toHaveLength(1);
    expect(cupBoard.rows[0]?.score).toBe(1);
  });

  it('backfills past profile records (solo/ranked/cup) into empty Records boards idempotently', async () => {
    const userId = 't2_uzkay2525';
    const dayKey = '2026-12-06';
    const monthKey = '2026-12';
    const nowMs = Date.UTC(2026, 11, 6, 14, 0);

    await getOrCreateProfile({ userId, username: 'uzkay2525', snoovatarUrl: null });
    // Simulate a player like u/uzkay2525 who already has Elo 1026, 2 ranked wins (3/5 placement),
    // a solo daily PB in modePbs, and 1 cupWin, while the Records zsets were previously empty.
    await mockRedis.hSet(REDIS_KEYS.profile(userId), {
      rating: '1026',
      rankedWins: '2',
      rankedLosses: '1',
      lastRankedAt: String(nowMs - 60_000),
      cupWins: '1',
      modePbs: JSON.stringify({
        'solo:classic-sprint': {
          key: 'solo:classic-sprint',
          label: 'Solo · Classic',
          timeMs: 3980,
          dayKey,
          atMs: nowMs - 120_000,
        },
      }),
      recentMatches: JSON.stringify([
        {
          id: 'm1',
          mode: 'ranked',
          ruleName: 'Ranked 1v1',
          result: 'win',
          timeMs: 4100,
          opponent: 'Bot Vex',
          dayKey,
          atMs: nowMs - 120_000,
        },
        {
          id: 'm2',
          mode: 'ranked',
          ruleName: 'Ranked 1v1',
          result: 'win',
          timeMs: 4050,
          opponent: 'Bot Kai',
          dayKey,
          atMs: nowMs - 60_000,
        },
      ]),
    });

    const first = await backfillUserRecordsBoards(userId, dayKey, monthKey, nowMs);
    expect(first.sprintBackfilled).toBe(true);
    expect(first.winsTodayBackfilled).toBe(true);
    expect(first.winsMonthBackfilled).toBe(true);
    expect(first.cupWinsBackfilled).toBe(true);

    // Repeating backfill is strictly idempotent (never double-counts)
    const second = await backfillUserRecordsBoards(userId, dayKey, monthKey, nowMs + 1000);
    expect(second.sprintBackfilled).toBe(false);
    expect(second.winsTodayBackfilled).toBe(false);
    expect(second.winsMonthBackfilled).toBe(false);
    expect(second.cupWinsBackfilled).toBe(false);

    const sprintBoard = await fetchBoard('sprint', userId, dayKey, monthKey);
    const winsToday = await fetchBoard('wins-today', userId, dayKey, monthKey);
    const winsMonth = await fetchBoard('wins-month', userId, dayKey, monthKey);
    const cupWins = await fetchBoard('cup-wins', userId, dayKey, monthKey);

    expect(sprintBoard.rows[0]?.score).toBe(3980);
    expect(winsToday.rows[0]?.score).toBe(2);
    expect(winsMonth.rows[0]?.score).toBe(2);
    expect(cupWins.rows[0]?.score).toBe(1);
  });

  it('wires APP_VERSION to 0.0.44 and credits human wins even vs Smart Bots in matchEngine', () => {
    expect(APP_VERSION).toBe('0.0.44');
    const matchEngineSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/server/core/matchEngine.ts'),
      'utf8'
    );
    expect(matchEngineSrc).not.toContain('if (!hasBot) {\n    await incrementHumanWinsBoards');
    expect(matchEngineSrc).toContain('!winnerParticipant.isBot && !match.unrankedBotFallback');

    const apiSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/server/routes/api.ts'),
      'utf8'
    );
    expect(apiSrc).toContain('const sprintCandidateMs =');
  });
});
