import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDuelChallengeByRuleId, getUtcDayKey } from '../src/shared/calendar';
import { getRuleById } from '../src/shared/rules';
import { describeValidationRejection, validateKeyLog } from '../src/shared/validation';
import type { KeyLogEntry } from '../src/shared/types';

// In-memory Redis mock matching @devvit/web/server redis API
const kvStore = new Map<string, string>();
const hashStore = new Map<string, Record<string, string>>();
const zsetStore = new Map<string, Map<string, number>>();

function getSortedEntries(key: string, reverse = false): Array<{ member: string; score: number }> {
  const z = zsetStore.get(key);
  if (!z) return [];
  return Array.from(z.entries())
    .map(([member, score]) => ({ member, score }))
    .sort((a, b) => (reverse ? b.score - a.score : a.score - b.score));
}

vi.mock('@devvit/web/server', () => ({
  context: {
    subredditName: 'atoz_1v1_dev',
    username: null,
    snoovatar: null,
  },
  reddit: {
    getSnoovatarUrl: vi.fn().mockResolvedValue(null),
  },
  redis: {
    get: vi.fn(async (key: string) => kvStore.get(key)),
    set: vi.fn(async (key: string, val: string) => {
      kvStore.set(key, val);
      return 'OK';
    }),
    del: vi.fn(async (key: string) => {
      kvStore.delete(key);
      hashStore.delete(key);
      zsetStore.delete(key);
      return 1;
    }),
    expire: vi.fn(async () => 1),
    incrBy: vi.fn(async (key: string, amount: number) => {
      const cur = Number.parseInt(kvStore.get(key) ?? '0', 10) || 0;
      const next = cur + amount;
      kvStore.set(key, String(next));
      return next;
    }),
    hGetAll: vi.fn(async (key: string) => ({ ...(hashStore.get(key) ?? {}) })),
    hGet: vi.fn(async (key: string, field: string) => hashStore.get(key)?.[field]),
    hSet: vi.fn(async (key: string, fields: Record<string, string>) => {
      hashStore.set(key, { ...(hashStore.get(key) ?? {}), ...fields });
      return Object.keys(fields).length;
    }),
    zAdd: vi.fn(async (key: string, entry: { member: string; score: number }) => {
      let z = zsetStore.get(key);
      if (!z) {
        z = new Map();
        zsetStore.set(key, z);
      }
      z.set(entry.member, entry.score);
      return 1;
    }),
    zScore: vi.fn(async (key: string, member: string) => zsetStore.get(key)?.get(member)),
    zCard: vi.fn(async (key: string) => zsetStore.get(key)?.size ?? 0),
    zRank: vi.fn(async (key: string, member: string) => {
      const sorted = getSortedEntries(key, false);
      const idx = sorted.findIndex((e) => e.member === member);
      return idx >= 0 ? idx : undefined;
    }),
    zRange: vi.fn(
      async (
        key: string,
        start: number,
        stop: number,
        opts?: { by?: string; reverse?: boolean }
      ) => {
        const sorted = getSortedEntries(key, Boolean(opts?.reverse));
        return sorted.slice(start, stop + 1);
      }
    ),
  },
}));

describe('v0.0.32 Live Leaderboard Fix & Bo7 Mixed preservation', () => {
  beforeEach(() => {
    kvStore.clear();
    hashStore.clear();
    zsetStore.clear();
  });

  it('faster time from a second user moves to #1, and slower retry never overwrites a better time', async () => {
    const { fetchBoard, recordSoloDailyBoardEntry, REDIS_KEYS } = await import(
      '../src/server/core/redisStore'
    );
    const dayKey = '2026-12-03';
    hashStore.set(REDIS_KEYS.profile('t2_acctA'), { username: 'uzkay2525', rating: '1300' });
    hashStore.set(REDIS_KEYS.profile('t2_acctB'), { username: 'SuccessFlashy1', rating: '1150' });

    const t0 = Date.UTC(2026, 11, 3, 10, 0, 0);
    // Account A finishes in 6.314s -> #1
    const rA = await recordSoloDailyBoardEntry({
      userId: 't2_acctA',
      dayKey,
      timeMs: 6314,
      unverified: false,
      nowMs: t0,
    });
    expect(rA.rank).toBe(1);
    expect(rA.isFirstFinish).toBe(true);

    // Account B first run finishes in 7.515s -> #2
    const rB1 = await recordSoloDailyBoardEntry({
      userId: 't2_acctB',
      dayKey,
      timeMs: 7515,
      unverified: false,
      nowMs: t0 + 10_000,
    });
    expect(rB1.rank).toBe(2);

    // Account B slower retry (8.100s) MUST NOT overwrite 7.515s
    const rBSlower = await recordSoloDailyBoardEntry({
      userId: 't2_acctB',
      dayKey,
      timeMs: 8100,
      unverified: false,
      nowMs: t0 + 20_000,
    });
    expect(rBSlower.recorded).toBe(false);
    expect(rBSlower.improved).toBe(false);
    expect(rBSlower.bestTimeMs).toBe(7515);
    expect(rBSlower.rank).toBe(2);

    // Account B faster retry (5.920s) MUST overwrite 7.515s and move Account B to #1!
    const rBFaster = await recordSoloDailyBoardEntry({
      userId: 't2_acctB',
      dayKey,
      timeMs: 5920,
      unverified: false,
      nowMs: t0 + 30_000,
    });
    expect(rBFaster.recorded).toBe(true);
    expect(rBFaster.improved).toBe(true);
    expect(rBFaster.isFirstFinish).toBe(false);
    expect(rBFaster.bestTimeMs).toBe(5920);
    expect(rBFaster.rank).toBe(1);

    const board = await fetchBoard('today-solo', 't2_acctB', dayKey, '2026-12');
    expect(board.rows.map((r) => [r.rank, r.username, r.displayValue])).toEqual([
      [1, 'SuccessFlashy1', '5.920s'],
      [2, 'uzkay2525', '6.314s'],
    ]);
  });

  it('breaks exact millisecond ties by earlier submission and never overwrites a tie from the same user', async () => {
    const { fetchBoard, recordSoloDailyBoardEntry, REDIS_KEYS } = await import(
      '../src/server/core/redisStore'
    );
    const dayKey = '2026-12-03';
    hashStore.set(REDIS_KEYS.profile('t2_early'), { username: 'early_bird', rating: '1200' });
    hashStore.set(REDIS_KEYS.profile('t2_late'), { username: 'late_comer', rating: '1200' });

    const t1 = Date.UTC(2026, 11, 3, 12, 0, 0);
    const t2 = t1 + 5_000;
    await recordSoloDailyBoardEntry({
      userId: 't2_early',
      dayKey,
      timeMs: 6000,
      unverified: false,
      nowMs: t1,
    });
    await recordSoloDailyBoardEntry({
      userId: 't2_late',
      dayKey,
      timeMs: 6000,
      unverified: false,
      nowMs: t2,
    });
    // Exact tie retry from same user does not overwrite
    const sameTie = await recordSoloDailyBoardEntry({
      userId: 't2_early',
      dayKey,
      timeMs: 6000,
      unverified: false,
      nowMs: t2 + 1000,
    });
    expect(sameTie.recorded).toBe(false);

    const board = await fetchBoard('today-solo', null, dayKey, '2026-12');
    expect(board.rows.map((r) => [r.rank, r.username, r.displayValue])).toEqual([
      [1, 'early_bird', '6.000s'],
      [2, 'late_comer', '6.000s'],
    ]);
  });

  it('isolates UTC dayKey boards cleanly across 23:59 UTC and 00:01 UTC', async () => {
    const { fetchBoard, recordSoloDailyBoardEntry, REDIS_KEYS } = await import(
      '../src/server/core/redisStore'
    );
    const beforeMidnight = Date.UTC(2026, 11, 3, 23, 59, 30);
    const afterMidnight = Date.UTC(2026, 11, 4, 0, 1, 0);

    const keyBefore = getUtcDayKey(beforeMidnight, null);
    const keyAfter = getUtcDayKey(afterMidnight, null);
    expect(keyBefore).toBe('2026-12-03');
    expect(keyAfter).toBe('2026-12-04');

    hashStore.set(REDIS_KEYS.profile('t2_night'), { username: 'night_owl', rating: '1200' });
    hashStore.set(REDIS_KEYS.profile('t2_morning'), { username: 'early_riser', rating: '1200' });

    await recordSoloDailyBoardEntry({
      userId: 't2_night',
      dayKey: keyBefore,
      timeMs: 5500,
      unverified: false,
      nowMs: beforeMidnight,
    });
    await recordSoloDailyBoardEntry({
      userId: 't2_morning',
      dayKey: keyAfter,
      timeMs: 6200,
      unverified: false,
      nowMs: afterMidnight,
    });

    const boardDec3 = await fetchBoard('today-solo', null, keyBefore, '2026-12');
    const boardDec4 = await fetchBoard('today-solo', null, keyAfter, '2026-12');
    expect(boardDec3.rows.map((r) => r.username)).toEqual(['night_owl']);
    expect(boardDec4.rows.map((r) => r.username)).toEqual(['early_riser']);
  });

  it('allows ~6s Typo Tax runs with fast (<250ms) typo recovery when mistakeStunMs=0 while still enforcing 250ms stun on normal modes', () => {
    const keyLog: KeyLogEntry[] = [];
    let t = 200;
    for (let i = 0; i < 26; i++) {
      if (i === 10) {
        // Typo at letter 10, recovered 80ms later (no stun in Typo Tax)
        keyLog.push([10, t, false]);
        t += 80;
      }
      keyLog.push([i, t, true]);
      t += 220;
    }
    const totalMs = keyLog[keyLog.length - 1]![1]; // ~5780ms (~6s)
    expect(totalMs).toBeGreaterThan(5000);
    expect(totalMs).toBeLessThan(6500);

    // Typo Tax (mistakeStunMs: 0) -> ACCEPTED
    const typoTaxRes = validateKeyLog({
      keyLog,
      expectedLength: 26,
      startedAtMs: 1_000_000,
      serverNowMs: 1_000_000 + totalMs + 100,
      falseStarted: false,
      mistakeStunMs: 0,
    });
    expect(typoTaxRes.valid).toBe(true);
    if (typoTaxRes.valid) {
      expect(typoTaxRes.flaggedUnverified).toBe(false);
      expect(typoTaxRes.mistakesInLog).toBe(1);
    }

    // Standard mode (default mistakeStunMs: 250) -> STILL REJECTED with clear explanation
    const standardRes = validateKeyLog({
      keyLog,
      expectedLength: 26,
      startedAtMs: 1_000_000,
      serverNowMs: 1_000_000 + totalMs + 100,
      falseStarted: false,
    });
    expect(standardRes).toEqual({ valid: false, reason: 'missing-stun-delay' });
    expect(describeValidationRejection('missing-stun-delay')).toContain('stun cooldown');
    expect(describeValidationRejection('too-fast')).toContain('1.5s');
  });

  it('keeps duel:bo7-mixed as changesTyping=false so it stays Best of 7', () => {
    const bo7Rule = getRuleById('duel:bo7-mixed');
    expect(bo7Rule).toBeDefined();
    expect(bo7Rule!.changesTyping).toBe(false);
    expect(bo7Rule!.seriesFormat).toBe(7);

    const duelSpec = getDuelChallengeByRuleId('duel:bo7-mixed');
    expect(duelSpec.seriesFormat).toBe(7);
  });

  it('verifies feed card and in-game client refresh live on submit, visibilitychange, focus, and 30s timer', () => {
    const splashSrc = readFileSync(resolve(__dirname, '..', 'src', 'client', 'splash.tsx'), 'utf8');
    expect(splashSrc).toContain("document.addEventListener('visibilitychange'");
    expect(splashSrc).toContain("window.addEventListener('focus'");
    expect(splashSrc).toContain('30_000');
    expect(splashSrc).toContain("cache: 'no-store'");

    const gameSrc = readFileSync(resolve(__dirname, '..', 'src', 'client', 'game.tsx'), 'utf8');
    expect(gameSrc).toContain('data.updatedBoard');
    expect(gameSrc).toContain("document.addEventListener('visibilitychange'");
    expect(gameSrc).toContain('30_000');
  });
});
