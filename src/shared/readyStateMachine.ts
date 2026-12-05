import { LIVE_MATCH_CONFIG } from './config';

export const BOT_READY_DELAY_MIN_MS = 900;
export const BOT_READY_DELAY_MAX_MS = 2200;

export function pickBotReadyDelayMs(): number {
  return (
    BOT_READY_DELAY_MIN_MS +
    Math.floor(Math.random() * (BOT_READY_DELAY_MAX_MS - BOT_READY_DELAY_MIN_MS + 1))
  );
}

export type ReadyMatchPhase =
  | 'ready-check'
  | 'countdown'
  | 'racing'
  | 'round-over'
  | 'finished'
  | 'cancelled';

export type ReadyCountdownState = {
  status: ReadyMatchPhase;
  playerIds: readonly [string, string];
  readyBy: Record<string, boolean>;
  awayBy?: Record<string, boolean> | undefined;
  awayDeadlineAt?: number | undefined;
  botReadyAtByUser?: Record<string, number> | undefined;
  readyDeadlineAt: number;
  roundStartAt: number;
  cancelReason?: string | undefined;
};

function applyElapsedBotReady(
  readyBy: Record<string, boolean>,
  botReadyAtByUser: Record<string, number> | undefined,
  nowMs: number
): Record<string, boolean> {
  if (!botReadyAtByUser) return readyBy;
  let next: Record<string, boolean> | null = null;
  for (const [uid, readyAt] of Object.entries(botReadyAtByUser)) {
    if (!readyBy[uid] && readyAt > 0 && nowMs >= readyAt) {
      if (!next) next = { ...readyBy };
      next[uid] = true;
    }
  }
  return next ?? readyBy;
}

export function createInitialReadyState(params: {
  playerIds: readonly [string, string];
  botUserIds?: readonly string[] | undefined;
  awayBy?: Record<string, boolean> | undefined;
  nowMs: number;
  readyTimeoutMs?: number | undefined;
}): ReadyCountdownState {
  const awayMap: Record<string, boolean> = {};
  let hasAwayPlayer = false;
  if (params.awayBy) {
    for (const uid of params.playerIds) {
      if (params.awayBy[uid]) {
        awayMap[uid] = true;
        hasAwayPlayer = true;
      }
    }
  }
  const timeoutMs = hasAwayPlayer
    ? LIVE_MATCH_CONFIG.awayCancelMs
    : (params.readyTimeoutMs ?? LIVE_MATCH_CONFIG.readyTimeoutMs);
  const botSet = new Set(params.botUserIds ?? []);
  const readyBy: Record<string, boolean> = {};
  for (const uid of params.playerIds) {
    readyBy[uid] = botSet.has(uid);
  }

  return {
    status: 'ready-check',
    playerIds: params.playerIds,
    readyBy,
    ...(hasAwayPlayer ? { awayBy: awayMap, awayDeadlineAt: params.nowMs + LIVE_MATCH_CONFIG.awayCancelMs } : {}),
    readyDeadlineAt: params.nowMs + timeoutMs,
    roundStartAt: 0,
  };
}

/**
 * Starts an inter-round break between rounds of multi-round matches.
 * Both players (including bots / async opponents) start UNREADY; bots confirm Ready after
 * a short realistic delay (900-2200ms) or the round auto-starts once the break timer hits 0.
 */
export function createInterRoundBreakState(params: {
  playerIds: readonly [string, string];
  botUserIds?: readonly string[] | undefined;
  nowMs: number;
  breakDurationMs?: number | undefined;
  botReadyDelayMs?: number | undefined;
}): ReadyCountdownState {
  const breakMs = params.breakDurationMs ?? LIVE_MATCH_CONFIG.interRoundBreakMs;
  const botSet = new Set(params.botUserIds ?? []);
  const readyBy: Record<string, boolean> = {};
  const botReadyAtByUser: Record<string, number> = {};
  for (const uid of params.playerIds) {
    readyBy[uid] = false;
    if (botSet.has(uid)) {
      const delay = params.botReadyDelayMs ?? pickBotReadyDelayMs();
      botReadyAtByUser[uid] = params.nowMs + Math.max(0, delay);
    }
  }

  return {
    status: 'round-over',
    playerIds: params.playerIds,
    readyBy,
    ...(Object.keys(botReadyAtByUser).length > 0 ? { botReadyAtByUser } : {}),
    readyDeadlineAt: params.nowMs + breakMs,
    roundStartAt: 0,
  };
}

export function areAllPlayersReady(
  playerIds: readonly [string, string],
  readyBy: Readonly<Record<string, boolean>>
): boolean {
  return playerIds.every((uid) => Boolean(readyBy[uid]));
}

export function markPlayerReadyInState(params: {
  state: ReadyCountdownState;
  userId: string;
  nowMs: number;
  countdownMs?: number | undefined;
}): ReadyCountdownState {
  const { state, userId, nowMs } = params;
  if (state.status !== 'ready-check' && state.status !== 'round-over') {
    return state;
  }
  if (state.status === 'round-over' && state.roundStartAt > 0) {
    return state;
  }
  if (!state.playerIds.includes(userId)) {
    return state;
  }

  const cdMs = params.countdownMs ?? LIVE_MATCH_CONFIG.readyCountdownMs;

  const effectiveReadyBy = applyElapsedBotReady(state.readyBy, state.botReadyAtByUser, nowMs);
  const effectiveDeadline =
    state.awayDeadlineAt && state.awayDeadlineAt > 0
      ? Math.min(state.readyDeadlineAt, state.awayDeadlineAt)
      : state.readyDeadlineAt;

  if (nowMs >= effectiveDeadline) {
    if (state.status === 'ready-check') {
      const hadAway =
        Object.values(state.awayBy ?? {}).some(Boolean) ||
        Boolean(state.awayDeadlineAt && nowMs >= state.awayDeadlineAt);
      return {
        ...state,
        status: 'cancelled',
        cancelReason: hadAway ? 'away-timeout' : 'ready-timeout',
      };
    }
    // Inter-round break elapsed -> start the 5-second countdown automatically
    return {
      ...state,
      status: 'countdown',
      readyBy: { ...effectiveReadyBy, [userId]: true },
      roundStartAt: nowMs + cdMs,
    };
  }

  const nextAwayBy = state.awayBy ? { ...state.awayBy, [userId]: false } : undefined;
  const anyRemainingAway = Boolean(
    nextAwayBy && state.playerIds.some((uid) => Boolean(nextAwayBy[uid]))
  );
  const nextReadyBy = { ...effectiveReadyBy, [userId]: true };
  if (areAllPlayersReady(state.playerIds, nextReadyBy) && !anyRemainingAway) {
    return {
      ...state,
      ...(nextAwayBy ? { awayBy: nextAwayBy } : {}),
      awayDeadlineAt: undefined,
      status: 'countdown',
      readyBy: nextReadyBy,
      roundStartAt: nowMs + cdMs,
    };
  }

  return {
    ...state,
    ...(nextAwayBy ? { awayBy: nextAwayBy } : {}),
    ...(!anyRemainingAway ? { awayDeadlineAt: undefined } : {}),
    readyBy: nextReadyBy,
  };
}

export function markPlayerPresenceInState(params: {
  state: ReadyCountdownState;
  userId: string;
  hidden: boolean;
  botUserIds?: readonly string[] | undefined;
  nowMs: number;
  countdownMs?: number | undefined;
}): ReadyCountdownState {
  const { state, userId, hidden, nowMs } = params;
  if (!state.playerIds.includes(userId)) return state;

  const prevAway = Boolean(state.awayBy?.[userId]);
  const nextAwayBy: Record<string, boolean> = {
    ...(state.awayBy ?? {}),
    [userId]: hidden,
  };
  const anyAway = state.playerIds.some((uid) => Boolean(nextAwayBy[uid]));

  if (state.status !== 'ready-check') {
    return {
      ...state,
      awayBy: nextAwayBy,
    };
  }

  const effectiveReadyBy = applyElapsedBotReady(state.readyBy, state.botReadyAtByUser, nowMs);
  if (hidden) {
    const awayDeadlineAt = state.awayDeadlineAt ?? nowMs + LIVE_MATCH_CONFIG.awayCancelMs;
    return {
      ...state,
      awayBy: nextAwayBy,
      awayDeadlineAt,
      readyDeadlineAt: Math.min(state.readyDeadlineAt, awayDeadlineAt),
      readyBy: { ...effectiveReadyBy, [userId]: false },
    };
  }

  const botSet = new Set(params.botUserIds ?? []);
  const vsBot = state.playerIds.some((uid) => botSet.has(uid));
  const shouldAutoReady = prevAway || vsBot;
  const nextReadyBy = shouldAutoReady ? { ...effectiveReadyBy, [userId]: true } : effectiveReadyBy;
  const cdMs = params.countdownMs ?? LIVE_MATCH_CONFIG.readyCountdownMs;

  if (!anyAway && areAllPlayersReady(state.playerIds, nextReadyBy)) {
    return {
      ...state,
      awayBy: nextAwayBy,
      awayDeadlineAt: undefined,
      readyBy: nextReadyBy,
      status: 'countdown',
      roundStartAt: nowMs + cdMs,
    };
  }

  return {
    ...state,
    awayBy: nextAwayBy,
    ...(anyAway
      ? {}
      : {
          awayDeadlineAt: undefined,
          readyDeadlineAt: Math.max(state.readyDeadlineAt, nowMs + LIVE_MATCH_CONFIG.readyTimeoutMs),
        }),
    readyBy: nextReadyBy,
  };
}

export function advanceReadyAndCountdownState(params: {
  state: ReadyCountdownState;
  nowMs: number;
  countdownMs?: number | undefined;
}): ReadyCountdownState {
  const { state, nowMs } = params;
  const breakCountdownMs = params.countdownMs ?? LIVE_MATCH_CONFIG.readyCountdownMs;
  const legacyCountdownMs = params.countdownMs ?? LIVE_MATCH_CONFIG.countdownMs;

  if (state.status === 'ready-check') {
    const anyAway = state.playerIds.some((uid) => Boolean(state.awayBy?.[uid]));
    if (areAllPlayersReady(state.playerIds, state.readyBy) && !anyAway) {
      return {
        ...state,
        status: 'countdown',
        roundStartAt:
          state.roundStartAt > 0
            ? state.roundStartAt
            : nowMs + LIVE_MATCH_CONFIG.readyCountdownMs,
      };
    }
    const effectiveDeadline =
      state.awayDeadlineAt && state.awayDeadlineAt > 0
        ? Math.min(state.readyDeadlineAt, state.awayDeadlineAt)
        : state.readyDeadlineAt;
    if (nowMs >= effectiveDeadline) {
      const hadAway =
        anyAway || Boolean(state.awayDeadlineAt && nowMs >= state.awayDeadlineAt);
      return {
        ...state,
        status: 'cancelled',
        cancelReason: hadAway ? 'away-timeout' : 'ready-timeout',
      };
    }
    return state;
  }

  if (state.status === 'round-over') {
    if (state.roundStartAt > 0) {
      if (nowMs >= state.roundStartAt) {
        return { ...state, status: 'racing' };
      }
      if (nowMs >= state.roundStartAt - legacyCountdownMs) {
        return { ...state, status: 'countdown' };
      }
      return state;
    }

    const effectiveReadyBy = applyElapsedBotReady(state.readyBy, state.botReadyAtByUser, nowMs);
    if (
      areAllPlayersReady(state.playerIds, effectiveReadyBy) ||
      nowMs >= state.readyDeadlineAt
    ) {
      return {
        ...state,
        readyBy: effectiveReadyBy,
        status: 'countdown',
        roundStartAt: nowMs + breakCountdownMs,
      };
    }
    if (effectiveReadyBy !== state.readyBy) {
      return {
        ...state,
        readyBy: effectiveReadyBy,
      };
    }
    return state;
  }

  if (state.status === 'countdown' && state.roundStartAt > 0 && nowMs >= state.roundStartAt) {
    return { ...state, status: 'racing' };
  }

  return state;
}

export function getCountdownNumber(
  roundStartAt: number,
  nowMs: number,
  maxSeconds: number
): number {
  const remaining = roundStartAt - nowMs;
  if (remaining <= 0) return 0;
  return Math.min(maxSeconds, Math.max(1, Math.ceil(remaining / 1000)));
}

export type ForfeitResolution = {
  changed: boolean;
  status: ReadyMatchPhase;
  winnerUserId: string | null;
  reason?: string | undefined;
};

/**
 * Leaving during ready-check cancels cleanly; leaving once countdown or play starts counts as a loss.
 */
export function resolveForfeitState(params: {
  status: ReadyMatchPhase;
  playerIds: readonly [string, string];
  leavingUserId: string;
}): ForfeitResolution {
  const { status, playerIds, leavingUserId } = params;
  if (!playerIds.includes(leavingUserId) || status === 'finished' || status === 'cancelled') {
    return { changed: false, status, winnerUserId: null };
  }
  if (status === 'ready-check') {
    return {
      changed: true,
      status: 'cancelled',
      winnerUserId: null,
      reason: 'player-left-ready',
    };
  }
  const opponentId = playerIds.find((id) => id !== leavingUserId) ?? null;
  return {
    changed: true,
    status: 'finished',
    winnerUserId: opponentId,
    reason: 'player-forfeit',
  };
}
