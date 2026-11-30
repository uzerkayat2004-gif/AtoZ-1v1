/**
 * Centralized tunable configuration for AtoZ 1v1 on Reddit Devvit.
 * Keeping every gameplay threshold here makes tuning trivial without code hunts.
 */

/**
 * Dev-only override for UTC day testing (e.g. '2026-11-30'). Keep null in production.
 */
export const DEV_DAY_KEY_OVERRIDE: string | null = null;

export const GAME_CONFIG = {
  alphabetLength: 26,
  defaultElo: 1000,
  rankedSeriesFormat: 3 as const,
  rankedRoundLimitMs: 30000,
  friendRoomRoundLimitMs: 30000,
} as const;

export const SOLO_DAILY_CONFIG = {
  beatTheClock: {
    name: 'Beat the Clock',
    description: 'Type Classic A to Z under today’s target clock.',
    targetsMs: [12000, 10000, 9000] as const,
    runs: 1,
  },
  randomLetters: {
    name: 'Random Letters',
    description: 'Type today’s seeded 26-letter shuffle under the limit.',
    limitMs: 25000,
    runs: 1,
  },
  reverse: {
    name: 'Reverse',
    description: 'Type Z to A backward under the limit.',
    limitMs: 20000,
    runs: 1,
  },
  tripleRun: {
    name: 'Triple Run',
    description: 'Type A to Z three times straight (78 letters) with zero pauses.',
    limitMs: 30000,
    runs: 3,
  },
} as const;

export const DUEL_DAILY_CONFIG = {
  randomLetters: {
    name: 'Random Letters',
    description: 'Best of 3 rounds with the same shared seeded shuffle each round.',
    seriesFormat: 3 as const,
    roundLimitMs: 30000,
    runs: 1,
  },
  doubleAtoZ: {
    name: 'Double A to Z',
    description: 'Best of 3 marathon: type A to Z twice (52 letters) per round.',
    seriesFormat: 3 as const,
    roundLimitMs: 60000,
    runs: 2,
  },
  reverse: {
    name: 'Reverse',
    description: 'Best of 3 head-to-head typing Z to A.',
    seriesFormat: 3 as const,
    roundLimitMs: 30000,
    runs: 1,
  },
  winStreak: {
    name: 'Win Streak',
    description: 'Win 3 duels in a row. Lose once and start over.',
    seriesFormat: 1 as const,
    roundLimitMs: 30000,
    runs: 1,
    streakTarget: 3,
  },
} as const;

export const MATCHMAKING_CONFIG = {
  gapSchedule: [
    { elapsedMs: 0, maxEloGap: 100 },
    { elapsedMs: 5000, maxEloGap: 200 },
    { elapsedMs: 10000, maxEloGap: 400 },
    { elapsedMs: 15000, maxEloGap: Number.POSITIVE_INFINITY },
  ] as const,
  pollIntervalMs: 1200,
  botFallbackWaitMs: 10000,
  rankedBotOfferWaitMs: 20000,
  staleQueueEntryMs: 60000,
} as const;

export const ELO_CONFIG = {
  startingElo: 1000,
  placementMatches: 5,
  placementK: 40,
  standardKLow: 32,
  standardKMid: 24,
  standardKHigh: 16,
  midThreshold: 1500,
  highThreshold: 1900,
  minDelta: 5,
  sweepBonus: 3,
  streakThreshold: 3,
  streakStepBonus: 2,
  streakMaxBonus: 6,
  botCutoffElo: 1500,
  decayThresholdElo: 1700,
  decayFloorElo: 1700,
  decayInactiveDays: 7,
  decayPerDay: 10,
} as const;

export const COUNTRY_CONFIG = {
  changeCooldownMs: 30 * 86400 * 1000,
} as const;

export const SMART_BOT_CONFIG = {
  defaultSilverTargetMs: 15_500,
  minRecentRacesForPersonalBasis: 3,
  recentWindowSize: 5,
  paceFactorMin: 0.92,
  paceFactorMax: 1.08,
  jitterRatio: 0.22,
  mistakeChance: 0.04,
  mistakeStunMs: 250,
  reactionDelayMinMs: 180,
  reactionDelayMaxMs: 320,
} as const;

import type { MatchEmote } from './types';

export const MATCH_EMOTES: readonly MatchEmote[] = ['😂', '🔥', '😤', '👋'] as const;

export const LIVE_MATCH_CONFIG = {
  readyTimeoutMs: 30000,
  friendReadyTimeoutMs: 60000,
  readyCountdownMs: 5000,
  countdownMs: 3000,
  nextRoundDelayMs: 3000,
  rematchWindowMs: 10000,
  emoteCooldownMs: 2000,
  progressThrottleMs: 100,
  heartbeatIntervalMs: 2000,
  roundDisconnectLoseMs: 10000,
  matchDisconnectForfeitMs: 20000,
  roundResolutionGraceMs: 5000,
  matchRedisTtlSec: 7200,
} as const;

export const ANTI_CHEAT_CONFIG = {
  wallClockToleranceMs: 300,
  minInterKeyGapMs: 25,
  minValid26Ms: 1500,
  flagBelow26EquivalentMs: 2600,
  maxStartsPerWindow: 30,
  rateWindowSec: 600,
  raceTokenTtlSec: 600,
  mistakeStunMs: 250,
  falseStartStunMs: 300,
} as const;

export const FRIEND_ROOM_CONFIG = {
  codeLength: 5,
  codeAlphabet: 'ABCDEFGHJKMNPQRSTUVWXYZ23456789',
  ttlSec: 900,
} as const;

export const BOARD_CONFIG = {
  topLimit: 100,
  winStreakLateOffset: 1_000_000_000,
  dailyKeyTtlSec: 40 * 86400,
  monthlyKeyTtlSec: 400 * 86400,
  snoovatarCacheTtlSec: 86400,
  flairMinStreak: 3,
} as const;

export function getUserRealtimeChannel(userId: string): string {
  return `user_${userId.replace(/[^a-zA-Z0-9_]/g, '_')}`;
}

export function getMatchRealtimeChannel(matchId: string): string {
  return `match_${matchId.replace(/[^a-zA-Z0-9_]/g, '_')}`;
}
