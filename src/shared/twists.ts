import { getDayNumber } from './calendar';
import { buildBotGhostOffsets } from './ghosts';
import { PAR_MS } from './par';
import { hash32, mulberry32, seededRange } from './rng';
import { ALPHABET, generateSequence } from './sequences';
import type { DailyBossSpec, GhostRun, KeyLogEntry, TwistId, TwistSpec } from './types';
import { pickBossForDay } from './bosses';

const VOWEL_SET = new Set(['A', 'E', 'I', 'O', 'U']);

export const TWIST_CATALOG: readonly TwistSpec[] = [
  {
    id: 'reverse',
    name: 'REVERSE',
    rule: 'Type Z to A backward.',
    limitMs: 30_000,
    clickOnly: false,
    suddenDeath: false,
    blackoutAfterMs: null,
    mirrored: false,
    defaultBossMs: PAR_MS.reverse,
    letterCount: 26,
  },
  {
    id: 'skip',
    name: 'SKIP',
    rule: 'Every second letter only (A C E G ... Y).',
    limitMs: 25_000,
    clickOnly: false,
    suddenDeath: false,
    blackoutAfterMs: null,
    mirrored: false,
    defaultBossMs: PAR_MS.skip,
    letterCount: 13,
  },
  {
    id: 'sudden-death',
    name: 'SUDDEN DEATH',
    rule: 'Classic A to Z — one wrong key ends the run.',
    limitMs: 30_000,
    clickOnly: false,
    suddenDeath: true,
    blackoutAfterMs: null,
    mirrored: false,
    defaultBossMs: PAR_MS['sudden-death'],
    letterCount: 26,
  },
  {
    id: 'vowel-free',
    name: 'VOWEL-FREE',
    rule: 'Skip A E I O U — type consonants only.',
    limitMs: 30_000,
    clickOnly: false,
    suddenDeath: false,
    blackoutAfterMs: null,
    mirrored: false,
    defaultBossMs: PAR_MS['vowel-free'],
    letterCount: 21,
  },
  {
    id: 'blackout',
    name: 'BLACKOUT',
    rule: 'Click/tap only — key letters fade out after 3s.',
    limitMs: 45_000,
    clickOnly: true,
    suddenDeath: false,
    blackoutAfterMs: 3000,
    mirrored: false,
    defaultBossMs: PAR_MS.blackout,
    letterCount: 26,
  },
  {
    id: 'mirror',
    name: 'MIRROR',
    rule: 'Click/tap only — keyboard flipped left to right.',
    limitMs: 45_000,
    clickOnly: true,
    suddenDeath: false,
    blackoutAfterMs: null,
    mirrored: true,
    defaultBossMs: PAR_MS.mirror,
    letterCount: 26,
  },
  {
    id: 'double-vowels',
    name: 'DOUBLE VOWELS',
    rule: 'Classic A to Z — hit every vowel (A E I O U) twice.',
    limitMs: 35_000,
    clickOnly: false,
    suddenDeath: false,
    blackoutAfterMs: null,
    mirrored: false,
    defaultBossMs: PAR_MS['double-vowels'],
    letterCount: 31,
  },
  {
    id: 'blind-5',
    name: 'BLIND AFTER 5',
    rule: 'Key labels vanish after E — finish F to Z from memory.',
    limitMs: 45_000,
    clickOnly: false,
    suddenDeath: false,
    blackoutAfterMs: null,
    blindAfterIndex: 5,
    mirrored: false,
    defaultBossMs: PAR_MS['blind-5'],
    letterCount: 26,
  },
  {
    id: 'shuffled-sprint',
    name: 'SHUFFLED SPRINT',
    rule: 'Today’s seeded 26-letter scramble against the Boss.',
    limitMs: 35_000,
    clickOnly: false,
    suddenDeath: false,
    blackoutAfterMs: null,
    mirrored: false,
    defaultBossMs: PAR_MS['shuffled-sprint'],
    letterCount: 26,
  },
  {
    id: 'half-reverse',
    name: 'HALF REVERSE',
    rule: 'Type A to M forward, then Z down to N backward.',
    limitMs: 35_000,
    clickOnly: false,
    suddenDeath: false,
    blackoutAfterMs: null,
    mirrored: false,
    defaultBossMs: PAR_MS['half-reverse'],
    letterCount: 26,
  },
] as const;

export function getTwistSpecById(id: TwistId): TwistSpec {
  return TWIST_CATALOG.find((t) => t.id === id) ?? TWIST_CATALOG[0]!;
}

const NO_REPEAT_WINDOW = 7;

/**
 * Generates a deterministic permuted block of all 10 twists for `blockIndex`,
 * guaranteed that across every 7-day rolling window (including block boundaries)
 * no twist repeats within 7 days.
 */
function buildBlockForIndex(blockIndex: number, prevBlock?: TwistSpec[]): TwistSpec[] {
  const n = TWIST_CATALOG.length; // 10
  const rng = mulberry32(hash32(`twist-block-v16:${blockIndex}`));
  const remaining = [...TWIST_CATALOG];

  // Shuffle remaining deterministically first
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const a = remaining[i]!;
    const b = remaining[j]!;
    remaining[i] = b;
    remaining[j] = a;
  }

  if (!prevBlock || prevBlock.length !== n) {
    return remaining;
  }

  // Greedily pick each slot i so it never appears in the previous (NO_REPEAT_WINDOW - 1) days.
  // Because n = 10 and window = 7, there are always >= 4 valid candidates at every boundary slot!
  const result: TwistSpec[] = [];
  const pool = [...remaining];

  for (let i = 0; i < n; i++) {
    const forbidden = new Set<TwistId>();
    const lookback = NO_REPEAT_WINDOW - 1; // 6 previous days
    for (let k = 1; k <= lookback; k++) {
      const idxInPrev = i - k;
      if (idxInPrev < 0) {
        const prevItem = prevBlock[n + idxInPrev];
        if (prevItem) forbidden.add(prevItem.id);
      } else {
        const curItem = result[idxInPrev];
        if (curItem) forbidden.add(curItem.id);
      }
    }

    const pickIdx = pool.findIndex((item) => !forbidden.has(item.id));
    const chosen = pickIdx >= 0 ? pool.splice(pickIdx, 1)[0]! : pool.shift()!;
    result.push(chosen);
  }

  return result;
}

const blockCache = new Map<number, TwistSpec[]>();

function getPermutedBlock(blockIndex: number): TwistSpec[] {
  const cached = blockCache.get(blockIndex);
  if (cached) return cached;

  // Build up to 2 prior blocks from scratch so boundary constraint is fully deterministic
  const anchor = Math.max(0, blockIndex - 2);
  let prev = blockCache.get(anchor - 1);
  for (let b = anchor; b <= blockIndex; b++) {
    const existing = blockCache.get(b);
    if (existing) {
      prev = existing;
      continue;
    }
    const built = buildBlockForIndex(b, prev);
    blockCache.set(b, built);
    prev = built;
  }
  return blockCache.get(blockIndex) ?? [...TWIST_CATALOG];
}

/**
 * Returns today's Twist deterministically by dayKey, guaranteeing no twist repeats
 * within any 7-day rolling window.
 */
export function getTwistForDay(dayKey: string): TwistSpec {
  const dayNumber = getDayNumber(dayKey);
  const blockLen = TWIST_CATALOG.length;
  const blockIdx = Math.floor(dayNumber / blockLen);
  const posInBlock = ((dayNumber % blockLen) + blockLen) % blockLen;

  const block = getPermutedBlock(blockIdx);
  return block[posInBlock] ?? TWIST_CATALOG[0]!;
}

export function getTwistSequence(twistId: TwistId, dayKey?: string): string[] {
  if (twistId === 'reverse') {
    return [...ALPHABET].reverse();
  }
  if (twistId === 'skip') {
    return ALPHABET.filter((_, idx) => idx % 2 === 0);
  }
  if (twistId === 'vowel-free') {
    return ALPHABET.filter((ch) => !VOWEL_SET.has(ch));
  }
  if (twistId === 'double-vowels') {
    const out: string[] = [];
    for (const ch of ALPHABET) {
      out.push(ch);
      if (VOWEL_SET.has(ch)) out.push(ch);
    }
    return out;
  }
  if (twistId === 'shuffled-sprint') {
    return generateSequence('shuffled', {
      seed: `${dayKey ?? 'default'}:twist-shuffled-sprint`,
      runs: 1,
    });
  }
  if (twistId === 'half-reverse') {
    const firstHalf = ALPHABET.slice(0, 13); // A..M
    const secondHalf = ALPHABET.slice(13).reverse(); // Z..N
    return [...firstHalf, ...secondHalf];
  }
  return [...ALPHABET];
}

export function isTwistDesktopKeyboardDisabled(twist: Pick<TwistSpec, 'clickOnly'>): boolean {
  return twist.clickOnly;
}

/**
 * Evaluates a Twist keyLog, honoring Sudden Death (first mistake ends the run immediately
 * and records "DEAD at {expectedLetter}").
 */
export function evaluateTwistKeyLog(params: {
  twist: Pick<TwistSpec, 'suddenDeath'>;
  sequence: readonly string[];
  keyLog: readonly KeyLogEntry[];
}): {
  suddenDeathDied: boolean;
  deadAtLetter: string | null;
  reachedIndex: number;
} {
  let reached = 0;
  for (const [idx, , correct] of params.keyLog) {
    if (!correct) {
      if (params.twist.suddenDeath) {
        return {
          suddenDeathDied: true,
          deadAtLetter: params.sequence[idx] ?? null,
          reachedIndex: reached,
        };
      }
    } else {
      reached = Math.max(reached, idx + 1);
    }
  }
  return {
    suddenDeathDied: false,
    deadAtLetter: null,
    reachedIndex: reached,
  };
}

/**
 * Boss target = per-twist par until 5+ humans played today, then the 60th-percentile
 * human time today (better-than-average wins), clamped so it is never faster than par.
 */
export function computeTwistBossTargetMs(
  twist: TwistSpec,
  realTimesMs: readonly number[]
): number {
  const valid = realTimesMs
    .filter((t) => Number.isFinite(t) && t >= 1500 && t <= twist.limitMs)
    .sort((a, b) => a - b);

  if (valid.length < 5) {
    return twist.defaultBossMs;
  }

  const pIdx = Math.max(0, Math.min(valid.length - 1, Math.floor((valid.length - 1) * 0.4)));
  const rawPace = Math.round(valid[pIdx] ?? twist.defaultBossMs);
  return Math.max(twist.defaultBossMs, Math.min(twist.limitMs, rawPace));
}

export function didBeatDailyBoss(params: {
  completed: boolean;
  passed: boolean;
  timeMs: number | null;
  bossTargetMs: number;
}): boolean {
  return (
    params.completed &&
    params.passed &&
    params.timeMs !== null &&
    params.timeMs <= params.bossTargetMs
  );
}

export function buildTwistBossGhost(params: {
  dayKey: string;
  twist: TwistSpec;
  boss?: DailyBossSpec | undefined;
  targetMs: number;
}): GhostRun {
  const boss = params.boss ?? pickBossForDay(params.dayKey);
  const seq = getTwistSequence(params.twist.id, params.dayKey);
  const rng = mulberry32(hash32(`${params.dayKey}:${boss.id}:${params.twist.id}`));
  const baseOffsets = buildBotGhostOffsets(params.targetMs, seq.length);
  const jittered = baseOffsets.map((t, i) => {
    if (i === baseOffsets.length - 1) return params.targetMs;
    const prev = i > 0 ? baseOffsets[i - 1]! : 0;
    const step = t - prev;
    return Math.max(40, Math.round(prev + step * seededRange(rng, 0.85, 1.15)));
  });

  let running = 0;
  const monotonic = jittered.map((val, idx) => {
    if (idx === jittered.length - 1) return Math.max(running + 25, params.targetMs);
    running = Math.min(params.targetMs - (jittered.length - idx) * 20, Math.max(running + 30, val));
    return running;
  });

  return {
    userId: boss.id,
    username: boss.name,
    snoovatarUrl: null,
    totalMs: monotonic[monotonic.length - 1] ?? params.targetMs,
    offsetsMs: monotonic,
    isBot: true,
  };
}
