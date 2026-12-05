import { redis } from '@devvit/web/server';
import { BOT_PRESETS, generatePresetBotSchedule } from '../../shared/bots';
import { GAME_CONFIG, LIVE_MATCH_CONFIG } from '../../shared/config';
import {
  advanceReadyAndCountdownState,
  createInterRoundBreakState,
  markPlayerReadyInState,
} from '../../shared/readyStateMachine';
import { generateSequence } from '../../shared/sequences';
import { computeAccuracy } from '../../shared/typingEngine';
import type {
  BotDojoRoundResult,
  BotDojoSession,
  BotPreset,
  KeyLogEntry,
  SequenceMode,
  SeriesFormat,
} from '../../shared/types';
import { validateKeyLog } from '../../shared/validation';
import { REDIS_KEYS, createRandomId, tryAcquireAtomicLock } from './redisStore';

const DOJO_SESSION_TTL_SEC = 3600;
const DOJO_DEFAULT_LIMIT_MS = 35_000;

type StoredDojoSession = BotDojoSession & {
  userId: string;
  used: boolean;
  splits: number[];
  accuracies: number[];
  submittedRounds: number[];
};

function resolveBotPreset(botId: string): BotPreset {
  return BOT_PRESETS.find((b) => b.id === botId) ?? BOT_PRESETS[0]!;
}

function buildDojoRoundSchedule(params: {
  bot: BotPreset;
  sequenceMode: SequenceMode;
  letterCount: number;
  dojoId: string;
  roundNumber: number;
}) {
  return generatePresetBotSchedule(
    params.bot,
    params.sequenceMode,
    params.letterCount,
    `${params.dojoId}:r${params.roundNumber}`
  );
}

function syncDojoClock(session: StoredDojoSession, nowMs: number): boolean {
  let changed = false;
  if (session.status === 'round-break') {
    const next = advanceReadyAndCountdownState({
      state: {
        status: 'round-over',
        playerIds: [session.userId, session.bot.id],
        readyBy: session.readyBy,
        ...(session.botReadyAt ? { botReadyAtByUser: { [session.bot.id]: session.botReadyAt } } : {}),
        readyDeadlineAt: session.breakDeadlineAt,
        roundStartAt: session.roundStartAt,
      },
      nowMs,
      countdownMs: LIVE_MATCH_CONFIG.readyCountdownMs,
    });
    if (next.readyBy !== session.readyBy) {
      session.readyBy = next.readyBy;
      changed = true;
    }
    if (next.status === 'countdown') {
      session.status = 'countdown';
      session.roundStartAt = next.roundStartAt;
      changed = true;
    }
  }
  if (session.status === 'countdown' && session.roundStartAt > 0 && nowMs >= session.roundStartAt) {
    session.status = 'racing';
    changed = true;
  }
  return changed;
}

function toPublicDojoSession(session: StoredDojoSession): BotDojoSession {
  return {
    dojoId: session.dojoId,
    bot: session.bot,
    sequenceMode: session.sequenceMode,
    seriesFormat: session.seriesFormat,
    currentRound: session.currentRound,
    playerScore: session.playerScore,
    botScore: session.botScore,
    sequence: session.sequence,
    limitMs: session.limitMs,
    status: session.status,
    breakDeadlineAt: session.breakDeadlineAt,
    roundStartAt: session.roundStartAt,
    readyBy: session.readyBy,
    ...(session.botReadyAt ? { botReadyAt: session.botReadyAt } : {}),
    roundResults: session.roundResults,
    botSchedule: session.botSchedule,
  };
}

async function readDojoSession(userId: string): Promise<StoredDojoSession | null> {
  const raw = await redis.get(REDIS_KEYS.dojoSession(userId));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredDojoSession;
  } catch {
    return null;
  }
}

async function saveDojoSession(session: StoredDojoSession, nowMs: number): Promise<void> {
  if (session.used || session.status === 'finished') {
    await redis.del(REDIS_KEYS.dojoSession(session.userId)).catch(() => undefined);
    return;
  }
  await redis.set(REDIS_KEYS.dojoSession(session.userId), JSON.stringify(session), {
    expiration: new Date(nowMs + DOJO_SESSION_TTL_SEC * 1000),
  });
}

export async function startBotDojoSession(params: {
  userId: string;
  botId: string;
  sequenceMode: SequenceMode;
  seriesFormat: SeriesFormat;
  nowMs?: number | undefined;
}): Promise<BotDojoSession> {
  const nowMs = params.nowMs ?? Date.now();
  const bot = resolveBotPreset(params.botId);
  const dojoId = createRandomId('dojo');
  const seq = generateSequence(params.sequenceMode, {
    seed: params.sequenceMode === 'shuffled' ? `${dojoId}:r1` : undefined,
  });
  const seriesFormat: SeriesFormat = params.seriesFormat === 5 ? 5 : 3;
  const session: StoredDojoSession = {
    dojoId,
    userId: params.userId,
    used: false,
    bot,
    sequenceMode: params.sequenceMode,
    seriesFormat,
    currentRound: 1,
    playerScore: 0,
    botScore: 0,
    sequence: seq,
    limitMs: DOJO_DEFAULT_LIMIT_MS,
    status: 'ready',
    breakDeadlineAt: 0,
    roundStartAt: 0,
    readyBy: {
      [params.userId]: false,
      [bot.id]: true,
    },
    roundResults: [],
    botSchedule: buildDojoRoundSchedule({
      bot,
      sequenceMode: params.sequenceMode,
      letterCount: seq.length,
      dojoId,
      roundNumber: 1,
    }),
    splits: [],
    accuracies: [],
    submittedRounds: [],
  };
  await saveDojoSession(session, nowMs);
  return toPublicDojoSession(session);
}

export async function getActiveDojoSessionForInit(
  userId: string,
  nowMs: number = Date.now()
): Promise<BotDojoSession | null> {
  const session = await readDojoSession(userId);
  if (!session || session.used || session.status === 'finished') return null;
  if (syncDojoClock(session, nowMs)) {
    await saveDojoSession(session, nowMs);
  }
  return toPublicDojoSession(session);
}

export async function syncBotDojoSession(
  userId: string,
  dojoId: string,
  nowMs: number = Date.now()
): Promise<{ ok: true; session: BotDojoSession } | { ok: false; error: string }> {
  const session = await readDojoSession(userId);
  if (!session || session.dojoId !== dojoId || session.used) {
    return { ok: false, error: 'Bot Dojo session not found.' };
  }
  if (syncDojoClock(session, nowMs)) {
    await saveDojoSession(session, nowMs);
  }
  return { ok: true, session: toPublicDojoSession(session) };
}

export async function startBotDojoRoundCountdown(params: {
  userId: string;
  dojoId: string;
  round: number;
  nowMs?: number | undefined;
}): Promise<{ ok: true; session: BotDojoSession } | { ok: false; error: string }> {
  const nowMs = params.nowMs ?? Date.now();
  const session = await readDojoSession(params.userId);
  if (!session || session.dojoId !== params.dojoId || session.used) {
    return { ok: false, error: 'Bot Dojo session not found.' };
  }
  if (params.round !== session.currentRound) {
    return { ok: false, error: 'Round mismatch.' };
  }
  syncDojoClock(session, nowMs);
  if (session.status === 'countdown' || session.status === 'racing') {
    return { ok: true, session: toPublicDojoSession(session) };
  }
  if (session.status !== 'ready') {
    return { ok: false, error: 'Not ready to start countdown.' };
  }
  session.status = 'countdown';
  session.roundStartAt = nowMs + LIVE_MATCH_CONFIG.countdownMs;
  await saveDojoSession(session, nowMs);
  return { ok: true, session: toPublicDojoSession(session) };
}

export async function markBotDojoReady(params: {
  userId: string;
  dojoId: string;
  nowMs?: number | undefined;
}): Promise<{ ok: true; session: BotDojoSession } | { ok: false; error: string }> {
  const nowMs = params.nowMs ?? Date.now();
  const session = await readDojoSession(params.userId);
  if (!session || session.dojoId !== params.dojoId || session.used) {
    return { ok: false, error: 'Bot Dojo session not found.' };
  }
  syncDojoClock(session, nowMs);
  if (session.status === 'countdown' || session.status === 'racing') {
    return { ok: true, session: toPublicDojoSession(session) };
  }
  if (session.status !== 'round-break') {
    return { ok: false, error: 'Not in inter-round break.' };
  }

  const next = markPlayerReadyInState({
    state: {
      status: 'round-over',
      playerIds: [session.userId, session.bot.id],
      readyBy: session.readyBy,
      ...(session.botReadyAt ? { botReadyAtByUser: { [session.bot.id]: session.botReadyAt } } : {}),
      readyDeadlineAt: session.breakDeadlineAt,
      roundStartAt: session.roundStartAt,
    },
    userId: session.userId,
    nowMs,
    countdownMs: LIVE_MATCH_CONFIG.readyCountdownMs,
  });

  session.readyBy = next.readyBy;
  session.status =
    next.status === 'racing' ? 'racing' : next.status === 'countdown' ? 'countdown' : 'round-break';
  session.roundStartAt = next.roundStartAt;
  await saveDojoSession(session, nowMs);
  return { ok: true, session: toPublicDojoSession(session) };
}

export async function submitBotDojoRoundFinish(params: {
  userId: string;
  dojoId: string;
  round: number;
  keyLog: KeyLogEntry[];
  falseStarted: boolean;
  timedOut: boolean;
  nowMs?: number | undefined;
}): Promise<
  | {
      ok: true;
      finished: boolean;
      session: BotDojoSession;
      summary?: {
        won: boolean;
        playerScore: number;
        opponentScore: number;
        bestSplitMs: number;
        avgAccuracyPct: number;
      };
    }
  | { ok: false; error: string }
> {
  const nowMs = params.nowMs ?? Date.now();
  const session = await readDojoSession(params.userId);
  if (!session || session.dojoId !== params.dojoId || session.used) {
    return { ok: false, error: 'Bot Dojo session not found.' };
  }
  syncDojoClock(session, nowMs);
  if (params.round !== session.currentRound) {
    return { ok: false, error: 'Round mismatch.' };
  }
  if (
    (session.status !== 'racing' && session.status !== 'countdown') ||
    session.roundStartAt <= 0 ||
    nowMs < session.roundStartAt - 300
  ) {
    return { ok: false, error: 'Round has not started yet.' };
  }
  if (session.submittedRounds.includes(params.round)) {
    return { ok: false, error: 'Round already submitted.' };
  }

  const allowIncomplete = Boolean(params.timedOut || nowMs >= session.roundStartAt + session.limitMs);
  const validation = validateKeyLog({
    keyLog: Array.isArray(params.keyLog) ? params.keyLog : [],
    expectedLength: session.sequence.length || GAME_CONFIG.alphabetLength,
    startedAtMs: session.roundStartAt,
    serverNowMs: nowMs,
    falseStarted: Boolean(params.falseStarted),
    allowIncomplete,
    wallClockToleranceMs: 1_500,
    maxWallClockLagMs: 12_000,
    maxKeyTimestampMs: session.limitMs + 2_000,
  });

  if (!validation.valid) {
    return { ok: false, error: `Rejected keyLog: ${validation.reason}` };
  }

  const lockAcquired = await tryAcquireAtomicLock(
    `dojo:lock:${params.dojoId}:r${params.round}`,
    120
  );
  if (!lockAcquired) {
    return { ok: false, error: 'Round submission already processed.' };
  }

  const completedInLimit =
    validation.completed && validation.timeMs !== null && validation.timeMs <= session.limitMs;
  const playerTimeMs = completedInLimit ? validation.timeMs : null;
  const botTimeMs = session.botSchedule.totalMs;
  const wonRound = Boolean(completedInLimit && playerTimeMs !== null && playerTimeMs <= botTimeMs);
  const accPct = computeAccuracy(validation.reachedIndex, validation.mistakesInLog);
  const splitMs = playerTimeMs ?? session.limitMs;

  const roundResult: BotDojoRoundResult = {
    roundNumber: params.round,
    playerTimeMs,
    botTimeMs,
    won: wonRound,
    playerAccuracyPct: accPct,
    playerCursor: validation.reachedIndex,
    botCursor: session.sequence.length,
  };

  session.playerScore += wonRound ? 1 : 0;
  session.botScore += wonRound ? 0 : 1;
  session.splits = [...session.splits, splitMs];
  session.accuracies = [...session.accuracies, accPct];
  session.submittedRounds = [...session.submittedRounds, params.round];
  session.roundResults = [...session.roundResults, roundResult];

  const winsNeeded = Math.ceil(session.seriesFormat / 2);
  if (session.playerScore >= winsNeeded || session.botScore >= winsNeeded) {
    session.status = 'finished';
    session.used = true;
    session.roundStartAt = 0;
    await saveDojoSession(session, nowMs);
    return {
      ok: true,
      finished: true,
      session: toPublicDojoSession(session),
      summary: {
        won: session.playerScore >= winsNeeded,
        playerScore: session.playerScore,
        opponentScore: session.botScore,
        bestSplitMs: Math.min(...session.splits),
        avgAccuracyPct:
          Math.round(
            (session.accuracies.reduce((a, b) => a + b, 0) / Math.max(1, session.accuracies.length)) *
              10
          ) / 10,
      },
    };
  }

  const nextRound = params.round + 1;
  const nextSeq = generateSequence(session.sequenceMode, {
    seed: session.sequenceMode === 'shuffled' ? `${session.dojoId}:r${nextRound}` : undefined,
  });
  const breakState = createInterRoundBreakState({
    playerIds: [session.userId, session.bot.id],
    botUserIds: [session.bot.id],
    nowMs,
    breakDurationMs: LIVE_MATCH_CONFIG.interRoundBreakMs,
  });

  session.currentRound = nextRound;
  session.sequence = nextSeq;
  session.status = 'round-break';
  session.readyBy = breakState.readyBy;
  session.botReadyAt = breakState.botReadyAtByUser?.[session.bot.id];
  session.breakDeadlineAt = breakState.readyDeadlineAt;
  session.roundStartAt = 0;
  session.botSchedule = buildDojoRoundSchedule({
    bot: session.bot,
    sequenceMode: session.sequenceMode,
    letterCount: nextSeq.length,
    dojoId: session.dojoId,
    roundNumber: nextRound,
  });
  await saveDojoSession(session, nowMs);

  return {
    ok: true,
    finished: false,
    session: toPublicDojoSession(session),
  };
}

export async function abandonBotDojoSession(userId: string): Promise<void> {
  await redis.del(REDIS_KEYS.dojoSession(userId)).catch(() => undefined);
}
