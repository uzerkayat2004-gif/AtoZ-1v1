import {
  DEV_DAY_KEY_OVERRIDE,
  DUEL_DAILY_CONFIG,
  GAME_CONFIG,
  SOLO_DAILY_CONFIG,
} from './config';
import type {
  DailyMetadata,
  DuelChallengeSpec,
  DuelDailyKind,
  SoloChallengeSpec,
  SoloDailyKind,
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

export const SOLO_TROLL_BANK: Record<SoloDailyKind, readonly [string, string, string]> = {
  'beat-the-clock': [
    "A to Z in {limit} seconds. Your thumbs aren't ready.",
    '{limit} seconds. 26 letters. Zero excuses.',
    'The clock is undefeated. Be the first.',
  ],
  'random-letters': [
    'We shuffled the alphabet. Good luck, keyboard warrior.',
    "Your muscle memory can't save you today.",
    'Random letters. Random tears.',
  ],
  reverse: [
    "Z to A. Yes, backwards. No, you can't.",
    'Say the alphabet backwards. Now type it faster.',
    'Backwards day. Your brain is not invited.',
  ],
  'triple-run': [
    '78 letters, 30 seconds. Bet you choke at the second Q.',
    'A to Z three times. Your fingers will file a complaint.',
    'Three runs, zero breaks, one crown.',
  ],
};

export const DUEL_HOOK_BANK: Record<DuelDailyKind, string> = {
  'random-letters': "Think you're fast? 1v1 me.",
  'double-atoz': '52 letters. Loser types in silence.',
  reverse: 'Backwards duel. Who folds first?',
  'win-streak': "3 wins in a row or you're bot food.",
};

export function pickSoloTrollLine(solo: SoloChallengeSpec, dayNumber: number): string {
  const bank = SOLO_TROLL_BANK[solo.kind];
  const idx = ((dayNumber % bank.length) + bank.length) % bank.length;
  const raw = bank[idx] ?? bank[0];
  const limitSecs = String(Math.round(solo.limitMs / 1000));
  return raw.replace(/\{limit\}/g, limitSecs);
}

export function buildDailyPostTitle(params: {
  postNumber: number;
  trollLine: string;
  soloName: string;
  duelName: string;
}): string {
  const dayNum = Math.max(1, Math.floor(params.postNumber));
  const full = `AtoZ Day ${dayNum}: ${params.trollLine} • ${params.soloName} + ${params.duelName}`;
  if (full.length <= 300) return full;
  return `${full.slice(0, 297)}...`;
}

export function getDailyMetadata(dayKey: string, postNumber?: number | undefined): DailyMetadata {
  const solo = getSoloChallengeForDay(dayKey);
  const duel = getDuelChallengeForDay(dayKey);
  const formattedDate = formatUtcPostDate(dayKey);
  const dayNumber = getDayNumber(dayKey);
  const resolvedPostNumber =
    typeof postNumber === 'number' && Number.isFinite(postNumber) && postNumber >= 1
      ? Math.floor(postNumber)
      : Math.max(1, dayNumber + 1);
  const trollLine = pickSoloTrollLine(solo, dayNumber);
  const duelHook = DUEL_HOOK_BANK[duel.kind];
  return {
    dayKey,
    monthKey: getUtcMonthKey(dayKey),
    dayNumber,
    postNumber: resolvedPostNumber,
    formattedDate,
    postTitle: buildDailyPostTitle({
      postNumber: resolvedPostNumber,
      trollLine,
      soloName: solo.name,
      duelName: duel.name,
    }),
    trollLine,
    duelHook,
    solo,
    duel,
  };
}

export const DAILY_RESET_UTC_HOUR = 0;

export function getNextUtcResetMs(nowMs: number = Date.now()): number {
  const d = new Date(nowMs);
  return Date.UTC(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate() + 1,
    DAILY_RESET_UTC_HOUR,
    0,
    0,
    0
  );
}

export function formatUtcTimeOnly(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm} UTC`;
}

/**
 * Formats an instant in the viewer's local time WITH its zone name plus UTC in brackets,
 * e.g. "8:30 PM IST (15:00 UTC)".
 */
export function formatLocalAndUtcTime(ms: number): string {
  const utcStr = formatUtcTimeOnly(ms);
  try {
    const localWithZone = new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(new Date(ms));
    return `${localWithZone} (${utcStr})`;
  } catch {
    return utcStr;
  }
}

export function formatUtcResetCountdown(nowMs: number, includeZone = true): string {
  const nextResetMs = getNextUtcResetMs(nowMs);
  const diffMs = Math.max(0, nextResetMs - nowMs);
  const totalMinutes = Math.floor(diffMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (!includeZone) {
    return `Resets in ${hours}h ${minutes}m`;
  }
  return `Resets in ${hours}h ${minutes}m · ${formatLocalAndUtcTime(nextResetMs)}`;
}
