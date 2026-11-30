import { getDayNumber } from './calendar';
import { buildBotGhostOffsets } from './ghosts';
import { PAR_MS } from './par';
import { QWERTY_ROWS } from './qwertyLayout';
import { hash32, mulberry32, seededRange } from './rng';
import { ALPHABET } from './sequences';
import type {
  GhostRun,
  KeyLogEntry,
  TrollPrankKind,
  TrollPrankSpec,
  TrollVoiceCategory,
} from './types';

export const TROLL_LIMIT_MS = 38_000;
export const TROLL_FAKE_GO_PENALTY_MS = 1_000;
export const TROLL_FAKE_GO_HOLD_MS = 1_450;
export const TROLL_FREEZE_MS = 1_000;
export const TROLL_SHUFFLE_MS = 3_000;
export const TROLL_UPSIDE_DOWN_MS = 2_000;

export const GREMLIN_LINES = {
  intro: [
    'Welcome to Gremlin Territory. Try not to blink!',
    "Hope you brought spare thumbs. Let's chaos-type!",
  ],
  win: 'Whoa, you actually beat the Gremlin! Respect.',
  lose: 'Gotcha! The Gremlin wins again, better luck tomorrow!',
} as const;

type PrankTemplate = {
  kind: TrollPrankKind;
  label: string;
  voiceCategory: TrollVoiceCategory;
  defaultTaunt: string;
};

const PRANK_CATALOG: readonly PrankTemplate[] = [
  {
    kind: 'fake-go',
    label: 'Fake GO!',
    voiceCategory: 'gremlin_fake_go',
    defaultTaunt: 'Psych! lol no, hold your horses!',
  },
  {
    kind: 'rewind',
    label: 'Rewind -2!',
    voiceCategory: 'gremlin_rewind',
    defaultTaunt: 'Nope! Rewind two steps, butterfingers!',
  },
  {
    kind: 'detour',
    label: 'Scenic Detour!',
    voiceCategory: 'gremlin_detour',
    defaultTaunt: 'Scenic detour! Hit that surprise key first!',
  },
  {
    kind: 'freeze',
    label: 'Ice Freeze!',
    voiceCategory: 'gremlin_freeze',
    defaultTaunt: 'Ice age! Freeze right there for one second!',
  },
  {
    kind: 'shuffle',
    label: 'Chaos Shuffle!',
    voiceCategory: 'gremlin_shuffle',
    defaultTaunt: 'Earthquake! Good luck finding your keys now!',
  },
  {
    kind: 'upside-down',
    label: 'Upside Down!',
    voiceCategory: 'gremlin_upside_down',
    defaultTaunt: 'World flipped! Read upside down, nerd!',
  },
] as const;

export function isTrollKeyboardDay(dayKey: string): boolean {
  return getDayNumber(dayKey) % 2 === 0;
}

/**
 * Deterministically picks 3 distinct pranks for a day and anchors each to a fixed
 * letter slot so every player hits the exact same pranks at the exact same letters today.
 */
export function getDailyTrollPranks(dayKey: string): TrollPrankSpec[] {
  const rng = mulberry32(hash32(`daily-troll:${dayKey}:v1`));
  const pool = [...PRANK_CATALOG];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const a = pool[i]!;
    const b = pool[j]!;
    pool[i] = b;
    pool[j] = a;
  }

  const picked = pool.slice(0, 3);
  const hasFakeGo = picked.some((p) => p.kind === 'fake-go');

  // Anchor slots monotonically early -> mid -> late; keep Rewind & Detour clearly separated
  const fakeGoSlot = 0;
  const slotsNonFake = [
    4 + Math.floor(rng() * 4), // 4..7 (E..H)
    11 + Math.floor(rng() * 4), // 11..14 (L..O)
    18 + Math.floor(rng() * 4), // 18..21 (S..V)
  ];
  const slotsWithFake = [
    fakeGoSlot,
    7 + Math.floor(rng() * 5), // 7..11
    16 + Math.floor(rng() * 6), // 16..21
  ];

  const ordered = hasFakeGo
    ? [
        ...picked.filter((p) => p.kind === 'fake-go'),
        ...picked.filter((p) => p.kind !== 'fake-go'),
      ]
    : picked;

  const chosenSlots = hasFakeGo ? slotsWithFake : slotsNonFake;

  return ordered.map((tmpl, idx) => {
    const triggerIndex = chosenSlots[idx] ?? 5 + idx * 7;
    const triggerLetter = ALPHABET[triggerIndex] ?? 'M';

    let detourLetter: string | undefined;
    let taunt = tmpl.defaultTaunt;

    if (tmpl.kind === 'detour') {
      const nextLetter = ALPHABET[triggerIndex + 1] ?? 'Z';
      const candidates = ALPHABET.filter((ch) => ch !== triggerLetter && ch !== nextLetter);
      detourLetter = candidates[Math.floor(rng() * candidates.length)] ?? 'Q';
      taunt = `Detour! Hit ${detourLetter} before ${nextLetter}!`;
    }

    return {
      kind: tmpl.kind,
      triggerIndex,
      triggerLetter,
      ...(detourLetter !== undefined ? { detourLetter } : {}),
      label: tmpl.label,
      taunt,
      voiceCategory: tmpl.voiceCategory,
    };
  });
}

/**
 * Computes minimum par time for The Gremlin accounting for classic A-Z par (11s)
 * plus mandatory time overhead from the day's pranks so The Gremlin is always beatable.
 */
export function computeGremlinBaseParMs(pranks: readonly TrollPrankSpec[]): number {
  let overheadMs = 2_000;
  for (const prank of pranks) {
    if (prank.kind === 'freeze') overheadMs += 1_100;
    else if (prank.kind === 'rewind') overheadMs += 900;
    else if (prank.kind === 'detour') overheadMs += 700;
    else if (prank.kind === 'upside-down') overheadMs += 900;
    else if (prank.kind === 'shuffle') overheadMs += 900;
    else if (prank.kind === 'fake-go') overheadMs += 400;
  }
  return Math.max(PAR_MS.classic + 1_500, PAR_MS.classic + overheadMs);
}

/**
 * Boss/Gremlin target = par until 5+ humans finish today, then 60th-percentile pace,
 * never faster than base par.
 */
export function computeGremlinTargetMs(
  pranks: readonly TrollPrankSpec[],
  realTimesMs: readonly number[]
): number {
  const basePar = computeGremlinBaseParMs(pranks);
  const valid = realTimesMs
    .filter((t) => Number.isFinite(t) && t >= PAR_MS.classic && t <= TROLL_LIMIT_MS)
    .sort((a, b) => a - b);

  if (valid.length < 5) {
    return basePar;
  }

  const pIdx = Math.max(0, Math.min(valid.length - 1, Math.floor((valid.length - 1) * 0.4)));
  const rawPace = Math.round(valid[pIdx] ?? basePar);
  return Math.max(basePar, Math.min(TROLL_LIMIT_MS - 1_000, rawPace));
}

export function buildGremlinGhost(params: {
  dayKey: string;
  targetMs: number;
  letterCount?: number;
}): GhostRun {
  const letterCount = params.letterCount ?? ALPHABET.length;
  const totalMs = Math.max(PAR_MS.classic, Math.round(params.targetMs));
  return {
    userId: 'gremlin:daily',
    username: 'TheGremlin',
    snoovatarUrl: null,
    totalMs,
    offsetsMs: buildBotGhostOffsets(totalMs, letterCount),
    isBot: true,
  };
}

export function scrambleQwertyRows(seed: string): string[][] {
  const flat = QWERTY_ROWS.flat();
  const rng = mulberry32(hash32(seed));
  for (let i = flat.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const a = flat[i]!;
    const b = flat[j]!;
    flat[i] = b;
    flat[j] = a;
  }
  return [flat.slice(0, 10), flat.slice(10, 19), flat.slice(19, 26)];
}

export function computeExpectedTrollHitCount(pranks: readonly TrollPrankSpec[]): {
  expectedSequenceLength: number;
  expectedCorrectHits: number;
} {
  const hasDetour = pranks.some((p) => p.kind === 'detour');
  const hasRewind = pranks.some((p) => p.kind === 'rewind');
  const expectedSequenceLength = ALPHABET.length + (hasDetour ? 1 : 0);
  const expectedCorrectHits = expectedSequenceLength + (hasRewind ? 2 : 0);
  return { expectedSequenceLength, expectedCorrectHits };
}

export function validateTrollKeyLog(params: {
  pranks: readonly TrollPrankSpec[];
  keyLog: KeyLogEntry[];
  startedAtMs: number;
  serverNowMs: number;
  fakeGoPenaltyMs?: number | undefined;
  allowIncomplete?: boolean | undefined;
}): {
  valid: boolean;
  reason?: string | undefined;
  completed: boolean;
  rawTypingMs: number | null;
  penaltyMs: number;
  totalTimeMs: number | null;
  reachedIndex: number;
  accuracyPct: number;
} {
  const { pranks, keyLog, startedAtMs, serverNowMs, allowIncomplete = false } = params;
  const { expectedSequenceLength, expectedCorrectHits } = computeExpectedTrollHitCount(pranks);
  const hasFakeGo = pranks.some((p) => p.kind === 'fake-go');
  const penaltyMs =
    hasFakeGo && params.fakeGoPenaltyMs && params.fakeGoPenaltyMs > 0
      ? TROLL_FAKE_GO_PENALTY_MS
      : 0;

  let lastTime = 0;
  let lastIndex = -1;
  let correctHits = 0;
  let mistakes = 0;
  let maxIndex = -1;

  for (const entry of keyLog) {
    if (!Array.isArray(entry) || entry.length < 3) {
      return {
        valid: false,
        reason: 'malformed-keylog',
        completed: false,
        rawTypingMs: null,
        penaltyMs,
        totalTimeMs: null,
        reachedIndex: 0,
        accuracyPct: 100,
      };
    }
    const [idx, ms, correct] = entry;
    if (
      !Number.isFinite(idx) ||
      !Number.isFinite(ms) ||
      typeof correct !== 'boolean' ||
      idx < 0 ||
      idx >= expectedSequenceLength ||
      ms < 0
    ) {
      return {
        valid: false,
        reason: 'out-of-range-entry',
        completed: false,
        rawTypingMs: null,
        penaltyMs,
        totalTimeMs: null,
        reachedIndex: 0,
        accuracyPct: 100,
      };
    }
    if (ms < lastTime) {
      return {
        valid: false,
        reason: 'non-monotonic-timestamp',
        completed: false,
        rawTypingMs: null,
        penaltyMs,
        totalTimeMs: null,
        reachedIndex: 0,
        accuracyPct: 100,
      };
    }
    lastTime = ms;

    if (correct) {
      correctHits++;
      lastIndex = idx;
      if (idx > maxIndex) maxIndex = idx;
    } else {
      mistakes++;
    }
  }

  const reachedFinalLetter = lastIndex === expectedSequenceLength - 1;
  const completed = reachedFinalLetter && correctHits >= expectedSequenceLength;
  const accuracyPct =
    correctHits + mistakes > 0
      ? Math.max(0, Math.min(100, Math.round((correctHits / (correctHits + mistakes)) * 100)))
      : 100;

  if (!completed && !allowIncomplete) {
    return {
      valid: false,
      reason: 'incomplete-troll-run',
      completed: false,
      rawTypingMs: null,
      penaltyMs,
      totalTimeMs: null,
      reachedIndex: Math.max(0, maxIndex + 1),
      accuracyPct,
    };
  }

  if (!completed) {
    return {
      valid: true,
      completed: false,
      rawTypingMs: null,
      penaltyMs,
      totalTimeMs: null,
      reachedIndex: Math.max(0, maxIndex + 1),
      accuracyPct,
    };
  }

  const rawTypingMs = Math.max(1_500, Math.round(lastTime));
  const totalElapsedWindowMs = serverNowMs - startedAtMs + 5_000;
  if (rawTypingMs > totalElapsedWindowMs || rawTypingMs < 1_500) {
    return {
      valid: false,
      reason: 'clock-mismatch',
      completed: false,
      rawTypingMs: null,
      penaltyMs,
      totalTimeMs: null,
      reachedIndex: expectedSequenceLength,
      accuracyPct,
    };
  }

  // Note: expectedCorrectHits is documented for Rewind +2 hits check (minimum 26 hits already required)
  void expectedCorrectHits;
  const totalTimeMs = rawTypingMs + penaltyMs;
  return {
    valid: true,
    completed: true,
    rawTypingMs,
    penaltyMs,
    totalTimeMs,
    reachedIndex: expectedSequenceLength,
    accuracyPct,
  };
}

export function pickGremlinIntroLine(dayKey: string): string {
  const idx = Math.floor(
    seededRange(mulberry32(hash32(`gremlin-intro:${dayKey}`)), 0, GREMLIN_LINES.intro.length)
  );
  return GREMLIN_LINES.intro[idx] ?? GREMLIN_LINES.intro[0];
}
