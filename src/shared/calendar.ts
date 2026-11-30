import {
  DEV_DAY_KEY_OVERRIDE,
  DUEL_DAILY_CONFIG,
  GAME_CONFIG,
  SOLO_DAILY_CONFIG,
} from './config';
import type {
  DailyMetadata,
  DuelChallengeSpec,
  SoloChallengeSpec,
} from './types';

const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const DAY_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function formatUtcDayKeyFromDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getUtcDayKey(
  nowMs: number = Date.now(),
  override: string | null = DEV_DAY_KEY_OVERRIDE
): string {
  if (override && DAY_KEY_RE.test(override)) {
    return override;
  }
  return formatUtcDayKeyFromDate(new Date(nowMs));
}

export function isValidDayKey(dayKey: string): boolean {
  const match = DAY_KEY_RE.exec(dayKey);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() + 1 === month &&
    utc.getUTCDate() === day
  );
}

export function parseDayKeyToUtcMs(dayKey: string): number {
  const match = DAY_KEY_RE.exec(dayKey);
  if (!match) {
    throw new Error(`Invalid UTC dayKey: ${dayKey}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return Date.UTC(year, month - 1, day);
}

export function getDayNumber(dayKey: string): number {
  return Math.floor(parseDayKeyToUtcMs(dayKey) / 86_400_000);
}

export function getYesterdayDayKey(dayKey: string): string {
  const prevMs = parseDayKeyToUtcMs(dayKey) - 86_400_000;
  return formatUtcDayKeyFromDate(new Date(prevMs));
}

export function getUtcMonthKey(dayKey: string): string {
  return dayKey.slice(0, 7);
}

export function formatUtcPostDate(dayKey: string): string {
  const utcMs = parseDayKeyToUtcMs(dayKey);
  const d = new Date(utcMs);
  const monthName = MONTHS_SHORT[d.getUTCMonth()] ?? 'Jan';
  return `${monthName} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

export function getSoloChallengeForDay(dayKey: string): SoloChallengeSpec {
  const dayNumber = getDayNumber(dayKey);
  const index = ((dayNumber % 4) + 4) % 4;

  if (index === 0) {
    const targets = SOLO_DAILY_CONFIG.beatTheClock.targetsMs;
    const cycleIndex = ((Math.floor(dayNumber / 4) % targets.length) + targets.length) % targets.length;
    const targetMs = targets[cycleIndex] ?? targets[0];
    return {
      index: 0,
      kind: 'beat-the-clock',
      name: SOLO_DAILY_CONFIG.beatTheClock.name,
      description: SOLO_DAILY_CONFIG.beatTheClock.description,
      sequenceMode: 'classic',
      runs: SOLO_DAILY_CONFIG.beatTheClock.runs,
      letterCount: GAME_CONFIG.alphabetLength * SOLO_DAILY_CONFIG.beatTheClock.runs,
      limitMs: targetMs,
    };
  }

  if (index === 1) {
    return {
      index: 1,
      kind: 'random-letters',
      name: SOLO_DAILY_CONFIG.randomLetters.name,
      description: SOLO_DAILY_CONFIG.randomLetters.description,
      sequenceMode: 'shuffled',
      runs: SOLO_DAILY_CONFIG.randomLetters.runs,
      letterCount: GAME_CONFIG.alphabetLength * SOLO_DAILY_CONFIG.randomLetters.runs,
      limitMs: SOLO_DAILY_CONFIG.randomLetters.limitMs,
    };
  }

  if (index === 2) {
    return {
      index: 2,
      kind: 'reverse',
      name: SOLO_DAILY_CONFIG.reverse.name,
      description: SOLO_DAILY_CONFIG.reverse.description,
      sequenceMode: 'reverse',
      runs: SOLO_DAILY_CONFIG.reverse.runs,
      letterCount: GAME_CONFIG.alphabetLength * SOLO_DAILY_CONFIG.reverse.runs,
      limitMs: SOLO_DAILY_CONFIG.reverse.limitMs,
    };
  }

  return {
    index: 3,
    kind: 'triple-run',
    name: SOLO_DAILY_CONFIG.tripleRun.name,
    description: SOLO_DAILY_CONFIG.tripleRun.description,
    sequenceMode: 'classic',
    runs: SOLO_DAILY_CONFIG.tripleRun.runs,
    letterCount: GAME_CONFIG.alphabetLength * SOLO_DAILY_CONFIG.tripleRun.runs,
    limitMs: SOLO_DAILY_CONFIG.tripleRun.limitMs,
  };
}

export function getDuelChallengeForDay(dayKey: string): DuelChallengeSpec {
  const dayNumber = getDayNumber(dayKey);
  const index = ((dayNumber % 4) + 4) % 4;

  if (index === 0) {
    return {
      index: 0,
      kind: 'random-letters',
      name: DUEL_DAILY_CONFIG.randomLetters.name,
      description: DUEL_DAILY_CONFIG.randomLetters.description,
      sequenceMode: 'shuffled',
      seriesFormat: DUEL_DAILY_CONFIG.randomLetters.seriesFormat,
      runs: DUEL_DAILY_CONFIG.randomLetters.runs,
      letterCount: GAME_CONFIG.alphabetLength * DUEL_DAILY_CONFIG.randomLetters.runs,
      roundLimitMs: DUEL_DAILY_CONFIG.randomLetters.roundLimitMs,
    };
  }

  if (index === 1) {
    return {
      index: 1,
      kind: 'double-atoz',
      name: DUEL_DAILY_CONFIG.doubleAtoZ.name,
      description: DUEL_DAILY_CONFIG.doubleAtoZ.description,
      sequenceMode: 'classic',
      seriesFormat: DUEL_DAILY_CONFIG.doubleAtoZ.seriesFormat,
      runs: DUEL_DAILY_CONFIG.doubleAtoZ.runs,
      letterCount: GAME_CONFIG.alphabetLength * DUEL_DAILY_CONFIG.doubleAtoZ.runs,
      roundLimitMs: DUEL_DAILY_CONFIG.doubleAtoZ.roundLimitMs,
    };
  }

  if (index === 2) {
    return {
      index: 2,
      kind: 'reverse',
      name: DUEL_DAILY_CONFIG.reverse.name,
      description: DUEL_DAILY_CONFIG.reverse.description,
      sequenceMode: 'reverse',
      seriesFormat: DUEL_DAILY_CONFIG.reverse.seriesFormat,
      runs: DUEL_DAILY_CONFIG.reverse.runs,
      letterCount: GAME_CONFIG.alphabetLength * DUEL_DAILY_CONFIG.reverse.runs,
      roundLimitMs: DUEL_DAILY_CONFIG.reverse.roundLimitMs,
    };
  }

  return {
    index: 3,
    kind: 'win-streak',
    name: DUEL_DAILY_CONFIG.winStreak.name,
    description: DUEL_DAILY_CONFIG.winStreak.description,
    sequenceMode: 'classic',
    seriesFormat: DUEL_DAILY_CONFIG.winStreak.seriesFormat,
    runs: DUEL_DAILY_CONFIG.winStreak.runs,
    letterCount: GAME_CONFIG.alphabetLength * DUEL_DAILY_CONFIG.winStreak.runs,
    roundLimitMs: DUEL_DAILY_CONFIG.winStreak.roundLimitMs,
    streakTarget: DUEL_DAILY_CONFIG.winStreak.streakTarget,
  };
}

export function getDailyMetadata(dayKey: string): DailyMetadata {
  const solo = getSoloChallengeForDay(dayKey);
  const duel = getDuelChallengeForDay(dayKey);
  const formattedDate = formatUtcPostDate(dayKey);
  return {
    dayKey,
    monthKey: getUtcMonthKey(dayKey),
    dayNumber: getDayNumber(dayKey),
    formattedDate,
    postTitle: `AtoZ Daily: ${solo.name} + ${duel.name}, ${formattedDate}`,
    solo,
    duel,
  };
}

export function formatUtcResetCountdown(nowMs: number): string {
  const d = new Date(nowMs);
  const nextResetMs = Date.UTC(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate() + 1,
    0,
    0,
    0,
    0
  );
  const diffMs = Math.max(0, nextResetMs - nowMs);
  const totalMinutes = Math.floor(diffMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `Resets in ${hours}h ${minutes}m`;
}
