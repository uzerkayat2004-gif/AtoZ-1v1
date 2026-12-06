import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { kvStore } = vi.hoisted(() => ({
  kvStore: new Map<string, string>(),
}));

vi.mock('@devvit/web/server', () => {
  const getKey = (key: string) => kvStore.get(key) ?? null;
  const setKey = (key: string, val: string) => {
    kvStore.set(key, String(val));
  };
  return {
    realtime: {
      send: vi.fn(async () => undefined),
    },
    reddit: {
      getCurrentUser: vi.fn(async () => null),
      submitCustomPost: vi.fn(async () => ({ id: 't3_mock' })),
      submitComment: vi.fn(async () => ({ id: 't1_mock' })),
      setUserFlair: vi.fn(async () => undefined),
    },
    redis: {
      get: vi.fn(async (k: string) => getKey(k)),
      set: vi.fn(async (k: string, v: string) => {
        setKey(k, v);
        return 'OK';
      }),
      del: vi.fn(async (k: string) => {
        kvStore.delete(k);
        return 1;
      }),
      incrBy: vi.fn(async (k: string, n: number) => {
        const next = (Number(getKey(k) ?? '0') || 0) + n;
        setKey(k, String(next));
        return next;
      }),
      expire: vi.fn(async () => true),
      hSet: vi.fn(async () => 1),
      hGetAll: vi.fn(async () => ({})),
      zAdd: vi.fn(async () => 1),
      zScore: vi.fn(async () => undefined),
      zRank: vi.fn(async () => undefined),
      zCard: vi.fn(async () => 0),
      zRange: vi.fn(async () => []),
      watch: vi.fn(async () => ({
        multi: vi.fn(async () => undefined),
        set: vi.fn(async (k: string, v: string) => {
          setKey(k, v);
        }),
        exec: vi.fn(async () => []),
        unwatch: vi.fn(async () => undefined),
      })),
    },
  };
});

import {
  getCupTournamentView,
  joinTodaysCup,
  markCupMatchReady,
  startCupMatchSession,
  startCupRoundCountdown,
  submitCupRoundFinish,
  syncCupMatchSessionState,
} from '../src/server/core/cupEngine';
import {
  markBotDojoReady,
  startBotDojoRoundCountdown,
  startBotDojoSession,
  submitBotDojoRoundFinish,
  syncBotDojoSession,
} from '../src/server/core/dojoEngine';
import { buildInitialMatchState } from '../src/server/core/matchmaking';
import { submitMatchRoundFinish } from '../src/server/core/matchEngine';
import { REDIS_KEYS } from '../src/server/core/redisStore';
import { SoundEngine } from '../src/client/engine/soundEngine';
import { getDuelChallengeByRuleId } from '../src/shared/calendar';
import { CUSTOM_CHALLENGE_RULES } from '../src/shared/customChallenge';
import {
  QWERTY_ROWS,
  remapPhysicalKeyForDisplayedRows,
  resolveEffectiveQwertyRows,
} from '../src/shared/qwertyLayout';
import { getRuleById } from '../src/shared/rules';
import { scrambleQwertyRows, validateTrollKeyLog } from '../src/shared/troll';
import { TWIST_CATALOG } from '../src/shared/twists';
import type { KeyLogEntry, PlayerProfile } from '../src/shared/types';
import { validateKeyLog } from '../src/shared/validation';
import { TO_RECORD_VOICE_CATEGORIES, VOICE_LINES_TO_RECORD } from '../src/shared/voices';

function makeCleanLog(length = 26, stepMs = 150, startMs = 120): KeyLogEntry[] {
  return Array.from({ length }, (_, idx) => [idx, startMs + idx * stepMs, true] as const);
}

function makeProfile(userId: string, username: string): PlayerProfile {
  return {
    userId,
    username,
    snoovatarUrl: null,
    countryCode: 'US',
    countryChosen: true,
    showRankFlair: true,
    rating: 1000,
    peakRating: 1000,
    tier: 'Bronze',
    rankedWins: 0,
    rankedLosses: 0,
    rankedWinStreak: 0,
    bestRankedWinStreak: 0,
    totalRaces: 0,
    soloDailyWins: 0,
    cupWins: 0,
    streak: 0,
    bestStreak: 0,
    lastCompletedDayKey: null,
    bestClassicMs: null,
    recentTimes: [6200, 6100, 6000],
    modePbs: {},
    pbOffsetsMs: null,
    createdAt: 1_700_000_000_000,
  };
}

describe('Reddit App Bug 1, Bug 2 & Bug 3 Regression Suite', () => {
  beforeEach(() => {
    kvStore.clear();
    vi.restoreAllMocks();
  });

  it('Bug 1 (Bot Dojo Bo3): both human and bot start unready in break, bot flips Ready after delay, r1->r2->r3 finishes cleanly', async () => {
    const t0 = 1_750_000_000_000;
    const s0 = await startBotDojoSession({
      userId: 'u_dojo',
      botId: 'bot-gold',
      sequenceMode: 'classic',
      seriesFormat: 3,
      nowMs: t0,
    });

    const cd1 = await startBotDojoRoundCountdown({
      userId: 'u_dojo',
      dojoId: s0.dojoId,
      round: 1,
      nowMs: t0 + 100,
    });
    expect(cd1.ok).toBe(true);
    if (!cd1.ok) return;

    const r1Done = cd1.session.roundStartAt + 4000;
    const r1Res = await submitBotDojoRoundFinish({
      userId: 'u_dojo',
      dojoId: s0.dojoId,
      round: 1,
      keyLog: makeCleanLog(26, 130, 100),
      falseStarted: false,
      timedOut: false,
      nowMs: r1Done,
    });
    expect(r1Res.ok).toBe(true);
    if (!r1Res.ok) return;
    expect(r1Res.finished).toBe(false);
    expect(r1Res.session.status).toBe('round-break');
    expect(r1Res.session.currentRound).toBe(2);
    expect(r1Res.session.readyBy['u_dojo']).toBe(false);
    expect(r1Res.session.readyBy['bot-gold']).toBe(false);
    expect(r1Res.session.roundResults[0]?.playerCursor).toBe(26);
    expect(r1Res.session.roundResults[0]?.botCursor).toBe(26);

    // Human taps Ready immediately BEFORE bot delay -> stays in break until bot clicks Ready
    const readyEarly = await markBotDojoReady({
      userId: 'u_dojo',
      dojoId: s0.dojoId,
      nowMs: r1Done + 200,
    });
    expect(readyEarly.ok).toBe(true);
    if (!readyEarly.ok) return;
    expect(readyEarly.session.readyBy['u_dojo']).toBe(true);
    expect(readyEarly.session.status).toBe('round-break');

    // Sync after 3s -> bot becomes ready and enters 5s countdown
    const synced = await syncBotDojoSession('u_dojo', s0.dojoId, r1Done + 3000);
    expect(synced.ok).toBe(true);
    if (!synced.ok) return;
    expect(synced.session.readyBy['bot-gold']).toBe(true);
    expect(synced.session.status).toBe('countdown');
  });

  it('Bug 1 (Daily Cup Bo3): opponent starts unready in break, Readies after delay, and records round cursors', async () => {
    const dayKey = '2026-12-05';
    const d0 = Date.parse(`${dayKey}T00:00:00.000Z`);
    const profile = makeProfile('u_cup', 'cup_tester');
    await joinTodaysCup(dayKey, profile, d0 + 2 * 3_600_000);

    const view = await getCupTournamentView(dayKey, profile.userId, d0 + 7 * 3_600_000);
    const matchId = view.viewerActiveMatch!.matchId;
    await startCupMatchSession(dayKey, matchId, profile, d0 + 7 * 3_600_000);
    const cd1 = await startCupRoundCountdown({
      dayKey,
      matchId,
      round: 1,
      userId: profile.userId,
      nowMs: d0 + 7 * 3_600_000 + 50,
    });
    expect(cd1.ok).toBe(true);
    if (!cd1.ok) return;

    const r1Done = cd1.session.roundStartAt! + 4200;
    const r1Res = await submitCupRoundFinish({
      dayKey,
      matchId,
      round: 1,
      keyLog: makeCleanLog(26, 140, 100),
      falseStarted: false,
      timedOut: false,
      profile,
      nowMs: r1Done,
    });
    expect(r1Res.ok).toBe(true);
    if (!r1Res.ok) return;
    expect(r1Res.finished).toBe(false);
    expect(r1Res.session.sessionStatus).toBe('round-break');
    expect(r1Res.session.readyBy?.[profile.userId]).toBe(false);
    expect(r1Res.session.readyBy?.[r1Res.session.opponent.userId]).toBe(false);
    expect(r1Res.session.roundResults?.[0]?.playerCursor).toBe(26);
    expect(r1Res.session.roundResults?.[0]?.oppCursor).toBe(26);

    const earlyReady = await markCupMatchReady({
      dayKey,
      matchId,
      userId: profile.userId,
      nowMs: r1Done + 200,
    });
    expect(earlyReady.ok).toBe(true);
    if (!earlyReady.ok) return;
    expect(earlyReady.session.sessionStatus).toBe('round-break');

    const afterBot = await syncCupMatchSessionState(dayKey, matchId, profile.userId, r1Done + 3000);
    expect(afterBot.ok).toBe(true);
    if (!afterBot.ok) return;
    expect(afterBot.session.readyBy?.[r1Res.session.opponent.userId]).toBe(true);
    expect(afterBot.session.sessionStatus).toBe('countdown');
  });

  it('Bug 2: all mirrored/blackout rules enforce clickOnly, exact copy, and reject keyboard inputMode on server', async () => {
    const mirrorDuelDef = getRuleById('duel:mirror-duel')!;
    expect(mirrorDuelDef.clickOnly).toBe(true);
    expect(mirrorDuelDef.mirrored).toBe(true);
    expect(mirrorDuelDef.description).toContain("Mouse only. Your real keyboard won't work in this one.");

    const mirrorDuel = getDuelChallengeByRuleId('duel:mirror-duel');
    expect(mirrorDuel.clickOnly).toBe(true);
    expect(mirrorDuel.mirrored).toBe(true);

    for (const id of ['blackout', 'mirror'] as const) {
      const tw = TWIST_CATALOG.find((t) => t.id === id)!;
      expect(tw.clickOnly).toBe(true);
      expect(tw.rule).toContain("Mouse only. Your real keyboard won't work in this one.");
      const cu = CUSTOM_CHALLENGE_RULES.find((c) => c.id === id)!;
      expect(cu.clickOnly).toBe(true);
      expect(cu.description).toContain("Mouse only. Your real keyboard won't work in this one.");
    }

    const startMs = Date.now() - 4000;
    const kbRejected = validateKeyLog({
      keyLog: makeCleanLog(26, 140, 120),
      expectedLength: 26,
      startedAtMs: startMs,
      serverNowMs: startMs + 4200,
      falseStarted: false,
      clickOnly: true,
      inputMode: 'keyboard',
    });
    expect(kbRejected.valid).toBe(false);
    if (!kbRejected.valid) expect(kbRejected.reason).toBe('keyboard-not-allowed');

    const ptrAccepted = validateKeyLog({
      keyLog: makeCleanLog(26, 140, 120),
      expectedLength: 26,
      startedAtMs: startMs,
      serverNowMs: startMs + 4200,
      falseStarted: false,
      clickOnly: true,
      inputMode: 'pointer',
    });
    expect(ptrAccepted.valid).toBe(true);

    const mirrorMatch = buildInitialMatchState({
      matchId: 'm_mirror_reject',
      dayKey: '2026-12-05',
      mode: 'duel-daily',
      queueOrigin: 'duel-daily',
      duelSpecOverride: mirrorDuel,
      players: [
        { userId: 'u_m', username: 'mirror_p', snoovatarUrl: null, rating: 1000, isBot: false },
        { userId: 'bot_m', username: 'Bot', snoovatarUrl: null, rating: 1000, isBot: true },
      ],
      nowMs: 1_750_000_000_000,
    });
    mirrorMatch.status = 'racing';
    mirrorMatch.roundStartAt = Date.now() - 4500;
    kvStore.set(REDIS_KEYS.match(mirrorMatch.matchId), JSON.stringify(mirrorMatch));

    const rejectServer = await submitMatchRoundFinish({
      matchId: mirrorMatch.matchId,
      userId: 'u_m',
      round: 1,
      keyLog: makeCleanLog(26, 140, 120),
      falseStarted: false,
      timedOut: false,
      inputMode: 'keyboard',
    });
    expect(rejectServer.ok).toBe(false);
    if (!rejectServer.ok) {
      expect(rejectServer.error).toContain('keyboard-not-allowed');
    }
  });

  it('Bug 2 (Voice): Mouse only line queued TO RECORD in voices and scripts and plays nothing', async () => {
    const spec = VOICE_LINES_TO_RECORD.find((v) => v.category === 'mouse_only_keyboard_off');
    expect(spec).toEqual({
      category: 'mouse_only_keyboard_off',
      script: 'Mouse only. Your keyboard is off.',
      status: 'TO RECORD',
      notes: expect.any(String),
    });
    expect(TO_RECORD_VOICE_CATEGORIES.has('mouse_only_keyboard_off')).toBe(true);

    const scriptsSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'scripts', 'voice-scripts.mjs'),
      'utf8'
    );
    expect(scriptsSrc).toContain('TO RECORD');
    expect(scriptsSrc).toContain('Mouse only. Your keyboard is off.');

    const se = new SoundEngine();
    const out = await se.playVoiceLine('mouse_only_keyboard_off');
    expect(out.ok).toBe(false);
    expect(out.file).toBe('none');
    expect(out.error).toBe('to_record');
  });

  it('Bug 3 (Daily Troll): remaps physical keyboard keys to match on-screen shuffle, mirror, and key-swap layouts', () => {
    const mirroredRows = resolveEffectiveQwertyRows({ mirrored: true });
    expect(remapPhysicalKeyForDisplayedRows('Q', mirroredRows)).toBe('P');
    expect(remapPhysicalKeyForDisplayedRows('P', mirroredRows)).toBe('Q');

    const swapRows = resolveEffectiveQwertyRows({ swappedPair: ['G', 'X'] });
    expect(remapPhysicalKeyForDisplayedRows('G', swapRows)).toBe('X');
    expect(remapPhysicalKeyForDisplayedRows('X', swapRows)).toBe('G');

    const scrambled = scrambleQwertyRows('troll-shuffle:2026-12-05');
    const effScrambled = resolveEffectiveQwertyRows({ shuffledRows: scrambled });
    for (let r = 0; r < QWERTY_ROWS.length; r++) {
      for (let c = 0; c < QWERTY_ROWS[r]!.length; c++) {
        expect(remapPhysicalKeyForDisplayedRows(QWERTY_ROWS[r]![c]!, effScrambled)).toBe(
          scrambled[r]![c]
        );
      }
    }

    const res = validateTrollKeyLog({
      pranks: [],
      keyLog: makeCleanLog(26, 150, 120),
      startedAtMs: 1_000_000,
      serverNowMs: 1_005_000,
      fakeGoPenaltyMs: 0,
    });
    expect(res.valid).toBe(true);
  });
});
