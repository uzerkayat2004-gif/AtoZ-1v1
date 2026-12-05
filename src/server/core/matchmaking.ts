import { realtime, redis } from '@devvit/web/server';
import {
  computeSmartBotMsPerLetter,
  generateSmartBotRoundSchedule,
  pickSmartBotName,
} from '../../shared/bots';
import {
  getDuelChallengeByRuleId,
  getDuelChallengeForDay,
  getUtcDayKey,
} from '../../shared/calendar';
import {
  ELO_CONFIG,
  FRIEND_ROOM_CONFIG,
  GAME_CONFIG,
  LIVE_MATCH_CONFIG,
  MATCHMAKING_CONFIG,
  getMatchRealtimeChannel,
  getUserRealtimeChannel,
} from '../../shared/config';
import { buildBotGhostOffsets, extractOffsetsFromKeyLog } from '../../shared/ghosts';
import { PAR_MS } from '../../shared/par';
import { createInitialReadyState } from '../../shared/readyStateMachine';
import { getRuleById } from '../../shared/rules';
import { generateSequence, getDailyDuelRoundSequence } from '../../shared/sequences';
import { validateKeyLog } from '../../shared/validation';
import type {
  BotRoundSchedule,
  DuelChallengeSpec,
  FriendRoom,
  FriendTauntConfig,
  GhostRun,
  KeyLogEntry,
  MatchState,
  QueueParticipant,
  QueueStatusResponse,
  QueueType,
  SequenceMode,
} from '../../shared/types';
import {
  REDIS_KEYS,
  createRandomId,
  getOrCreateProfile,
  getOrLockDailySchedule,
  getProfile,
  getUserRulePbGhost,
} from './redisStore';

type QueueMeta = QueueParticipant & {
  queue: QueueType;
  dayKey: string;
  joinedAt: number;
  away?: boolean | undefined;
};

function getAllowedEloGap(waitedMs: number): number {
  for (let i = MATCHMAKING_CONFIG.gapSchedule.length - 1; i >= 0; i--) {
    const step = MATCHMAKING_CONFIG.gapSchedule[i];
    if (step && waitedMs >= step.elapsedMs) {
      return step.maxEloGap;
    }
  }
  return 100;
}

export function buildInitialMatchState(params: {
  matchId: string;
  dayKey: string;
  mode: MatchState['mode'];
  queueOrigin: MatchState['queueOrigin'];
  unrankedBotFallback: boolean;
  players: [QueueParticipant, QueueParticipant];
  duelSpecOverride?: DuelChallengeSpec | undefined;
  sequenceModeOverride?: SequenceMode | undefined;
  seriesFormatOverride?: 3 | 5 | undefined;
  taunts?: FriendTauntConfig | undefined;
  awayBy?: Record<string, boolean> | undefined;
  nowMs?: number | undefined;
}): MatchState {
  const nowMs = params.nowMs ?? Date.now();
  const dailyDuel = params.duelSpecOverride ?? getDuelChallengeForDay(params.dayKey);

  let sequenceMode: SequenceMode = 'classic';
  let seriesFormat: MatchState['seriesFormat'] = 3;
  let runs = 1;
  let roundLimitMs: number = GAME_CONFIG.rankedRoundLimitMs;
  let duelKind: MatchState['duelKind'];
  let ruleId = 'duel:ranked';
  let explainerClipId = getRuleById('duel:ranked')?.explainerClipId ?? 'explain_duel_ranked';
  let mirrored: boolean | undefined;
  let clickOnly: boolean | undefined;
  let suddenDeath: boolean | undefined;
  let handicapEnabled: boolean | undefined;
  let tugOfWar: boolean | undefined;
  let stealOnMistake: boolean | undefined;
  let pressureShrink: boolean | undefined;
  let mixedBo7: boolean | undefined;

  if (params.mode === 'duel-daily') {
    duelKind = dailyDuel.kind;
    ruleId = dailyDuel.ruleId;
    explainerClipId = dailyDuel.explainerClipId;
    sequenceMode = dailyDuel.sequenceMode;
    seriesFormat = dailyDuel.seriesFormat;
    runs = dailyDuel.runs;
    roundLimitMs = dailyDuel.roundLimitMs;
    mirrored = dailyDuel.mirrored;
    clickOnly = Boolean(dailyDuel.clickOnly || dailyDuel.mirrored);
    suddenDeath = dailyDuel.suddenDeath;
    handicapEnabled = dailyDuel.handicapEnabled;
    tugOfWar = dailyDuel.tugOfWar;
    stealOnMistake = dailyDuel.stealOnMistake;
    pressureShrink = dailyDuel.pressureShrink;
    mixedBo7 = dailyDuel.mixedBo7;
  } else if (params.mode === 'friend') {
    sequenceMode = params.sequenceModeOverride ?? 'classic';
    seriesFormat = params.seriesFormatOverride ?? 3;
    roundLimitMs = GAME_CONFIG.friendRoomRoundLimitMs;
    ruleId =
      sequenceMode === 'reverse'
        ? 'custom:reverse'
        : sequenceMode === 'shuffled'
          ? 'duel:random-letters'
          : 'custom:classic';
    explainerClipId = getRuleById(ruleId)?.explainerClipId ?? 'explain_custom_classic';
  }

  const roundSeed = `${params.dayKey}:${params.matchId}:1`;
  const sequence =
    params.mode === 'duel-daily' && duelKind
      ? getDailyDuelRoundSequence(params.dayKey, duelKind, params.matchId, 1)
      : generateSequence(sequenceMode, {
          seed: sequenceMode === 'shuffled' ? roundSeed : undefined,
          runs,
        });
  const letterCount = sequence.length;

  const p0 = params.players[0];
  const p1 = params.players[1];

  const readyInit = createInitialReadyState({
    playerIds: [p0.userId, p1.userId],
    botUserIds: p1.isBot ? [p1.userId] : [],
    awayBy: params.awayBy,
    nowMs,
    readyTimeoutMs:
      params.mode === 'friend'
        ? LIVE_MATCH_CONFIG.friendReadyTimeoutMs
        : LIVE_MATCH_CONFIG.readyTimeoutMs,
  });

  const botSchedules: Record<number, BotRoundSchedule> | undefined = p1.isBot
    ? {
        1: generateSmartBotRoundSchedule({
          roundNumber: 1,
          recentTimesMsPerLetter: p0.recentTimes ?? [],
          letterCount,
          sequenceMode,
          seed: `${roundSeed}:bot`,
        }),
      }
    : undefined;

  return {
    matchId: params.matchId,
    ruleId,
    explainerClipId,
    dayKey: params.dayKey,
    mode: params.mode,
    queueOrigin: params.queueOrigin,
    unrankedBotFallback: params.unrankedBotFallback,
    duelKind,
    sequenceMode,
    seriesFormat,
    runs,
    letterCount,
    roundLimitMs,
    ...(clickOnly ? { clickOnly: true } : {}),
    ...(mirrored ? { mirrored: true } : {}),
    ...(suddenDeath ? { suddenDeath: true } : {}),
    ...(handicapEnabled ? { handicapEnabled: true } : {}),
    ...(tugOfWar ? { tugOfWar: true } : {}),
    ...(stealOnMistake ? { stealOnMistake: true } : {}),
    ...(pressureShrink ? { pressureShrink: true } : {}),
    ...(mixedBo7 ? { mixedBo7: true } : {}),
    ...(params.taunts ? { taunts: params.taunts } : {}),
    status: readyInit.status,
    players: [p0, p1],
    playerIds: [p0.userId, p1.userId],
    readyBy: readyInit.readyBy,
    ...(readyInit.awayBy ? { awayBy: readyInit.awayBy } : {}),
    ...(readyInit.awayDeadlineAt ? { awayDeadlineAt: readyInit.awayDeadlineAt } : {}),
    readyDeadlineAt: readyInit.readyDeadlineAt,
    scores: {
      [p0.userId]: 0,
      [p1.userId]: 0,
    },
    currentRound: 1,
    roundStartAt: 0,
    roundSeed,
    sequence,
    submissions: {},
    roundHistory: [],
    winnerUserId: null,
    botSchedules,
    lastHeartbeatAt: {
      [p0.userId]: nowMs,
      [p1.userId]: nowMs,
    },
    lastProgressAt: {
      [p0.userId]: nowMs,
      [p1.userId]: nowMs,
    },
    lastProgressIndex: {
      [p0.userId]: 0,
      [p1.userId]: 0,
    },
    createdAt: nowMs,
    updatedAt: nowMs,
  };
}

async function broadcastMatchFound(match: MatchState): Promise<void> {
  const matchChannel = getMatchRealtimeChannel(match.matchId);
  const sends: Promise<void>[] = [
    realtime.send(matchChannel, {
      type: 'match_found',
      match,
    }),
  ];

  for (const player of match.players) {
    if (!player.isBot) {
      sends.push(
        realtime.send(getUserRealtimeChannel(player.userId), {
          type: 'match_found',
          matchId: match.matchId,
          match,
        })
      );
    }
  }
  await Promise.all(sends);
}

async function pruneStaleQueueEntries(
  queueKey: string,
  nowMs: number
): Promise<QueueMeta[]> {
  const members = await redis.zRange(queueKey, 0, 100, { by: 'rank' });
  const staleIds: string[] = [];
  const validMetas: QueueMeta[] = [];

  await Promise.all(
    members.map(async (m) => {
      const raw = await redis.get(REDIS_KEYS.queueMeta(m.member));
      if (!raw) {
        staleIds.push(m.member);
        return;
      }
      try {
        const meta = JSON.parse(raw) as QueueMeta;
        if (nowMs - meta.joinedAt > MATCHMAKING_CONFIG.staleQueueEntryMs) {
          staleIds.push(m.member);
        } else {
          validMetas.push(meta);
        }
      } catch {
        staleIds.push(m.member);
      }
    })
  );

  if (staleIds.length > 0) {
    await redis.zRem(queueKey, staleIds);
    await Promise.all(staleIds.map((uid) => redis.del(REDIS_KEYS.queueMeta(uid))));
  }

  return validMetas;
}

async function tryPairHuman(selfMeta: QueueMeta, nowMs: number): Promise<MatchState | null> {
  const queueKey = REDIS_KEYS.queue(selfMeta.queue, selfMeta.dayKey);
  const candidates = await pruneStaleQueueEntries(queueKey, nowMs);

  const others = candidates
    .filter((c) => c.userId !== selfMeta.userId)
    .sort((a, b) => Math.abs(a.rating - selfMeta.rating) - Math.abs(b.rating - selfMeta.rating));

  const selfWait = nowMs - selfMeta.joinedAt;

  for (const candidate of others) {
    if (candidate.queue !== selfMeta.queue || candidate.dayKey !== selfMeta.dayKey) {
      continue;
    }

    const candWait = nowMs - candidate.joinedAt;
    const maxGap = Math.max(getAllowedEloGap(selfWait), getAllowedEloGap(candWait));
    if (Math.abs(candidate.rating - selfMeta.rating) > maxGap) {
      continue;
    }

    const selfMetaKey = REDIS_KEYS.queueMeta(selfMeta.userId);
    const candMetaKey = REDIS_KEYS.queueMeta(candidate.userId);
    const selfMatchKey = REDIS_KEYS.userMatch(selfMeta.userId);
    const candMatchKey = REDIS_KEYS.userMatch(candidate.userId);

    const txn = await redis.watch(selfMetaKey, candMetaKey, selfMatchKey, candMatchKey);
    const [freshSelf, freshCand, existingSelfMatch, existingCandMatch] = await Promise.all([
      redis.get(selfMetaKey),
      redis.get(candMetaKey),
      redis.get(selfMatchKey),
      redis.get(candMatchKey),
    ]);

    if (!freshSelf || !freshCand || existingSelfMatch || existingCandMatch) {
      await txn.unwatch();
      continue;
    }

    const lockedSchedule =
      selfMeta.queue === 'duel-daily' ? await getOrLockDailySchedule(selfMeta.dayKey) : null;
    const duelSpecOverride = lockedSchedule
      ? getDuelChallengeByRuleId(lockedSchedule.duelRuleId, lockedSchedule.soloRuleId)
      : undefined;

    let freshCandMeta = candidate;
    try {
      freshCandMeta = JSON.parse(freshCand) as QueueMeta;
    } catch {
      // use candidate
    }
    const awayBy: Record<string, boolean> = {};
    if (selfMeta.away) awayBy[selfMeta.userId] = true;
    if (freshCandMeta.away) awayBy[candidate.userId] = true;

    const matchId = createRandomId('m');
    const match = buildInitialMatchState({
      matchId,
      dayKey: selfMeta.dayKey,
      mode: selfMeta.queue === 'ranked' ? 'ranked' : 'duel-daily',
      queueOrigin: selfMeta.queue,
      unrankedBotFallback: false,
      players: [selfMeta, candidate],
      duelSpecOverride,
      awayBy: Object.keys(awayBy).length > 0 ? awayBy : undefined,
      nowMs,
    });

    const ttlDate = new Date(nowMs + LIVE_MATCH_CONFIG.matchRedisTtlSec * 1000);

    await txn.multi();
    await txn.zRem(queueKey, [selfMeta.userId, candidate.userId]);
    await txn.del(selfMetaKey);
    await txn.del(candMetaKey);
    await txn.set(REDIS_KEYS.match(matchId), JSON.stringify(match), { expiration: ttlDate });
    await txn.set(selfMatchKey, matchId, { expiration: ttlDate });
    await txn.set(candMatchKey, matchId, { expiration: ttlDate });

    const execResult = await txn.exec();
    if (execResult) {
      await redis.zAdd(REDIS_KEYS.activeMatches, { member: matchId, score: nowMs });
      await broadcastMatchFound(match);
      return match;
    }
  }

  return null;
}

async function spawnSmartBotMatch(selfMeta: QueueMeta, nowMs: number): Promise<MatchState | null> {
  const queueKey = REDIS_KEYS.queue(selfMeta.queue, selfMeta.dayKey);
  const selfMetaKey = REDIS_KEYS.queueMeta(selfMeta.userId);
  const selfMatchKey = REDIS_KEYS.userMatch(selfMeta.userId);

  const txn = await redis.watch(selfMetaKey, selfMatchKey);
  const [freshSelf, existingMatchId] = await Promise.all([
    redis.get(selfMetaKey),
    redis.get(selfMatchKey),
  ]);

  if (existingMatchId) {
    await txn.unwatch();
    const raw = await redis.get(REDIS_KEYS.match(existingMatchId));
    if (raw) return JSON.parse(raw) as MatchState;
    return null;
  }

  if (!freshSelf) {
    await txn.unwatch();
    return null;
  }

  const matchId = createRandomId('m');
  const basisPerLetter = computeSmartBotMsPerLetter(selfMeta.recentTimes ?? []);
  const estimatedElo =
    selfMeta.queue === 'ranked'
      ? selfMeta.rating
      : Math.max(750, Math.min(2050, Math.round(1000 + (6300 - basisPerLetter * 26) * 0.28)));
  const botParticipant: QueueParticipant = {
    userId: `bot-smart-${matchId}`,
    username: pickSmartBotName(matchId),
    snoovatarUrl: null,
    countryCode: selfMeta.countryCode,
    rating: estimatedElo,
    isBot: true,
  };

  const unrankedCutoff =
    selfMeta.queue === 'ranked' && selfMeta.rating >= ELO_CONFIG.botCutoffElo;

  const lockedSchedule =
    selfMeta.queue === 'duel-daily' ? await getOrLockDailySchedule(selfMeta.dayKey) : null;
  const duelSpecOverride = lockedSchedule
    ? getDuelChallengeByRuleId(lockedSchedule.duelRuleId, lockedSchedule.soloRuleId)
    : undefined;

  const awayBy = selfMeta.away ? { [selfMeta.userId]: true } : undefined;
  const match = buildInitialMatchState({
    matchId,
    dayKey: selfMeta.dayKey,
    mode: selfMeta.queue === 'ranked' ? 'ranked' : 'duel-daily',
    queueOrigin: selfMeta.queue,
    unrankedBotFallback: unrankedCutoff,
    players: [selfMeta, botParticipant],
    duelSpecOverride,
    awayBy,
    nowMs,
  });

  const ttlDate = new Date(nowMs + LIVE_MATCH_CONFIG.matchRedisTtlSec * 1000);
  await txn.multi();
  await txn.zRem(queueKey, [selfMeta.userId]);
  await txn.del(selfMetaKey);
  await txn.set(REDIS_KEYS.match(matchId), JSON.stringify(match), { expiration: ttlDate });
  await txn.set(selfMatchKey, matchId, { expiration: ttlDate });

  const execRes = await txn.exec();
  if (!execRes) return null;

  await redis.zAdd(REDIS_KEYS.activeMatches, { member: matchId, score: nowMs });
  await broadcastMatchFound(match);
  return match;
}

export async function joinMatchmakingQueue(
  participant: QueueParticipant,
  queue: QueueType,
  opts?: { away?: boolean | undefined }
): Promise<QueueStatusResponse> {
  const nowMs = Date.now();
  const dayKey = getUtcDayKey(nowMs);

  // Clear stale finished match mapping before queuing
  const existingMatchId = await redis.get(REDIS_KEYS.userMatch(participant.userId));
  if (existingMatchId) {
    const rawMatch = await redis.get(REDIS_KEYS.match(existingMatchId));
    if (rawMatch) {
      const m = JSON.parse(rawMatch) as MatchState;
      if (m.status !== 'finished' && m.status !== 'cancelled') {
        return { status: 'matched', queue, waitedMs: 0, match: m };
      }
    }
    await redis.del(REDIS_KEYS.userMatch(participant.userId));
  }

  // Preserve original joinedAt if already waiting in the same queue on this day
  let preservedJoinedAt = nowMs;
  const existingRawMeta = await redis.get(REDIS_KEYS.queueMeta(participant.userId));
  if (existingRawMeta) {
    try {
      const existingMeta = JSON.parse(existingRawMeta) as QueueMeta;
      if (
        existingMeta.queue === queue &&
        existingMeta.dayKey === dayKey &&
        nowMs - existingMeta.joinedAt < MATCHMAKING_CONFIG.staleQueueEntryMs
      ) {
        preservedJoinedAt = existingMeta.joinedAt;
      }
    } catch {
      // ignore corrupted entry
    }
  }

  // Also refresh latest rating / recentTimes cleanly
  await getOrCreateProfile({
    userId: participant.userId,
    username: participant.username,
    snoovatarUrl: participant.snoovatarUrl,
  });

  const meta: QueueMeta = {
    ...participant,
    queue,
    dayKey,
    joinedAt: preservedJoinedAt,
    away: Boolean(opts?.away),
  };

  const queueKey = REDIS_KEYS.queue(queue, dayKey);
  await Promise.all([
    redis.zAdd(queueKey, { member: participant.userId, score: participant.rating }),
    redis.set(REDIS_KEYS.queueMeta(participant.userId), JSON.stringify(meta), {
      expiration: new Date(nowMs + MATCHMAKING_CONFIG.staleQueueEntryMs + 10_000),
    }),
  ]);

  const paired = await tryPairHuman(meta, nowMs);
  if (paired) {
    return {
      status: 'matched',
      queue,
      waitedMs: Math.max(0, nowMs - preservedJoinedAt),
      match: paired,
    };
  }

  return { status: 'queued', queue, waitedMs: Math.max(0, nowMs - preservedJoinedAt) };
}

export async function pollQueueStatus(
  userId: string,
  opts?: { away?: boolean | undefined }
): Promise<QueueStatusResponse> {
  const nowMs = Date.now();
  const existingMatchId = await redis.get(REDIS_KEYS.userMatch(userId));
  if (existingMatchId) {
    const rawMatch = await redis.get(REDIS_KEYS.match(existingMatchId));
    if (rawMatch) {
      const match = JSON.parse(rawMatch) as MatchState;
      if (match.status !== 'finished' && match.status !== 'cancelled') {
        return {
          status: 'matched',
          queue: match.queueOrigin === 'friend' ? null : match.queueOrigin,
          waitedMs: 0,
          match,
        };
      }
    }
    await redis.del(REDIS_KEYS.userMatch(userId));
  }

  const rawMeta = await redis.get(REDIS_KEYS.queueMeta(userId));
  if (!rawMeta) {
    return { status: 'idle', queue: null, waitedMs: 0 };
  }

  const meta = JSON.parse(rawMeta) as QueueMeta;
  if (typeof opts?.away === 'boolean' && Boolean(meta.away) !== opts.away) {
    meta.away = opts.away;
    await redis.set(REDIS_KEYS.queueMeta(userId), JSON.stringify(meta), {
      expiration: new Date(nowMs + MATCHMAKING_CONFIG.staleQueueEntryMs + 10_000),
    });
  }
  const paired = await tryPairHuman(meta, nowMs);
  if (paired) {
    return {
      status: 'matched',
      queue: meta.queue,
      waitedMs: Math.max(0, nowMs - meta.joinedAt),
      match: paired,
    };
  }

  const waitedMs = Math.max(0, nowMs - meta.joinedAt);
  if (meta.queue === 'ranked') {
    if (waitedMs >= MATCHMAKING_CONFIG.rankedBotOfferWaitMs) {
      return {
        status: 'bot-available',
        queue: meta.queue,
        waitedMs,
      };
    }
  } else if (waitedMs >= MATCHMAKING_CONFIG.botFallbackWaitMs) {
    const botMatch = await spawnSmartBotMatch(meta, nowMs);
    if (botMatch) {
      return {
        status: 'matched',
        queue: meta.queue,
        waitedMs,
        match: botMatch,
      };
    }
  }

  return {
    status: 'queued',
    queue: meta.queue,
    waitedMs,
  };
}

export async function requeueParticipantAfterCancel(params: {
  participant: QueueParticipant;
  queue: QueueType;
  dayKey: string;
}): Promise<void> {
  const nowMs = Date.now();
  const meta: QueueMeta = {
    ...params.participant,
    queue: params.queue,
    dayKey: params.dayKey,
    joinedAt: nowMs,
    away: false,
  };
  const queueKey = REDIS_KEYS.queue(params.queue, params.dayKey);
  await Promise.all([
    redis.zAdd(queueKey, { member: params.participant.userId, score: params.participant.rating }),
    redis.set(REDIS_KEYS.queueMeta(params.participant.userId), JSON.stringify(meta), {
      expiration: new Date(nowMs + MATCHMAKING_CONFIG.staleQueueEntryMs + 10_000),
    }),
  ]);
}

export async function acceptOfferedBotMatch(userId: string): Promise<MatchState | null> {
  const nowMs = Date.now();
  const rawMeta = await redis.get(REDIS_KEYS.queueMeta(userId));
  if (!rawMeta) return null;
  const meta = JSON.parse(rawMeta) as QueueMeta;
  const waitedMs = Math.max(0, nowMs - meta.joinedAt);
  const threshold =
    meta.queue === 'ranked'
      ? MATCHMAKING_CONFIG.rankedBotOfferWaitMs
      : MATCHMAKING_CONFIG.botFallbackWaitMs;
  if (waitedMs < threshold - 1000) {
    return null;
  }
  return spawnSmartBotMatch(meta, nowMs);
}

export async function leaveMatchmakingQueue(userId: string): Promise<void> {
  const rawMeta = await redis.get(REDIS_KEYS.queueMeta(userId));
  if (rawMeta) {
    try {
      const meta = JSON.parse(rawMeta) as QueueMeta;
      await redis.zRem(REDIS_KEYS.queue(meta.queue, meta.dayKey), [userId]);
    } catch {
      // ignore
    }
  }
  const dayKey = getUtcDayKey();
  await Promise.all([
    redis.zRem('queue:ranked', [userId]),
    redis.zRem(REDIS_KEYS.queue('duel-daily', dayKey), [userId]),
    redis.del(REDIS_KEYS.queueMeta(userId)),
  ]);
}

function generateRoomCode(): string {
  const chars = FRIEND_ROOM_CONFIG.codeAlphabet;
  const bytes = new Uint8Array(FRIEND_ROOM_CONFIG.codeLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => chars[b % chars.length] ?? 'A').join('');
}

export async function createFriendRoom(
  host: QueueParticipant,
  sequenceMode: SequenceMode,
  seriesFormat: 3 | 5,
  taunts?: FriendTauntConfig | undefined
): Promise<FriendRoom> {
  const nowMs = Date.now();
  let code = generateRoomCode();
  for (let i = 0; i < 6; i++) {
    const exists = await redis.get(REDIS_KEYS.room(code));
    if (!exists) break;
    code = generateRoomCode();
  }

  const ruleId =
    sequenceMode === 'reverse'
      ? 'custom:reverse'
      : sequenceMode === 'shuffled'
        ? 'duel:random-letters'
        : 'custom:classic';
  const pbGhost = await getUserRulePbGhost(host.userId, ruleId).catch(() => null);

  const room: FriendRoom = {
    code,
    host,
    sequenceMode,
    seriesFormat,
    matchId: null,
    createdAt: nowMs,
    expiresAt: nowMs + FRIEND_ROOM_CONFIG.ttlSec * 1000,
    ...(pbGhost
      ? {
          hostGhost: {
            userId: pbGhost.userId,
            username: pbGhost.username,
            snoovatarUrl: pbGhost.snoovatarUrl,
            totalMs: pbGhost.timeMs,
            offsetsMs: pbGhost.offsetsMs,
            isBot: false,
          },
        }
      : {}),
    ...(taunts ? { taunts } : {}),
  };

  await redis.set(REDIS_KEYS.room(code), JSON.stringify(room), {
    expiration: new Date(nowMs + FRIEND_ROOM_CONFIG.ttlSec * 1000),
  });

  return room;
}

const ROOM_CODE_RE = /^[A-Z0-9]{5}$/;
const USER_ID_RE = /^t2_[a-z0-9_-]{2,40}$/i;

export async function getFriendRoomStatus(
  code: string
): Promise<{ room: FriendRoom | null; match: MatchState | null }> {
  const cleaned = code.trim().toUpperCase();
  if (!ROOM_CODE_RE.test(cleaned)) return { room: null, match: null };
  const raw = await redis.get(REDIS_KEYS.room(cleaned));
  if (!raw) return { room: null, match: null };
  let room: FriendRoom;
  try {
    room = JSON.parse(raw) as FriendRoom;
  } catch {
    return { room: null, match: null };
  }
  if (!room.matchId) {
    return { room, match: null };
  }
  const matchRaw = await redis.get(REDIS_KEYS.match(room.matchId));
  let match: MatchState | null = null;
  if (matchRaw) {
    try {
      match = JSON.parse(matchRaw) as MatchState;
    } catch {
      match = null;
    }
  }
  return { room, match };
}

export async function joinFriendRoom(
  guest: QueueParticipant,
  rawCode: string
): Promise<{ ok: true; match: MatchState } | { ok: false; error: string }> {
  const code = rawCode.trim().toUpperCase();
  if (!ROOM_CODE_RE.test(code)) {
    return { ok: false, error: `Enter a valid ${FRIEND_ROOM_CONFIG.codeLength}-character room code.` };
  }

  const roomKey = REDIS_KEYS.room(code);
  const txn = await redis.watch(roomKey);
  const raw = await redis.get(roomKey);
  if (!raw) {
    await txn.unwatch();
    return { ok: false, error: 'Room not found or expired.' };
  }

  const room = JSON.parse(raw) as FriendRoom;
  if (room.host.userId === guest.userId) {
    await txn.unwatch();
    return { ok: false, error: 'You cannot join your own Friend Duel room.' };
  }
  if (room.matchId) {
    await txn.unwatch();
    return { ok: false, error: 'This room has already started a match.' };
  }

  const nowMs = Date.now();
  const matchId = createRandomId('fr');
  const match = buildInitialMatchState({
    matchId,
    dayKey: getUtcDayKey(nowMs),
    mode: 'friend',
    queueOrigin: 'friend',
    unrankedBotFallback: false,
    players: [room.host, guest],
    sequenceModeOverride: room.sequenceMode,
    seriesFormatOverride: room.seriesFormat,
    taunts: room.taunts,
    nowMs,
  });

  const updatedRoom: FriendRoom = { ...room, matchId };
  const ttlDate = new Date(nowMs + LIVE_MATCH_CONFIG.matchRedisTtlSec * 1000);

  await txn.multi();
  await txn.set(roomKey, JSON.stringify(updatedRoom), {
    expiration: new Date(room.createdAt + FRIEND_ROOM_CONFIG.ttlSec * 1000),
  });
  await txn.set(REDIS_KEYS.match(matchId), JSON.stringify(match), { expiration: ttlDate });
  await txn.set(REDIS_KEYS.userMatch(room.host.userId), matchId, { expiration: ttlDate });
  await txn.set(REDIS_KEYS.userMatch(guest.userId), matchId, { expiration: ttlDate });

  const execRes = await txn.exec();
  if (!execRes) {
    return { ok: false, error: 'Room state changed. Try joining again.' };
  }

  await redis.zAdd(REDIS_KEYS.activeMatches, { member: matchId, score: nowMs });
  await Promise.all([
    broadcastMatchFound(match),
    realtime.send(getUserRealtimeChannel(room.host.userId), {
      type: 'friend_joined',
      code,
      matchId,
      match,
    }),
  ]);

  return { ok: true, match };
}

export async function saveFriendRoomGhost(params: {
  code: string;
  userId: string;
  username: string;
  snoovatarUrl: string | null;
  timeMs?: number | undefined;
  keyLog: KeyLogEntry[];
  letterCount?: number | undefined;
  practiceGuideUsed?: boolean | undefined;
}): Promise<{ ok: true; room: FriendRoom; ghost: GhostRun } | { ok: false; error: string }> {
  if (params.practiceGuideUsed) {
    return { ok: false, error: 'Turn off the keyboard guide to record a ghost run.' };
  }
  const cleaned = params.code.trim().toUpperCase();
  if (!ROOM_CODE_RE.test(cleaned)) {
    return { ok: false, error: 'Invalid friend room code.' };
  }
  const roomKey = REDIS_KEYS.room(cleaned);
  const raw = await redis.get(roomKey);
  if (!raw) {
    return { ok: false, error: 'Friend room expired or not found.' };
  }
  let room: FriendRoom;
  try {
    room = JSON.parse(raw) as FriendRoom;
  } catch {
    return { ok: false, error: 'Friend room data unavailable.' };
  }

  // Only the room host or the room's guest (if unclaimed or already this user) may save a ghost
  if (
    params.userId !== room.host.userId &&
    room.guestGhost &&
    room.guestGhost.userId !== params.userId
  ) {
    return { ok: false, error: 'Only room participants can record a ghost for this room.' };
  }

  const nowMs = Date.now();
  const expectedLength = GAME_CONFIG.alphabetLength;
  const validation = validateKeyLog({
    keyLog: params.keyLog,
    expectedLength,
    startedAtMs: room.createdAt,
    serverNowMs: nowMs,
    falseStarted: false,
  });
  if (!validation.valid || !validation.completed || validation.timeMs === null) {
    return { ok: false, error: 'Invalid or incomplete ghost keystroke log.' };
  }
  if (validation.flaggedUnverified) {
    return { ok: false, error: 'Run speed could not be verified for ghost recording.' };
  }

  const offsetsMs = extractOffsetsFromKeyLog(params.keyLog);
  if (offsetsMs.length !== expectedLength) {
    return { ok: false, error: 'Invalid ghost timing offsets.' };
  }
  const ghost: GhostRun = {
    userId: params.userId,
    username: params.username,
    snoovatarUrl: params.snoovatarUrl,
    totalMs: validation.timeMs,
    offsetsMs,
    isBot: false,
  };

  if (params.userId === room.host.userId) {
    room.hostGhost = ghost;
  } else {
    room.guestGhost = ghost;
  }

  // NOTE: Do NOT write untokenized friend-room ghosts into permanent official `pbghost` records.
  const expMs = Math.max(nowMs + 3600_000, room.expiresAt ?? room.createdAt + FRIEND_ROOM_CONFIG.ttlSec * 1000);
  await redis.set(roomKey, JSON.stringify(room), { expiration: new Date(expMs) });
  return { ok: true, room, ghost };
}

export async function getOrBuildFriendOfflineGhost(params: {
  code?: string | undefined;
  opponentUserId?: string | undefined;
  opponentUsername?: string | undefined;
  opponentSnoovatarUrl?: string | null | undefined;
  viewerUserId: string;
  sequenceMode: SequenceMode;
}): Promise<{ ghost: GhostRun; hasRealGhost: boolean; taunts?: FriendTauntConfig | undefined }> {
  let roomTaunts: FriendTauntConfig | undefined;
  const cleaned = params.code?.trim().toUpperCase();
  if (cleaned && ROOM_CODE_RE.test(cleaned)) {
    const raw = await redis.get(REDIS_KEYS.room(cleaned));
    if (raw) {
      try {
        const room = JSON.parse(raw) as FriendRoom;
        roomTaunts = room.taunts;
        const roomGhost =
          params.viewerUserId === room.host.userId ? room.guestGhost : room.hostGhost;
        if (roomGhost) {
          return { ghost: roomGhost, hasRealGhost: true, taunts: roomTaunts };
        }
        if (!params.opponentUserId && params.viewerUserId !== room.host.userId) {
          params.opponentUserId = room.host.userId;
          params.opponentUsername = room.host.username;
          params.opponentSnoovatarUrl = room.host.snoovatarUrl;
        }
      } catch {
        // Ignore malformed room payload
      }
    }
  }

  const oppId = params.opponentUserId?.trim();
  const pbRuleId =
    params.sequenceMode === 'reverse'
      ? 'custom:reverse'
      : params.sequenceMode === 'shuffled'
        ? 'duel:random-letters'
        : 'custom:classic';
  if (oppId && USER_ID_RE.test(oppId)) {
    const rulePb = await getUserRulePbGhost(oppId, pbRuleId).catch(() => null);
    if (rulePb) {
      return {
        hasRealGhost: true,
        taunts: roomTaunts,
        ghost: {
          userId: rulePb.userId,
          username: rulePb.username,
          snoovatarUrl: rulePb.snoovatarUrl,
          totalMs: rulePb.timeMs,
          offsetsMs: rulePb.offsetsMs,
          isBot: false,
        },
      };
    }

    // Read-only lookup: NEVER call getOrCreateProfile with client-supplied opponent fields!
    const oppProf = await getProfile(oppId).catch(() => null);
    if (oppProf?.sprintPbMs && oppProf.pbOffsetsMs && oppProf.pbOffsetsMs.length > 0) {
      return {
        hasRealGhost: true,
        taunts: roomTaunts,
        ghost: {
          userId: oppProf.userId,
          username: oppProf.username,
          snoovatarUrl: oppProf.snoovatarUrl,
          totalMs: oppProf.sprintPbMs,
          offsetsMs: oppProf.pbOffsetsMs,
          isBot: false,
        },
      };
    }
  }

  const parMs = params.sequenceMode === 'reverse' ? PAR_MS.reverse : params.sequenceMode === 'shuffled' ? PAR_MS.shuffled : PAR_MS.classic;
  const targetMs = Math.max(parMs, 15_500);
  return {
    hasRealGhost: false,
    taunts: roomTaunts,
    ghost: {
      userId: oppId ?? 'friend:ghost',
      username: params.opponentUsername ?? 'Friend',
      snoovatarUrl: params.opponentSnoovatarUrl ?? null,
      totalMs: targetMs,
      offsetsMs: buildBotGhostOffsets(targetMs, GAME_CONFIG.alphabetLength),
      isBot: false,
    },
  };
}
