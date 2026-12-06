import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { KeyLogEntry, TrollPrankKind, TrollPrankSpec } from '../src/shared/types';
import { TWIST_CATALOG, evaluateTwistKeyLog, getTwistSequence } from '../src/shared/twists';
import {
  PRANK_CATALOG,
  getDailyTrollPranks,
  scrambleQwertyRows,
  validateTrollKeyLog,
} from '../src/shared/troll';
import { validateKeyLog } from '../src/shared/validation';
import {
  QWERTY_ROWS,
  remapPhysicalKeyForDisplayedRows,
  resolveEffectiveQwertyRows,
} from '../src/shared/qwertyLayout';
import { beginRace, createTypingState, processTypingKey } from '../src/shared/typingEngine';
import { ALPHABET } from '../src/shared/sequences';

const mocks = vi.hoisted(() => {
  const kvStore = new Map<string, string>();
  const hashStore = new Map<string, Record<string, string>>();
  const zsetStore = new Map<string, Map<string, number>>();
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
      multi: vi.fn(async () => undefined),
      unwatch: vi.fn(async () => undefined),
      set: vi.fn(async (key: string, val: string) => {
        ops.push(() => {
          kvStore.set(key, val);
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
    kvStore,
    hashStore,
    zsetStore,
    context: {
      subredditName: 'atoz_1v1_dev',
      postId: 't3_trolltest',
      userId: 't2_runner',
    },
    redis: {
      watch: vi.fn(async () => makeTx()),
      get: vi.fn(async (key: string) => kvStore.get(key)),
      set: vi.fn(async (key: string, val: string, opts?: { nx?: boolean }) => {
        if (opts?.nx && kvStore.has(key)) return undefined;
        kvStore.set(key, val);
        return 'OK';
      }),
      del: vi.fn(async (...keys: string[]) => {
        for (const k of keys) {
          kvStore.delete(k);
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
    reddit: {
      getCurrentUsername: vi.fn(async () => 'troll_tester'),
      getSnoovatarUrl: vi.fn(async () => undefined),
    },
  };
});

vi.mock('@devvit/web/server', () => ({
  context: mocks.context,
  redis: mocks.redis,
  reddit: mocks.reddit,
  realtime: { send: vi.fn(async () => undefined) },
}));

const ROOT = resolve(process.cwd());

/**
 * Simulates the real ArenaView typing loop for ANY Troll prank list, including
 * physical keyboard remapping for swap/shuffle/mirror + mistakes + detour/rewind/double-tap.
 */
function simulateTrollRunWithMistakes(
  pranks: readonly TrollPrankSpec[],
  mistakeCount = 4,
  stepMs = 420
): { keyLog: KeyLogEntry[]; totalTimeMs: number } {
  let state = beginRace(createTypingState([...ALPHABET], 'countdown'), 1000);
  let now = 1350;
  let swapRemaining = 0;
  let swapPair: [string, string] | null = null;
  let doubleTapPending: string | null = null;
  let detourKeyIdx: number | null = null;
  let detourInserted = false;
  let mirrorUntil = 0;
  let shuffleUntil = 0;
  const triggered = new Set<string>();
  const mistakesAtStep = new Set([1, 5, 11, 16, 19, 21, 23, 24].slice(0, mistakeCount));
  const shuffledRows = scrambleQwertyRows('test-seed');

  let steps = 0;
  while (state.phase === 'racing' && steps < 120) {
    steps += 1;
    const expected = state.sequence[state.cursor]!;
    const displayedRows = resolveEffectiveQwertyRows({
      shuffledRows: now < shuffleUntil ? shuffledRows : undefined,
      swappedPair: swapRemaining > 0 ? swapPair : null,
      mirrored: now < mirrorUntil,
    });

    if (mistakesAtStep.has(steps)) {
      const wrongTarget = expected === 'Q' ? 'W' : 'Q';
      const missOut = processTypingKey(state, wrongTarget, now);
      if (missOut.type === 'miss') {
        state = missOut.state;
        now += 320;
      }
    }

    // Press the physical key that maps to the displayed keycap for `expected`
    let physicalToPress = expected;
    for (let r = 0; r < QWERTY_ROWS.length; r++) {
      for (let c = 0; c < QWERTY_ROWS[r]!.length; c++) {
        if (displayedRows[r]?.[c] === expected) {
          physicalToPress = QWERTY_ROWS[r]![c]!;
        }
      }
    }
    const remapped = remapPhysicalKeyForDisplayedRows(physicalToPress, displayedRows);
    expect(remapped).toBe(expected);

    const out = processTypingKey(state, remapped, now);
    if (out.type !== 'hit') throw new Error(`Expected hit at step ${steps}, got ${out.type}`);
    let hitState = out.state;

    if (doubleTapPending === expected) {
      doubleTapPending = null;
      hitState = { ...hitState, cursor: Math.max(0, hitState.cursor - 1) };
    } else {
      if (swapRemaining > 0) {
        swapRemaining -= 1;
        if (swapRemaining <= 0) swapPair = null;
      }
      const hitIdx = hitState.cursor - 1;
      const hitDetour = detourKeyIdx !== null && hitIdx === detourKeyIdx;
      if (hitDetour) detourKeyIdx = null;

      const matched = hitDetour
        ? undefined
        : pranks.find(
            (p) =>
              p.kind !== 'fake-go' &&
              p.triggerLetter === expected &&
              !triggered.has(p.kind)
          );
      if (matched) {
        triggered.add(matched.kind);
        if (matched.kind === 'rewind') {
          hitState = { ...hitState, cursor: Math.max(0, hitState.cursor - 2) };
        } else if (matched.kind === 'detour' && !detourInserted) {
          detourInserted = true;
          detourKeyIdx = hitIdx + 1;
          const nextSeq = [...hitState.sequence];
          nextSeq.splice(hitIdx + 1, 0, matched.detourLetter ?? 'Q');
          hitState = { ...hitState, sequence: nextSeq };
        } else if (matched.kind === 'double-tap') {
          doubleTapPending = hitState.sequence[hitState.cursor] ?? null;
        } else if (matched.kind === 'key-swap') {
          swapRemaining = 3;
          swapPair = [hitState.sequence[hitState.cursor] ?? 'Z', matched.swapWithLetter ?? 'X'];
        } else if (matched.kind === 'mirror') {
          mirrorUntil = now + 2400;
        } else if (matched.kind === 'shuffle') {
          shuffleUntil = now + 3000;
        }
      }
    }

    state = hitState;
    now += stepMs;
  }

  return {
    keyLog: state.keyLog,
    totalTimeMs: now - 1000,
  };
}

describe('v0.0.43 — Bug 1: Troll & Twist validation with mistakes + Retry Submit', () => {
  beforeEach(() => {
    mocks.kvStore.clear();
    mocks.hashStore.clear();
    mocks.zsetStore.clear();
  });

  it('validates 2026-12-06 Daily Troll (tiny-text, rewind, double-tap, key-swap, Board Quake) with 8 mistakes', () => {
    const pranks = getDailyTrollPranks('2026-12-06');
    expect(pranks.map((p) => p.kind)).toContain('shake');
    expect(pranks.map((p) => p.kind)).toContain('double-tap');

    const { keyLog, totalTimeMs } = simulateTrollRunWithMistakes(pranks, 8, 520);
    const res = validateTrollKeyLog({
      pranks,
      keyLog,
      startedAtMs: 10_000,
      serverNowMs: 10_000 + totalTimeMs + 500,
    });

    expect(res.valid).toBe(true);
    expect(res.completed).toBe(true);
    expect(res.accuracyPct).toBeLessThan(100);
  });

  it('validates every single Troll prank kind individually (all 18) and combined detour+double-tap+rewind with mistakes', () => {
    for (const tmpl of PRANK_CATALOG) {
      const trigIdx = tmpl.kind === 'fake-go' ? 0 : tmpl.kind === 'fake-finish' ? 24 : 10;
      const spec: TrollPrankSpec = {
        kind: tmpl.kind as TrollPrankKind,
        triggerIndex: trigIdx,
        triggerLetter: ALPHABET[trigIdx]!,
        detourLetter: 'Q',
        swapWithLetter: 'X',
        decoyLetter: 'P',
        label: tmpl.label,
        taunt: tmpl.defaultTaunt,
        voiceCategory: tmpl.voiceCategory,
      };
      const sim = simulateTrollRunWithMistakes([spec], 3, 450);
      const res = validateTrollKeyLog({
        pranks: [spec],
        keyLog: sim.keyLog,
        startedAtMs: 10_000,
        serverNowMs: 10_000 + sim.totalTimeMs + 500,
      });
      expect(res.valid, `prank=${tmpl.kind} reason=${res.reason}`).toBe(true);
      expect(res.completed).toBe(true);
    }

    // Combined detour (idx 5) + double-tap (idx 12) + rewind (idx 18) + shake (idx 21)
    const comboPranks: TrollPrankSpec[] = [
      {
        kind: 'detour',
        triggerIndex: 5,
        triggerLetter: 'F',
        detourLetter: 'Q',
        label: 'Scenic Detour',
        taunt: 'Detour',
        voiceCategory: 'gremlin_detour',
      },
      {
        kind: 'double-tap',
        triggerIndex: 12,
        triggerLetter: 'M',
        label: 'Double Tap',
        taunt: 'Double',
        voiceCategory: 'gremlin_double_tap',
      },
      {
        kind: 'rewind',
        triggerIndex: 18,
        triggerLetter: 'S',
        label: 'Rewind -2',
        taunt: 'Rewind',
        voiceCategory: 'gremlin_rewind',
      },
      {
        kind: 'shake',
        triggerIndex: 21,
        triggerLetter: 'V',
        label: 'Board Quake',
        taunt: 'Quake',
        voiceCategory: 'gremlin_shake',
      },
    ];
    const comboSim = simulateTrollRunWithMistakes(comboPranks, 5, 430);
    const comboRes = validateTrollKeyLog({
      pranks: comboPranks,
      keyLog: comboSim.keyLog,
      startedAtMs: 10_000,
      serverNowMs: 10_000 + comboSim.totalTimeMs + 500,
    });
    expect(comboRes.valid).toBe(true);
    expect(comboRes.completed).toBe(true);
  });

  it('validates all 10 Twist modes when played with mistakes (or 1st mistake on Sudden Death)', () => {
    for (const twist of TWIST_CATALOG) {
      const seq = getTwistSequence(twist.id, '2026-12-06');
      let state = beginRace(createTypingState(seq, 'countdown'), 1000);
      let now = 1350;

      for (let i = 0; i < seq.length; i++) {
        if (i === 2) {
          const wrong = seq[i] === 'A' ? 'B' : 'A';
          const miss = processTypingKey(state, wrong, now);
          if (miss.type === 'miss') {
            state = miss.state;
            now += 320;
            if (twist.suddenDeath) break;
          }
        }
        const hit = processTypingKey(state, seq[i]!, now);
        if (hit.type === 'hit') state = hit.state;
        now += 350;
      }

      const sdEval = evaluateTwistKeyLog({ twist, sequence: seq, keyLog: state.keyLog });
      const val = validateKeyLog({
        keyLog: state.keyLog,
        expectedLength: seq.length,
        startedAtMs: 10_000,
        serverNowMs: 10_000 + (now - 1000) + 500,
        falseStarted: false,
        allowIncomplete: Boolean(sdEval.suddenDeathDied),
        clickOnly: Boolean(twist.clickOnly || twist.mirrored),
        inputMode: twist.clickOnly || twist.mirrored ? 'mouse' : 'keyboard',
      });

      expect(val.valid, `twist=${twist.id}`).toBe(true);
      if (twist.suddenDeath) {
        expect(sdEval.suddenDeathDied).toBe(true);
      } else if (val.valid) {
        expect(val.completed).toBe(true);
        expect(val.mistakesInLog).toBe(1);
      }
    }
  });

  it('keeps anti-cheat strict on duplicate double-taps without prank and wrong-order attacks', () => {
    const forgedDoubleHit: KeyLogEntry[] = [
      [0, 120, true],
      [1, 300, true],
      [1, 500, true],
      ...Array.from({ length: 24 }, (_, k) => [k + 2, 700 + k * 140, true] as const),
    ];
    const res = validateTrollKeyLog({
      pranks: [],
      keyLog: forgedDoubleHit,
      startedAtMs: 10_000,
      serverNowMs: 20_000,
    });
    expect(res.valid).toBe(false);
    expect(res.reason).toBe('wrong-letter-order');
  });

  it('allows Retry Submit after a rejected / failed Troll submit and saves to board + Career', async () => {
    const { v14Routes } = await import('../src/server/routes/v14Routes');
    const { getProfile, REDIS_KEYS, issueTrollRaceToken } = await import(
      '../src/server/core/redisStore'
    );

    const dayKey = '2026-12-06';
    const pranks = getDailyTrollPranks(dayKey);
    const issuedAtMs = Date.now() - 25_000;
    const tok = await issueTrollRaceToken({
      userId: 't2_runner',
      dayKey,
      sequence: [...ALPHABET],
      pranks,
      isKeyboardDay: true,
      gremlinTargetMs: 25_000,
      limitMs: 40_000,
      issuedAtMs,
      isPractice: false,
    });

    // 1. First submit gets rejected (bad keylog) — must NOT burn the token
    const badAttempt = await v14Routes.request('/troll/finish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        raceId: tok.raceId,
        keyLog: [[0, 100, true]],
        mistakes: 0,
        falseStarted: false,
        timedOut: false,
      }),
    });
    expect(badAttempt.status).toBe(400);

    // 2. Retry Submit with the full valid run MUST succeed and save to leaderboard + Career
    const sim = simulateTrollRunWithMistakes(pranks, 4, 480);
    const retryRes = await v14Routes.request('/troll/finish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        raceId: tok.raceId,
        keyLog: sim.keyLog,
        mistakes: 4,
        falseStarted: false,
        timedOut: false,
      }),
    });
    expect(retryRes.status).toBe(200);
    const data = (await retryRes.json()) as { accepted: boolean; completed: boolean; passed: boolean };
    expect(data.accepted).toBe(true);
    expect(data.completed).toBe(true);
    expect(data.passed).toBe(true);

    // Saved to leaderboard and Career
    expect(mocks.zsetStore.get(REDIS_KEYS.lbTroll(dayKey))?.has('t2_runner')).toBe(true);
    const prof = await getProfile('t2_runner');
    expect(prof?.recentMatches?.some((m) => m.id === tok.raceId && m.mode === 'troll')).toBe(true);

    // 3. Replaying after a succeeded save MUST fail with 409
    const replayRes = await v14Routes.request('/troll/finish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        raceId: tok.raceId,
        keyLog: sim.keyLog,
        mistakes: 4,
        falseStarted: false,
        timedOut: false,
      }),
    });
    expect(replayRes.status).toBe(409);
  });

  it('releases :inflight lock immediately in finally on validation/persist errors and allows instant Retry Submit', async () => {
    const { api } = await import('../src/server/routes/api');
    const { v14Routes } = await import('../src/server/routes/v14Routes');
    const { getProfile, REDIS_KEYS, issueRaceToken, issueTrollRaceToken, triggerSoloRaceCountdown } =
      await import('../src/server/core/redisStore');

    const dayKey = '2026-12-06';
    const pranks = getDailyTrollPranks(dayKey);
    const issuedAtMs = Date.now() - 25_000;
    const trollTok = await issueTrollRaceToken({
      userId: 't2_runner',
      dayKey,
      sequence: [...ALPHABET],
      pranks,
      isKeyboardDay: true,
      gremlinTargetMs: 25_000,
      limitMs: 40_000,
      issuedAtMs,
      isPractice: false,
    });
    const simTroll = simulateTrollRunWithMistakes(pranks, 4, 480);

    // Simulate transient Redis persist failure (throws inside try {})
    const origZAdd = mocks.redis.zAdd;
    mocks.redis.zAdd = vi.fn().mockRejectedValueOnce(new Error('transient redis write error'));
    await expect(
      v14Routes.request('/troll/finish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          raceId: trollTok.raceId,
          keyLog: simTroll.keyLog,
          mistakes: 4,
          falseStarted: false,
          timedOut: false,
        }),
      })
    ).resolves.toMatchObject({ status: 500 });
    mocks.redis.zAdd = origZAdd;

    // :inflight key must ALREADY be gone (zero 15s wait)
    expect(mocks.kvStore.has(`${REDIS_KEYS.trollRace(trollTok.raceId)}:inflight`)).toBe(false);

    // Instant Retry Submit immediately succeeds and saves once to board & Career
    const trollRetry = await v14Routes.request('/troll/finish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        raceId: trollTok.raceId,
        keyLog: simTroll.keyLog,
        mistakes: 4,
        falseStarted: false,
        timedOut: false,
      }),
    });
    expect(trollRetry.status).toBe(200);
    expect(mocks.zsetStore.get(REDIS_KEYS.lbTroll(dayKey))?.size).toBe(1);
    const profAfterTroll = await getProfile('t2_runner');
    expect(profAfterTroll?.recentMatches?.filter((m) => m.id === trollTok.raceId).length).toBe(1);

    const soloStart = await issueRaceToken({
      userId: 't2_runner',
      mode: 'solo-daily',
      dayKey,
      ruleId: 'beat-the-clock',
      challengeName: 'Beat the Clock',
      sequence: [...ALPHABET],
      limitMs: 25_000,
      issuedAtMs: Date.now() - 12_000,
    });
    const soloTok = soloStart.token!;
    await triggerSoloRaceCountdown(soloTok.raceId, 't2_runner');
    const soloKey1 = REDIS_KEYS.race(soloTok.raceId);
    const storedSolo1 = JSON.parse(mocks.kvStore.get(soloKey1)!) as Record<string, unknown>;
    storedSolo1['serverStartAt'] = Date.now() - 6_000;
    mocks.kvStore.set(soloKey1, JSON.stringify(storedSolo1));

    const badSolo = await api.request('/solo/finish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        raceId: soloTok.raceId,
        mode: 'solo-daily',
        keyLog: [[0, 100, true]],
        mistakes: 0,
        falseStarted: false,
      }),
    });
    expect(badSolo.status).toBe(400);
    expect(mocks.kvStore.has(`${REDIS_KEYS.race(soloTok.raceId)}:inflight`)).toBe(false);

    const validSoloLog: KeyLogEntry[] = ALPHABET.map(
      (_, i) => [i, 150 + i * 160, true] as const
    );
    const retrySolo = await api.request('/solo/finish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        raceId: soloTok.raceId,
        mode: 'solo-daily',
        keyLog: validSoloLog,
        mistakes: 0,
        falseStarted: false,
      }),
    });
    expect(retrySolo.status).toBe(200);
    expect(mocks.zsetStore.get(REDIS_KEYS.lbSolo(dayKey))?.size).toBe(1);
    const profAfterSolo = await getProfile('t2_runner');
    expect(profAfterSolo?.recentTimes.length).toBe(1);
  });

  it('prevents double-tap concurrent finishes from saving the same run twice', async () => {
    const { api } = await import('../src/server/routes/api');
    const { v14Routes } = await import('../src/server/routes/v14Routes');
    const { getProfile, REDIS_KEYS, issueRaceToken, issueTrollRaceToken, triggerSoloRaceCountdown } =
      await import('../src/server/core/redisStore');

    const dayKey = '2026-12-06';
    const pranks = getDailyTrollPranks(dayKey);
    const trollTok = await issueTrollRaceToken({
      userId: 't2_runner',
      dayKey,
      sequence: [...ALPHABET],
      pranks,
      isKeyboardDay: true,
      gremlinTargetMs: 25_000,
      limitMs: 40_000,
      issuedAtMs: Date.now() - 25_000,
      isPractice: false,
    });
    const simTroll = simulateTrollRunWithMistakes(pranks, 2, 480);

    // Pause first request mid-persist to hold :inflight open while second arrives
    const origZAdd = mocks.redis.zAdd;
    let releaseFirst!: () => void;
    const gate = new Promise<void>((r) => {
      releaseFirst = r;
    });
    let markEnteredZAdd!: () => void;
    const enteredZAdd = new Promise<void>((r) => {
      markEnteredZAdd = r;
    });
    let firstPaused = false;
    mocks.redis.zAdd = vi.fn(async (key: string, ...items: Array<{ member: string; score: number }>) => {
      if (key === REDIS_KEYS.lbTroll(dayKey) && !firstPaused) {
        firstPaused = true;
        markEnteredZAdd();
        await gate;
      }
      return origZAdd(key, ...items);
    });

    const firstReq = v14Routes.request('/troll/finish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        raceId: trollTok.raceId,
        keyLog: simTroll.keyLog,
        mistakes: 2,
        falseStarted: false,
        timedOut: false,
      }),
    });

    // Wait deterministically until firstReq is holding :inflight inside zAdd
    await enteredZAdd;

    const secondReq = await v14Routes.request('/troll/finish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        raceId: trollTok.raceId,
        keyLog: simTroll.keyLog,
        mistakes: 2,
        falseStarted: false,
        timedOut: false,
      }),
    });
    expect(secondReq.status).toBe(409);

    releaseFirst();
    const firstRes = await firstReq;
    mocks.redis.zAdd = origZAdd;
    expect(firstRes.status).toBe(200);
    expect(mocks.zsetStore.get(REDIS_KEYS.lbTroll(dayKey))?.size).toBe(1);
    const prof = await getProfile('t2_runner');
    expect(prof?.recentMatches?.filter((m) => m.id === trollTok.raceId).length).toBe(1);

    const soloStart2 = await issueRaceToken({
      userId: 't2_runner',
      mode: 'solo-daily',
      dayKey,
      ruleId: 'beat-the-clock',
      challengeName: 'Beat the Clock',
      sequence: [...ALPHABET],
      limitMs: 25_000,
      issuedAtMs: Date.now() - 12_000,
    });
    const soloTok = soloStart2.token!;
    await triggerSoloRaceCountdown(soloTok.raceId, 't2_runner');
    const soloKey2 = REDIS_KEYS.race(soloTok.raceId);
    const storedSolo2 = JSON.parse(mocks.kvStore.get(soloKey2)!) as Record<string, unknown>;
    storedSolo2['serverStartAt'] = Date.now() - 6_000;
    mocks.kvStore.set(soloKey2, JSON.stringify(storedSolo2));
    const soloLog: KeyLogEntry[] = ALPHABET.map((_, i) => [i, 150 + i * 160, true] as const);

    const [s1, s2] = await Promise.all([
      api.request('/solo/finish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          raceId: soloTok.raceId,
          mode: 'solo-daily',
          keyLog: soloLog,
          mistakes: 0,
          falseStarted: false,
        }),
      }),
      api.request('/solo/finish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          raceId: soloTok.raceId,
          mode: 'solo-daily',
          keyLog: soloLog,
          mistakes: 0,
          falseStarted: false,
        }),
      }),
    ]);
    const statuses = [s1.status, s2.status].sort();
    expect(statuses).toEqual([200, 409]);
    const profSolo = await getProfile('t2_runner');
    expect(profSolo?.recentTimes.length).toBe(1);
  });
});

describe('v0.0.43 — Results action boxes, Copy image non-truncation & Career Heatmap', () => {
  it('boxes Result actions with PLAY & SHARE cards and stacks ResultImageActions labels without truncation', () => {
    const resultSrc = readFileSync(resolve(ROOT, 'src/client/views/ResultView.tsx'), 'utf8');
    const actionsSrc = readFileSync(
      resolve(ROOT, 'src/client/components/ResultImageActions.tsx'),
      'utf8'
    );
    const arenaSrc = readFileSync(resolve(ROOT, 'src/client/views/ArenaView.tsx'), 'utf8');

    expect(resultSrc).toContain('PLAY');
    expect(resultSrc).toContain('SHARE');
    expect(resultSrc).toContain('data-testid="result-primary-actions"');
    expect(resultSrc).toContain('data-testid="result-share-actions"');

    expect(actionsSrc).toContain('grid grid-cols-3');
    expect(actionsSrc).toContain('flex-col');
    expect(actionsSrc).not.toContain('<span className="truncate">');
    expect(actionsSrc).toContain('Copy image');

    expect(arenaSrc).toContain('trollKeySwapPairRef');
    expect(arenaSrc).toContain('trollEffectiveCustomRows');
  });

  it('renders responsive @container Career heatmap grid (7 / 9 / 13) with overflow-hidden tiles', () => {
    const careerSrc = readFileSync(resolve(ROOT, 'src/client/components/CareerView.tsx'), 'utf8');
    expect(careerSrc).toContain('@container');
    expect(careerSrc).toContain('grid-cols-7');
    expect(careerSrc).toContain('@[520px]:grid-cols-9');
    expect(careerSrc).toContain('@[760px]:grid-cols-13');
    expect(careerSrc).toContain('overflow-hidden');
  });
});
