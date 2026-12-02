import { LIVE_MATCH_CONFIG } from './config';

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
  readyDeadlineAt: number;
  roundStartAt: number;
  cancelReason?: string | undefined;
};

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
 * Starts a 30-second inter-round break between rounds of multi-round matches.
 * Bots / async ghosts are marked ready right away; human players tap Ready or auto-start at 30s.
 */
export function createInterRoundBreakState(params: {
  playerIds: readonly [string, string];
  botUserIds?: readonly string[] | undefined;
  nowMs: number;
  breakDurationMs?: number | undefined;
}): ReadyCountdownState {
  const breakMs = params.breakDurationMs ?? LIVE_MATCH_CONFIG.interRoundBreakMs;
  const botSet = new Set(params.botUserIds ?? []);
  const readyBy: Record<string, boolean> = {};
  for (const uid of params.playerIds) {
    readyBy[uid] = botSet.has(uid);
  }

  return {
    status: 'round-over',
    playerIds: params.playerIds,
    readyBy,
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

  if (nowMs >= state.readyDeadlineAt) {
    if (state.status === 'ready-check') {
      return {
        ...state,
        status: 'cancelled',
        cancelReason: 'ready-timeout',
      };
    }
    // Inter-round break: 30s elapsed -> start the 5-second countdown automatically
    return {
      ...state,
      status: 'countdown',
      readyBy: { ...state.readyBy, [userId]: true },
      roundStartAt: nowMs + cdMs,
    };
  }

  const nextReadyBy = { ...state.readyBy, [userId]: true };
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

    if (
      areAllPlayersReady(state.playerIds, state.readyBy) ||
      nowMs >= state.readyDeadlineAt
    ) {
      return {
        ...state,
        status: 'countdown',
        roundStartAt: nowMs + breakCountdownMs,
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
