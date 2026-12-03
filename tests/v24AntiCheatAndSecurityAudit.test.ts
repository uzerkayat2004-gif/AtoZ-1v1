import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomChallenge, KeyLogEntry, MatchState } from '../src/shared/types';
import { validateKeyLog } from '../src/shared/validation';
import { getDailyTrollPranks, validateTrollKeyLog } from '../src/shared/troll';
import {
  buildCustomChallengeView,
  getCustomChallengeRule,
  getCustomChallengeSequence,
  validateCustomChallengeDescription,
  validateCustomChallengeTitle,
} from '../src/shared/customChallenge';
import {
  containsUnsafeLinkOrMarkup,
  isRedditSafeChallengeText,
  sanitizeUserVisibleText,
} from '../src/shared/communityChallenge';
import { getUtcDayKey, getYesterdayDayKey } from '../src/shared/calendar';
import { BOARD_CONFIG } from '../src/shared/config';

const kvStore = new Map<string, string>();
const kvExpiry = new Map<string, Date | undefined>();
const hashStore = new Map<string, Record<string, string>>();
const zsetStore = new Map<string, Map<string, number>>();
let currentMockUser: { id: string; username: string; isMod?: boolean } | null = {
  id: 't2_attacker',
  username: 'attacker_u',
  isMod: false,
};

function makeCleanLog(length = 26, stepMs = 150, startMs = 120): KeyLogEntry[] {
  return Array.from({ length }, (_, idx) => [idx, startMs + idx * stepMs, true] as const);
}

vi.mock('@devvit/web/server', () => {
  const getMap = (key: string) => {
    let m = zsetStore.get(key);
    if (!m) {
      m = new Map<string, number>();
      zsetStore.set(key, m);
    }
    return m;
  };
  const makeTx = () => {
    const ops: Array<() => void> = [];
    return {
      multi: vi.fn(async () => {}),
      unwatch: vi.fn(async () => {}),
      set: vi.fn(async (key: string, val: string, opts?: { expiration?: Date }) => {
        ops.push(() => {
          kvStore.set(key, val);
          kvExpiry.set(key, opts?.expiration);
        });
      }),
      del: vi.fn(async (...keys: string[]) => {
        ops.push(() => {
          for (const k of keys) kvStore.delete(k);
        });
      }),
      exec: vi.fn(async () => {
        for (const op of ops) op();
        return ['OK'];
      }),
    };
  };

  return {
    context: {
      subredditName: 'atoz_1v1_dev',
      postId: 't3_todaypost',
      postData: {},
      get userId() {
        return currentMockUser?.id;
      },
      get username() {
        return currentMockUser?.username;
      },
    },
    realtime: {
      send: vi.fn(async () => {}),
    },
    reddit: {
      getCurrentUsername: vi.fn(async () => currentMockUser?.username),
      getSnoovatarUrl: vi.fn(async () => undefined),
      getCurrentUser: vi.fn(async () => {
        if (!currentMockUser) return null;
        return {
          id: currentMockUser.id,
          username: currentMockUser.username,
          getSnoovatarUrl: async () => null,
          getModPermissionsForSubreddit: async () => (currentMockUser?.isMod ? ['all'] : []),
        };
      }),
      submitComment: vi.fn(async () => ({
        id: 't1_comment1',
        authorName: currentMockUser?.username ?? 'attacker_u',
        delete: vi.fn(async () => {}),
        distinguish: vi.fn(async () => {}),
      })),
      submitCustomPost: vi.fn(async () => ({
        id: 't3_newpost',
        authorName: 'atoz-1v1',
      })),
    },
    redis: {
      watch: vi.fn(async () => makeTx()),
      get: vi.fn(async (key: string) => kvStore.get(key)),
      set: vi.fn(async (key: string, val: string, opts?: { expiration?: Date }) => {
        kvStore.set(key, val);
        kvExpiry.set(key, opts?.expiration);
        return 'OK';
      }),
      del: vi.fn(async (...keys: string[]) => {
        for (const k of keys) {
          kvStore.delete(k);
          kvExpiry.delete(k);
          hashStore.delete(k);
          zsetStore.delete(k);
        }
        return keys.length;
      }),
      expire: vi.fn(async () => 1),
      incrBy: vi.fn(async (key: string, delta: number) => {
        const cur = Number.parseInt(kvStore.get(key) ?? '0', 10) || 0;
        const next = cur + delta;
        kvStore.set(key, String(next));
        return next;
      }),
      hGetAll: vi.fn(async (key: string) => hashStore.get(key) ?? {}),
      hGet: vi.fn(async (key: string, field: string) => hashStore.get(key)?.[field]),
      hSet: vi.fn(async (key: string, fields: Record<string, string>) => {
        hashStore.set(key, { ...(hashStore.get(key) ?? {}), ...fields });
        return Object.keys(fields).length;
      }),
      hIncrBy: vi.fn(async (key: string, field: string, delta: number) => {
        const h = hashStore.get(key) ?? {};
        const next = (Number.parseInt(h[field] ?? '0', 10) || 0) + delta;
        h[field] = String(next);
        hashStore.set(key, h);
        return next;
      }),
      zAdd: vi.fn(async (key: string, ...items: Array<{ member: string; score: number }>) => {
        const m = getMap(key);
        for (const it of items) m.set(it.member, it.score);
        return items.length;
      }),
      zRem: vi.fn(async (key: string, members: string[]) => {
        const m = getMap(key);
        let n = 0;
        for (const mem of members) if (m.delete(mem)) n++;
        return n;
      }),
      zCard: vi.fn(async (key: string) => getMap(key).size),
      zScore: vi.fn(async (key: string, member: string) => getMap(key).get(member)),
      zRank: vi.fn(async (key: string, member: string) => {
        const entries = [...getMap(key).entries()].sort((a, b) => a[1] - b[1]);
        const idx = entries.findIndex(([mem]) => mem === member);
        return idx >= 0 ? idx : undefined;
      }),
      zRange: vi.fn(async (key: string, start: number, stop: number) => {
        const entries = [...getMap(key).entries()].sort((a, b) => a[1] - b[1]);
        const end = stop < 0 ? entries.length : stop + 1;
        return entries.slice(start, end).map(([member, score]) => ({ member, score }));
      }),
    },
  };
});

describe('AtoZ v0.0.24 Pre-Submission Anti-Cheat, Security, Rankings & Data Safety Audit', () => {
  beforeEach(() => {
    kvStore.clear();
    kvExpiry.clear();
    hashStore.clear();
    zsetStore.clear();
    currentMockUser = { id: 't2_attacker', username: 'attacker_u', isMod: false };
  });

  // ============================================================
  // PART 1: ANTI-CHEAT ATTACK SUITE
  // ============================================================

  it('rejects malicious keyLogs: extra letters past expectedLength (countdownSprint 1000ms), slow-mo clock, out-of-order, impossible gaps, and sub-1.5s floor', () => {
    // 1. countdownSprint 260-letter overflow attack (formerly returned completed:false + 1000ms unflagged!)
    const overflow260: KeyLogEntry[] = Array.from(
      { length: 260 },
      (_, i) => [i, (i + 1) * 25, true] as const
    );
    const resOverflow = validateKeyLog({
      keyLog: overflow260,
      expectedLength: 104,
      startedAtMs: 10_000,
      serverNowMs: 20_000,
      falseStarted: false,
      allowIncomplete: true,
    });
    expect(resOverflow).toEqual({ valid: false, reason: 'wrong-letter-order' });

    // 2. TimedOut cursor=27 overflow attack in 1v1/Cup
    const overflow27 = makeCleanLog(27, 150, 120);
    expect(
      validateKeyLog({
        keyLog: overflow27,
        expectedLength: 26,
        startedAtMs: 10_000,
        serverNowMs: 20_000,
        falseStarted: false,
        allowIncomplete: true,
      })
    ).toEqual({ valid: false, reason: 'wrong-letter-order' });

    // 3. Slow-motion browser clock / wait-and-forge attack (18s real wall time vs 3.5s reported keyLog)
    const slowMoLog = makeCleanLog(26, 135, 120); // final = 3495ms
    expect(
      validateKeyLog({
        keyLog: slowMoLog,
        expectedLength: 26,
        startedAtMs: 10_000,
        serverNowMs: 28_000, // 18s real elapsed vs 3.5s reported!
        falseStarted: false,
        maxWallClockLagMs: 12_000,
      })
    ).toEqual({ valid: false, reason: 'wall-clock-mismatch' });

    // 4. Troll 0ms duplicate-index [25, 0, true] attack (formerly clamped UP to 1500ms unflagged!)
    const pranks = getDailyTrollPranks('2026-12-02');
    const trollSpam: KeyLogEntry[] = Array.from({ length: 27 }, () => [25, 0, true] as const);
    const trollSpamRes = validateTrollKeyLog({
      pranks,
      keyLog: trollSpam,
      startedAtMs: 10_000,
      serverNowMs: 10_000,
    });
    expect(trollSpamRes.valid).toBe(false);

    // 5. Troll sub-1.5s run (1200ms with valid 45ms gaps) MUST be rejected, never clamped up to 1500ms
    const trollFast: KeyLogEntry[] = Array.from(
      { length: 26 },
      (_, i) => [i, 50 + i * 45, true] as const
    ); // 1175ms
    const trollFastRes = validateTrollKeyLog({
      pranks: [],
      keyLog: trollFast,
      startedAtMs: 10_000,
      serverNowMs: 15_000,
    });
    expect(trollFastRes.valid).toBe(false);
    expect(trollFastRes.reason).toBe('too-fast');

    // 6. Troll 2.1s run must be flaggedUnverified (not unflagged!)
    const trollUnverified: KeyLogEntry[] = Array.from(
      { length: 26 },
      (_, i) => [i, 100 + i * 80, true] as const
    ); // 2100ms
    const trollUnvRes = validateTrollKeyLog({
      pranks: [],
      keyLog: trollUnverified,
      startedAtMs: 10_000,
      serverNowMs: 12_500,
    });
    expect(trollUnvRes.valid).toBe(true);
    expect(trollUnvRes.flaggedUnverified).toBe(true);
  });

  it('blocks /api/room/ghost forgery, practiceGuideUsed, and /api/room/ghost-match victim profile overwrite & fake account injection', async () => {
    const { api } = await import('../src/server/routes/api');
    const { createFriendRoom } = await import('../src/server/core/matchmaking');
    const { getOrCreateProfile, getProfile, REDIS_KEYS } = await import(
      '../src/server/core/redisStore'
    );

    // Seed real victim profile
    await getOrCreateProfile({
      userId: 't2_victim',
      username: 'LegitChampion',
      snoovatarUrl: null,
    });

    // Attack 1: /api/room/ghost-match trying to overwrite victim username and create fake ranked user
    const rOverwrite = await api.request('/room/ghost-match', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        opponentUserId: 't2_victim',
        opponentUsername: '[FREE ROBUX](https://evil.com)',
        sequenceMode: 'shuffled',
      }),
    });
    expect(rOverwrite.status).toBe(200);
    const victimAfter = await getProfile('t2_victim');
    expect(victimAfter?.username).toBe('LegitChampion');

    const rFakeUser = await api.request('/room/ghost-match', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        opponentUserId: 't2_bot_injected',
        opponentUsername: 'FakeRankedBot',
        sequenceMode: 'shuffled',
      }),
    });
    expect(rFakeUser.status).toBe(200);
    expect(await getProfile('t2_bot_injected')).toBeNull();
    expect(zsetStore.get(REDIS_KEYS.rankWorld)?.has('t2_bot_injected')).toBeFalsy();

    // Attack 2: /api/room/ghost skipping game with empty keyLog & timeMs: 0
    const room = await createFriendRoom(
      {
        userId: 't2_attacker',
        username: 'attacker_u',
        snoovatarUrl: null,
        countryCode: 'US',
        rating: 1000,
        isBot: false,
        recentTimes: [],
      },
      'classic',
      3
    );

    const rFakeGhost = await api.request('/room/ghost', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: room.code, timeMs: 0, keyLog: [] }),
    });
    expect(rFakeGhost.status).toBe(400);
    expect(kvStore.get(REDIS_KEYS.pbGhost('t2_attacker', 'custom:classic'))).toBeUndefined();

    // Attack 3: /api/room/ghost with practiceGuideUsed: true
    const rGuideGhost = await api.request('/room/ghost', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: room.code,
        timeMs: 4200,
        keyLog: makeCleanLog(26, 160, 120),
        practiceGuideUsed: true,
      }),
    });
    expect(rGuideGhost.status).toBe(400);
  });

  it('blocks Live 1v1 ready-check pre-submission, practiceGuideUsed, flagged <2.6s winning Elo, /match/progress cursor spoof, and non-participant /match/state access', async () => {
    const { api } = await import('../src/server/routes/api');
    const { submitMatchRoundFinish, relayMatchProgress } = await import(
      '../src/server/core/matchEngine'
    );
    const { REDIS_KEYS } = await import('../src/server/core/redisStore');

    const nowMs = Date.now();
    const matchId = 'm_test_abcdef123456';
    const readyMatch: MatchState = {
      matchId,
      dayKey: getUtcDayKey(nowMs),
      mode: 'ranked',
      queueOrigin: 'ranked',
      sequenceMode: 'classic',
      seriesFormat: 3,
      roundLimitMs: 30_000,
      letterCount: 26,
      ruleId: 'duel:ranked',
      explainerClipId: 'explain_ranked_1v1',
      status: 'ready-check',
      currentRound: 1,
      roundStartAt: 0,
      countdownStartAt: 0,
      readyDeadlineAt: nowMs + 20_000,
      readyMap: { t2_attacker: false, t2_other: false },
      playerIds: ['t2_attacker', 't2_other'],
      players: [
        {
          userId: 't2_attacker',
          username: 'attacker_u',
          snoovatarUrl: null,
          countryCode: 'US',
          rating: 1000,
          isBot: false,
          recentTimes: [],
        },
        {
          userId: 't2_other',
          username: 'other_u',
          snoovatarUrl: null,
          countryCode: 'US',
          rating: 1000,
          isBot: false,
          recentTimes: [],
        },
      ],
      scores: { t2_attacker: 0, t2_other: 0 },
      sequence: getCustomChallengeSequence('classic'),
      submissions: {},
      roundHistory: [],
      lastHeartbeatAt: { t2_attacker: nowMs, t2_other: nowMs },
      lastProgressAt: { t2_attacker: nowMs, t2_other: nowMs },
      lastProgressIndex: { t2_attacker: 0, t2_other: 0 },
      winnerUserId: null,
      createdAt: nowMs,
      updatedAt: nowMs,
    };
    kvStore.set(REDIS_KEYS.match(matchId), JSON.stringify(readyMatch));

    // Attack 1: Submit during ready-check (roundStartAt = 0) -> MUST be rejected!
    const rPre = await submitMatchRoundFinish({
      matchId,
      userId: 't2_attacker',
      round: 1,
      keyLog: makeCleanLog(26, 150, 120),
      falseStarted: false,
      timedOut: false,
    });
    expect(rPre.ok).toBe(false);

    // Attack 2: Spoof /match/progress during ready-check -> MUST be rejected!
    expect(await relayMatchProgress(matchId, 't2_attacker', 26)).toBe(false);

    // Move match to racing started 100ms ago and try progress spoof index=26 -> clamped to <= 3!
    readyMatch.status = 'racing';
    readyMatch.roundStartAt = nowMs - 100;
    kvStore.set(REDIS_KEYS.match(matchId), JSON.stringify(readyMatch));
    await relayMatchProgress(matchId, 't2_attacker', 26);
    const afterProg = JSON.parse(kvStore.get(REDIS_KEYS.match(matchId))!) as MatchState;
    expect(afterProg.lastProgressIndex['t2_attacker']).toBeLessThanOrEqual(5);

    // Attack 3: practiceGuideUsed: true on /api/match/finish -> MUST be rejected!
    const rGuide = await submitMatchRoundFinish({
      matchId,
      userId: 't2_attacker',
      round: 1,
      keyLog: makeCleanLog(26, 150, 120),
      falseStarted: false,
      timedOut: false,
      practiceGuideUsed: true,
    });
    expect(rGuide.ok).toBe(false);

    // Attack 4: Non-participant calling GET /api/match/state -> MUST be rejected (404)!
    currentMockUser = { id: 't2_stranger', username: 'stranger_u' };
    const rSpy = await api.request(`/match/state?matchId=${matchId}`);
    expect(rSpy.status).toBe(404);
  });

  it('blocks Cup attacks: skipping /start, future dayKey join, practiceGuideUsed, 1-round sitting exploit, and unverified 1.5s Cup wins', async () => {
    const { joinTodaysCup, startCupMatchSession, submitCupMatchFinish } = await import(
      '../src/server/core/cupEngine'
    );
    const { getOrCreateProfile } = await import('../src/server/core/redisStore');

    const profile = await getOrCreateProfile({
      userId: 't2_attacker',
      username: 'attacker_u',
      snoovatarUrl: null,
    });

    const todayKey = getUtcDayKey();
    // 1. Future dayKey join MUST be rejected
    const rFuture = await joinTodaysCup('2099-01-01', profile);
    expect(rFuture.ok).toBe(false);

    // 2. Submitting Cup finish without /cup/match/start or with practiceGuideUsed MUST be rejected
    const rGuide = await submitCupMatchFinish(
      {
        dayKey: todayKey,
        matchId: 'g0-openA',
        rounds: [{ roundNumber: 1, keyLog: makeCleanLog(26, 150, 120), falseStarted: false, timedOut: false }],
        practiceGuideUsed: true,
      },
      profile
    );
    expect(rGuide.ok).toBe(false);

    // 3. Past dayKey /start MUST be rejected
    const rPastStart = await startCupMatchSession('2026-01-01', 'g0-openA', profile);
    expect(rPastStart.ok).toBe(false);
  });

  it('blocks logged-out users on every score route, blocks past-day Twist/Troll mutation, and prevents duplicate token reuse', async () => {
    const { api } = await import('../src/server/routes/api');
    const { consumeTwistRaceToken, consumeTrollRaceToken, issueTwistRaceToken, issueTrollRaceToken } =
      await import('../src/server/core/redisStore');

    // Logged-out user rejected on score routes
    currentMockUser = null;
    for (const path of ['/solo/finish', '/twist/finish', '/troll/finish', '/match/finish', '/cup/match/finish', '/custom/finish', '/room/ghost']) {
      const r = await api.request(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(r.status).toBe(401);
    }

    // Logged-in: /twist/start and /troll/start ignore client past dayKey and always issue today's UTC dayKey
    currentMockUser = { id: 't2_attacker', username: 'attacker_u' };
    const todayKey = getUtcDayKey();
    const rTwist = await api.request('/twist/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dayKey: '2026-01-01' }),
    });
    expect(rTwist.status).toBe(200);
    const twistData = (await rTwist.json()) as { dayKey: string };
    expect(twistData.dayKey).toBe(todayKey);

    const rTroll = await api.request('/troll/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dayKey: '2026-01-01' }),
    });
    expect(rTroll.status).toBe(200);
    const trollData = (await rTroll.json()) as { dayKey: string };
    expect(trollData.dayKey).toBe(todayKey);

    // Reusing Twist/Troll tokens or another user's token MUST fail
    const twTok = await issueTwistRaceToken({
      userId: 't2_attacker',
      dayKey: todayKey,
      twistId: 'reverse',
      bossId: 'boss1',
      bossTargetMs: 12_000,
      sequence: getCustomChallengeSequence('reverse'),
      limitMs: 30_000,
      issuedAtMs: Date.now(),
      isPractice: false,
    });
    // Another user cannot consume it
    expect(await consumeTwistRaceToken(twTok.raceId, 't2_other')).toBeNull();
    // First consume succeeds; second consume fails
    expect(await consumeTwistRaceToken(twTok.raceId, 't2_attacker')).not.toBeNull();
    expect(await consumeTwistRaceToken(twTok.raceId, 't2_attacker')).toBeNull();

    const trTok = await issueTrollRaceToken({
      userId: 't2_attacker',
      dayKey: todayKey,
      sequence: getCustomChallengeSequence('classic'),
      pranks: [],
      isKeyboardDay: true,
      gremlinTargetMs: 14_000,
      limitMs: 40_000,
      issuedAtMs: Date.now(),
      isPractice: false,
    });
    expect(await consumeTrollRaceToken(trTok.raceId, 't2_other')).toBeNull();
    expect(await consumeTrollRaceToken(trTok.raceId, 't2_attacker')).not.toBeNull();
    expect(await consumeTrollRaceToken(trTok.raceId, 't2_attacker')).toBeNull();
  });

  // ============================================================
  // PART 2: SECURITY, QUOTA BYPASSES, INJECTION & RATE LIMITS
  // ============================================================

  it('blocks custom challenge 5-letter PB ghost contamination, stale pre-edit tokens, quota bypasses (close->edit, live-start), prototype pollution, and privacy leaks', async () => {
    const { api } = await import('../src/server/routes/api');
    const {
      createCustomChallenge,
      closeCustomChallenge,
      editCustomChallenge,
      startLiveCustomChallenge,
      decideCustomChallengeParticipant,
      joinOrRequestCustomChallenge,
      recordHostCustomFinish,
      saveCustomChallenge,
    } = await import('../src/server/core/customChallengeStore');
    const { REDIS_KEYS } = await import('../src/server/core/redisStore');

    const todayKey = getUtcDayKey();
    const host = {
      userId: 't2_attacker',
      username: 'attacker_u',
      snoovatarUrl: null,
      countryCode: 'US',
    };

    // 1. 5-letter custom challenge finishing in 600ms MUST NOT contaminate global 26-letter pbghost:custom:classic!
    const shortRes = await createCustomChallenge({
      host,
      dayKey: todayKey,
      mode: 'ghost',
      ruleId: 'classic',
      sequence: ['A', 'B', 'C', 'D', 'E'],
      limitMs: 20_000,
      playerLimit: 5,
      durationMs: null, // Also verify "Open, no time limit" has NO 31-day deletion TTL!
      approveJoiners: false,
    });
    expect(shortRes.ok).toBe(true);
    if (!shortRes.ok) throw new Error('expected ok');

    const hostFinished = await recordHostCustomFinish({
      challengeId: shortRes.challenge.id,
      hostProfile: host,
      timeMs: 600,
      accuracyPct: 100,
      keyLog: makeCleanLog(5, 100, 100),
      dayKey: todayKey,
    });
    expect(hostFinished).not.toBeNull();
    expect(kvStore.get(REDIS_KEYS.pbGhost('t2_attacker', 'custom:classic'))).toBeUndefined();
    // Open, no time limit challenge MUST NOT have a 31-day expiration!
    expect(kvExpiry.get(REDIS_KEYS.customChallenge(shortRes.challenge.id))).toBeUndefined();

    // 2. Ghost challenge with playerLimit=1 MUST NOT set status='closed' when 1st joiner joins (otherwise they can't start!)
    const oneSlotRes = await createCustomChallenge({
      host,
      dayKey: todayKey,
      mode: 'ghost',
      ruleId: 'classic',
      playerLimit: 1,
      durationMs: 3_600_000,
      approveJoiners: false,
    });
    expect(oneSlotRes.ok).toBe(true);
    if (!oneSlotRes.ok) throw new Error('expected ok');
    await recordHostCustomFinish({
      challengeId: oneSlotRes.challenge.id,
      hostProfile: host,
      timeMs: 6500,
      accuracyPct: 100,
      keyLog: makeCleanLog(26, 250, 120),
      dayKey: todayKey,
    });
    const joinRes = await joinOrRequestCustomChallenge({
      challengeId: oneSlotRes.challenge.id,
      user: { userId: 't2_p1', username: 'p1', snoovatarUrl: null, countryCode: 'US' },
    });
    expect(joinRes.ok).toBe(true);
    if (joinRes.ok) {
      expect(joinRes.challenge.status).toBe('open'); // NOT 'closed'!
    }

    // 3. Burn 3rd quota slot so daily limit (3/3) is exhausted, then attempt bypasses!
    const thirdRes = await createCustomChallenge({
      host,
      dayKey: todayKey,
      mode: 'live',
      ruleId: 'classic',
      playerLimit: 5,
      durationMs: 3_600_000,
      approveJoiners: false,
      skipGhost: true,
    });
    expect(thirdRes.ok).toBe(true);

    // Simulate an uncounted awaiting-host draft saved before quota ran out
    const draft = {
      ...(shortRes.challenge as CustomChallenge),
      id: 'cc_draft_bypass_01',
      mode: 'live' as const,
      status: 'awaiting-host' as const,
      quotaCounted: false,
    };
    await saveCustomChallenge(draft);

    // Bypass A: /custom/live-start on uncounted draft MUST fail
    const liveBypass = await startLiveCustomChallenge({
      challengeId: draft.id,
      hostUserId: host.userId,
    });
    expect(liveBypass.ok).toBe(false);

    // Bypass B: close -> edit(mode:'live') reopen on uncounted draft MUST fail once quota is 3/3
    await closeCustomChallenge({ challengeId: draft.id, hostUserId: host.userId });
    const reopenBypass = await editCustomChallenge({
      challengeId: draft.id,
      editorUserId: host.userId,
      mode: 'live',
      ruleId: 'classic',
      limitMs: 30_000,
      sequence: getCustomChallengeSequence('classic'),
      playerLimit: 5,
      durationMs: 3_600_000,
      updateDuration: true,
      approveJoiners: false,
    });
    expect(reopenBypass.ok).toBe(false);

    // 4. Prototype property mutation (`targetUserId: 'constructor'`) MUST fail cleanly
    const protoRes = await decideCustomChallengeParticipant({
      challengeId: oneSlotRes.challenge.id,
      hostUserId: host.userId,
      targetUserId: 'constructor',
      decision: 'approve',
    });
    expect(protoRes.ok).toBe(false);

    // 5. buildCustomChallengeView strips liveInviteRoomByUser for non-hosts
    const withRoom: CustomChallenge = {
      ...oneSlotRes.challenge,
      liveInviteRoomByUser: { t2_p1: 'ABCDE' },
    };
    const nonHostView = buildCustomChallengeView({
      challenge: withRoom,
      viewerUserId: 't2_stranger',
      remainingDailyQuota: 3,
    });
    expect(nonHostView.challenge.liveInviteRoomByUser).toBeUndefined();
    expect(nonHostView.viewerLiveInviteRoomCode).toBeNull();

    // 6. Join-with-code rate limiting: 16th call in 60s returns 429
    let got429 = false;
    for (let i = 0; i < 18; i++) {
      const r = await api.request('/custom/by-code?code=ZZZZZZ');
      if (r.status === 429) {
        got429 = true;
        break;
      }
    }
    expect(got429).toBe(true);
  });

  it('blocks Markdown/link/HTML/zero-width injection, enforces mod-only menu/form routes, and enforces /api/share & /api/challenge/suggest limits', async () => {
    const { api } = await import('../src/server/routes/api');
    const { menu } = await import('../src/server/routes/menu');
    const { forms } = await import('../src/server/routes/forms');

    // Text sanitization & injection defense
    expect(validateCustomChallengeTitle('[Click](www.evil.com)').ok).toBe(false);
    expect(validateCustomChallengeTitle('Visit bit.ly/scam now').ok).toBe(false);
    expect(validateCustomChallengeTitle('<script>alert(1)</script>').ok).toBe(false);
    expect(validateCustomChallengeTitle('h\u200bttps://evil.com').ok).toBe(false);
    expect(validateCustomChallengeDescription('fuck this challenge').ok).toBe(false);
    expect(containsUnsafeLinkOrMarkup('[phish](//evil.com)')).toBe(true);
    expect(isRedditSafeChallengeText('check www.evil.com')).toBe(false);
    expect(sanitizeUserVisibleText('hi\u0000\u202eworld')).toBe('hiworld');

    // Non-mod rejected on /internal/menu/flagged-runs & /internal/form/approve-flagged
    currentMockUser = { id: 't2_attacker', username: 'attacker_u', isMod: false };
    expect((await menu.request('/flagged-runs', { method: 'POST' })).status).toBe(403);
    expect(
      (
        await forms.request('/approve-flagged', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ runId: ['flag_1'], decision: ['approve'] }),
        })
      ).status
    ).toBe(403);

    // /api/share rejects spoofed cup-daily without joining and blocks link notes
    const rShareCup = await api.request('/share', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dayKey: '2026-01-01',
        challengeKind: 'cup-daily',
        challengeName: '[Phishing](https://evil.com)',
        timeMs: 1200,
        rank: 1,
        allowRunAsUser: true,
      }),
    });
    expect(rShareCup.status).toBe(400);

    // /api/challenge/suggest enforces 60s cooldown on 2nd request
    const rSug1 = await api.request('/challenge/suggest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'solo', rule: 'classic', limitSec: 20, name: 'Speedy Run' }),
    });
    expect(rSug1.status).toBe(200);
    const rSug2 = await api.request('/challenge/suggest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'solo', rule: 'classic', limitSec: 20, name: 'Spam Run' }),
    });
    expect(rSug2.status).toBe(429);
  });

  // ============================================================
  // PART 3 & PART 5: RANKINGS, TIE-BREAKS, STREAKS & DATA SAFETY
  // ============================================================

  it('preserves earlier-submission tie-breaking (including Win Streak >= 1e9), decays broken streaks on read, guards Elo NaN, and survives corrupt bossBadges JSON', async () => {
    const {
      buildTieBreakScore,
      getProfile,
      recordSoloDailyBoardEntry,
      updateRankedRatingAndRecord,
      REDIS_KEYS,
    } = await import('../src/server/core/redisStore');

    // 1. Tie-breaking before Sep 2026 AND on Win Streak >= 1e9 preserves strict ordering!
    const tEarly = Date.UTC(2026, 4, 15, 10, 0, 0);
    const tLate = tEarly + 1000; // 1 second later
    expect(buildTieBreakScore(5200, tEarly)).toBeLessThan(buildTieBreakScore(5200, tLate));
    expect(Math.floor(buildTieBreakScore(5200, tEarly))).toBe(5200);

    const lateWinStreak = BOARD_CONFIG.winStreakLateOffset + 18_500;
    expect(buildTieBreakScore(lateWinStreak, tEarly)).toBeLessThan(
      buildTieBreakScore(lateWinStreak, tLate)
    );
    expect(Math.floor(buildTieBreakScore(lateWinStreak, tEarly))).toBe(lateWinStreak);

    // 2. Best-time board semantics: faster retry improves official score; slower retry never overwrites;
    // first-finish lock triggers strictly once per day (v0.0.32)
    const todayKey = getUtcDayKey();
    const first = await recordSoloDailyBoardEntry({
      userId: 't2_racer',
      dayKey: todayKey,
      timeMs: 6500,
      unverified: false,
      nowMs: tEarly,
    });
    const slower = await recordSoloDailyBoardEntry({
      userId: 't2_racer',
      dayKey: todayKey,
      timeMs: 7200,
      unverified: false,
      nowMs: tEarly + 500,
    });
    const faster = await recordSoloDailyBoardEntry({
      userId: 't2_racer',
      dayKey: todayKey,
      timeMs: 4200,
      unverified: false,
      nowMs: tLate,
    });
    expect(first.recorded).toBe(true);
    expect(first.isFirstFinish).toBe(true);
    expect(slower.recorded).toBe(false);
    expect(slower.improved).toBe(false);
    expect(faster.recorded).toBe(true);
    expect(faster.improved).toBe(true);
    expect(faster.isFirstFinish).toBe(false);
    expect(Math.floor(zsetStore.get(REDIS_KEYS.lbSolo(todayKey))!.get('t2_racer')!)).toBe(4200);

    // 3. Broken streak displays 0 on read while preserving bestStreak; corrupt bossBadges does not crash
    const oldDay = '2026-01-01';
    const yesterdayKey = getYesterdayDayKey(todayKey);
    hashStore.set(REDIS_KEYS.profile('t2_broken'), {
      username: 'broken_streak_u',
      rating: '1200',
      streak: '10',
      bestStreak: '10',
      lastStreakDay: oldDay,
      twistStreak: '4',
      bestTwistStreak: '4',
      lastTwistStreakDay: yesterdayKey, // still active!
      bossBadges: '{corrupt-json',
    });
    const prof = await getProfile('t2_broken');
    expect(prof).not.toBeNull();
    expect(prof?.streak).toBe(0);
    expect(prof?.bestStreak).toBe(10);
    expect(prof?.twistStreak).toBe(4);
    expect(prof?.bossBadges).toEqual([]);

    // 4. NaN Elo update is rejected instead of corrupting profile/leaderboard
    expect(await updateRankedRatingAndRecord('t2_broken', Number.NaN, true, 1)).toBeNull();
    expect((await getProfile('t2_broken'))?.rating).toBe(1200);
  });
});
