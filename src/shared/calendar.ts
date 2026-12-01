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

/**
 * Anchor date for AtoZ Day numbering so Day N progresses monotonically with
 * UTC calendar days and never shows "Day 1" alongside multi-day streaks.
 */
export const ATOZ_EPOCH_DAY_KEY = '2026-11-26';

export function getAtoZDayIndex(dayKey: string): number {
  const diff = getDayNumber(dayKey) - getDayNumber(ATOZ_EPOCH_DAY_KEY) + 1;
  return Math.max(1, diff);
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

export function formatShortUtcDate(dayKey: string): string {
  const utcMs = parseDayKeyToUtcMs(dayKey);
  const d = new Date(utcMs);
  const monthName = MONTHS_SHORT[d.getUTCMonth()] ?? 'Jan';
  return `${monthName} ${d.getUTCDate()}`;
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

type ZoneMapping = { standard: string; dst?: string | undefined; stdOffsetMin: number };

const IANA_ZONE_NAMES: Record<string, ZoneMapping> = {
  'UTC': { standard: 'UTC', stdOffsetMin: 0 },
  'Etc/UTC': { standard: 'UTC', stdOffsetMin: 0 },
  'Etc/GMT': { standard: 'GMT', stdOffsetMin: 0 },
  'Asia/Kolkata': { standard: 'IST', stdOffsetMin: 330 },
  'Asia/Calcutta': { standard: 'IST', stdOffsetMin: 330 },
  'Asia/Colombo': { standard: 'IST', stdOffsetMin: 330 },
  'Asia/Karachi': { standard: 'PKT', stdOffsetMin: 300 },
  'Asia/Dubai': { standard: 'GST', stdOffsetMin: 240 },
  'Asia/Riyadh': { standard: 'AST', stdOffsetMin: 180 },
  'Asia/Tehran': { standard: 'IRST', stdOffsetMin: 210 },
  'Asia/Dhaka': { standard: 'BST', stdOffsetMin: 360 },
  'Asia/Kathmandu': { standard: 'NPT', stdOffsetMin: 345 },
  'Asia/Bangkok': { standard: 'ICT', stdOffsetMin: 420 },
  'Asia/Jakarta': { standard: 'WIB', stdOffsetMin: 420 },
  'Asia/Singapore': { standard: 'SGT', stdOffsetMin: 480 },
  'Asia/Kuala_Lumpur': { standard: 'MYT', stdOffsetMin: 480 },
  'Asia/Manila': { standard: 'PHT', stdOffsetMin: 480 },
  'Asia/Shanghai': { standard: 'CST', stdOffsetMin: 480 },
  'Asia/Hong_Kong': { standard: 'HKT', stdOffsetMin: 480 },
  'Asia/Taipei': { standard: 'CST', stdOffsetMin: 480 },
  'Asia/Tokyo': { standard: 'JST', stdOffsetMin: 540 },
  'Asia/Seoul': { standard: 'KST', stdOffsetMin: 540 },
  'Australia/Perth': { standard: 'AWST', stdOffsetMin: 480 },
  'Australia/Adelaide': { standard: 'ACST', dst: 'ACDT', stdOffsetMin: 570 },
  'Australia/Brisbane': { standard: 'AEST', stdOffsetMin: 600 },
  'Australia/Sydney': { standard: 'AEST', dst: 'AEDT', stdOffsetMin: 600 },
  'Australia/Melbourne': { standard: 'AEST', dst: 'AEDT', stdOffsetMin: 600 },
  'Pacific/Auckland': { standard: 'NZST', dst: 'NZDT', stdOffsetMin: 720 },
  'Europe/London': { standard: 'GMT', dst: 'BST', stdOffsetMin: 0 },
  'Europe/Dublin': { standard: 'GMT', dst: 'IST', stdOffsetMin: 0 },
  'Europe/Lisbon': { standard: 'WET', dst: 'WEST', stdOffsetMin: 0 },
  'Europe/Paris': { standard: 'CET', dst: 'CEST', stdOffsetMin: 60 },
  'Europe/Berlin': { standard: 'CET', dst: 'CEST', stdOffsetMin: 60 },
  'Europe/Madrid': { standard: 'CET', dst: 'CEST', stdOffsetMin: 60 },
  'Europe/Rome': { standard: 'CET', dst: 'CEST', stdOffsetMin: 60 },
  'Europe/Amsterdam': { standard: 'CET', dst: 'CEST', stdOffsetMin: 60 },
  'Europe/Warsaw': { standard: 'CET', dst: 'CEST', stdOffsetMin: 60 },
  'Europe/Stockholm': { standard: 'CET', dst: 'CEST', stdOffsetMin: 60 },
  'Europe/Zurich': { standard: 'CET', dst: 'CEST', stdOffsetMin: 60 },
  'Europe/Athens': { standard: 'EET', dst: 'EEST', stdOffsetMin: 120 },
  'Europe/Helsinki': { standard: 'EET', dst: 'EEST', stdOffsetMin: 120 },
  'Europe/Istanbul': { standard: 'TRT', stdOffsetMin: 180 },
  'Europe/Moscow': { standard: 'MSK', stdOffsetMin: 180 },
  'Africa/Cairo': { standard: 'EET', dst: 'EEST', stdOffsetMin: 120 },
  'Africa/Johannesburg': { standard: 'SAST', stdOffsetMin: 120 },
  'Africa/Lagos': { standard: 'WAT', stdOffsetMin: 60 },
  'America/New_York': { standard: 'EST', dst: 'EDT', stdOffsetMin: -300 },
  'America/Toronto': { standard: 'EST', dst: 'EDT', stdOffsetMin: -300 },
  'America/Detroit': { standard: 'EST', dst: 'EDT', stdOffsetMin: -300 },
  'America/Chicago': { standard: 'CST', dst: 'CDT', stdOffsetMin: -360 },
  'America/Mexico_City': { standard: 'CST', stdOffsetMin: -360 },
  'America/Denver': { standard: 'MST', dst: 'MDT', stdOffsetMin: -420 },
  'America/Phoenix': { standard: 'MST', stdOffsetMin: -420 },
  'America/Los_Angeles': { standard: 'PST', dst: 'PDT', stdOffsetMin: -480 },
  'America/Vancouver': { standard: 'PST', dst: 'PDT', stdOffsetMin: -480 },
  'America/Anchorage': { standard: 'AKST', dst: 'AKDT', stdOffsetMin: -540 },
  'Pacific/Honolulu': { standard: 'HST', stdOffsetMin: -600 },
  'America/Halifax': { standard: 'AST', dst: 'ADT', stdOffsetMin: -240 },
  'America/St_Johns': { standard: 'NST', dst: 'NDT', stdOffsetMin: -210 },
  'America/Sao_Paulo': { standard: 'BRT', stdOffsetMin: -180 },
  'America/Argentina/Buenos_Aires': { standard: 'ART', stdOffsetMin: -180 },
};

const UNIQUE_OFFSET_FALLBACKS: Record<number, string> = {
  330: 'IST',
  345: 'NPT',
  540: 'JST',
  300: 'PKT',
};

function getTimeZoneOffsetMinutesAt(ms: number, timeZone: string): number | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'shortOffset',
    }).formatToParts(new Date(ms));
    const tzPart = parts.find((p) => p.type === 'timeZoneName')?.value ?? '';
    if (tzPart === 'GMT' || tzPart === 'UTC') return 0;
    const m = tzPart.match(/^(?:GMT|UTC)([+-])(\d{1,2})(?::?(\d{2}))?$/);
    if (!m) return null;
    const sign = m[1] === '-' ? -1 : 1;
    const h = Number.parseInt(m[2] ?? '0', 10);
    const min = Number.parseInt(m[3] ?? '0', 10);
    return sign * (h * 60 + min);
  } catch {
    return null;
  }
}

function formatUtcOffsetLabel(offsetMin: number): string {
  if (offsetMin === 0) return 'UTC';
  const sign = offsetMin > 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return m === 0 ? `UTC${sign}${h}` : `UTC${sign}${h}:${String(m).padStart(2, '0')}`;
}

/**
 * Resolves a friendly short time zone name (e.g. "IST", "EST", "EDT", "PST", "PDT", "GMT", "BST", "CET", "JST")
 * instead of raw "GMT+5:30", falling back to UTC offset only for unknown zones.
 */
export function resolveFriendlyTimeZoneName(
  ms: number,
  explicitTimeZone?: string | undefined
): string {
  try {
    const resolvedTz =
      explicitTimeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
    const mapped = IANA_ZONE_NAMES[resolvedTz];
    const offsetMin = getTimeZoneOffsetMinutesAt(ms, resolvedTz);

    if (mapped) {
      if (mapped.dst && offsetMin !== null && offsetMin !== mapped.stdOffsetMin) {
        return mapped.dst;
      }
      return mapped.standard;
    }

    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: resolvedTz,
      timeZoneName: 'short',
    }).formatToParts(new Date(ms));
    const rawShort = parts.find((p) => p.type === 'timeZoneName')?.value?.trim() ?? '';
    if (rawShort && /^[A-Z]{2,5}$/.test(rawShort)) {
      return rawShort;
    }

    if (offsetMin !== null) {
      const unique = UNIQUE_OFFSET_FALLBACKS[offsetMin];
      if (unique) return unique;
      return formatUtcOffsetLabel(offsetMin);
    }
    return rawShort.replace(/^GMT/, 'UTC') || 'UTC';
  } catch {
    return 'UTC';
  }
}

/**
 * Formats an instant in the viewer's local clock with friendly zone name, e.g. "5:30 AM IST".
 */
export function formatLocalTimeWithZone(
  ms: number,
  explicitTimeZone?: string | undefined
): string {
  try {
    const tz = explicitTimeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    const clock = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      ...(tz ? { timeZone: tz } : {}),
    }).format(new Date(ms));
    const zoneName = resolveFriendlyTimeZoneName(ms, tz);
    return `${clock} ${zoneName}`;
  } catch {
    return formatUtcTimeOnly(ms);
  }
}

/**
 * Formats an instant in the viewer's local time WITH its friendly zone name plus UTC in brackets,
 * e.g. "5:30 AM IST (00:00 UTC)".
 */
export function formatLocalAndUtcTime(
  ms: number,
  explicitTimeZone?: string | undefined
): string {
  const utcStr = formatUtcTimeOnly(ms);
  const localStr = formatLocalTimeWithZone(ms, explicitTimeZone);
  if (localStr.endsWith(' UTC')) {
    return utcStr;
  }
  return `${localStr} (${utcStr})`;
}

/**
 * Compact Today header reset label, e.g. "Resets 5:30 AM IST".
 */
export function formatLocalResetTimeShort(
  nowMs: number = Date.now(),
  explicitTimeZone?: string | undefined
): string {
  const nextResetMs = getNextUtcResetMs(nowMs);
  return `Resets ${formatLocalTimeWithZone(nextResetMs, explicitTimeZone)}`;
}

export function formatUtcResetCountdown(
  nowMs: number,
  includeZone = true,
  explicitTimeZone?: string | undefined
): string {
  const nextResetMs = getNextUtcResetMs(nowMs);
  const diffMs = Math.max(0, nextResetMs - nowMs);
  const totalMinutes = Math.floor(diffMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (!includeZone) {
    return `Resets in ${hours}h ${minutes}m`;
  }
  return `Resets in ${hours}h ${minutes}m · ${formatLocalAndUtcTime(nextResetMs, explicitTimeZone)}`;
}
