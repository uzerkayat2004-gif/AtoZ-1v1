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
  nowMs: number;
  readyTimeoutMs?: number | undefined;
}): ReadyCountdownState {
  const timeoutMs = params.readyTimeoutMs ?? LIVE_MATCH_CONFIG.readyTimeoutMs;
  const botSet = new Set(params.botUserIds ?? []);
  const readyBy: Record<string, boolean> = {};
  for (const uid of params.playerIds) {
    readyBy[uid] = botSet.has(uid);
  }

  return {
    status: 'ready-check',
    playerIds: params.playerIds,
    readyBy,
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

  if (nowMs >= state.readyDeadlineAt) {
    if (state.status === 'ready-check') {
      return {
        ...state,
        status: 'cancelled',
        cancelReason: 'ready-timeout',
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

  const nextReadyBy = { ...effectiveReadyBy, [userId]: true };
  if (areAllPlayersReady(state.playerIds, nextReadyBy)) {
    return {
      ...state,
      status: 'countdown',
      readyBy: nextReadyBy,
      roundStartAt: nowMs + cdMs,
    };
  }

  return {
    ...state,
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
    if (areAllPlayersReady(state.playerIds, state.readyBy)) {
      return {
        ...state,
        status: 'countdown',
        roundStartAt:
          state.roundStartAt > 0
            ? state.roundStartAt
            : nowMs + LIVE_MATCH_CONFIG.readyCountdownMs,
      };
    }
    if (nowMs >= state.readyDeadlineAt) {
      return {
        ...state,
        status: 'cancelled',
        cancelReason: 'ready-timeout',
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
