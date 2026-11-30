import { getDayNumber } from './calendar';
import { buildBotGhostOffsets } from './ghosts';
import { PAR_MS } from './par';
import { hash32, mulberry32, seededRange } from './rng';
import { ALPHABET } from './sequences';
import type { DailyBossSpec, GhostRun, KeyLogEntry, TwistId, TwistSpec } from './types';
import { pickBossForDay } from './bosses';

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
] as const;

export function getTwistSpecById(id: TwistId): TwistSpec {
  return TWIST_CATALOG.find((t) => t.id === id) ?? TWIST_CATALOG[0]!;
}

/**
 * Computes the 6-day shuffled permutation block for `blockIndex`,
 * guaranteed so block[0] never equals prevBlock[5].
 */
function getPermutedBlock(blockIndex: number): TwistSpec[] {
  const n = TWIST_CATALOG.length;
  const order = [...TWIST_CATALOG];
  const rng = mulberry32(hash32(`twist-block:${blockIndex}`));
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const a = order[i];
    const b = order[j];
    if (a && b) {
      order[i] = b;
      order[j] = a;
    }
  }
  return order;
}

function getBlockEndingTwistId(blockIndex: number): TwistId {
  const block = getPermutedBlock(blockIndex);
  return block[block.length - 1]!.id;
}

/**
 * Returns today's Twist deterministically by dayKey, guaranteeing two consecutive
 * days never repeat the same twist.
 */
export function getTwistForDay(dayKey: string): TwistSpec {
  const dayNumber = getDayNumber(dayKey);
  const blockLen = TWIST_CATALOG.length;
  const blockIdx = Math.floor(dayNumber / blockLen);
  const posInBlock = ((dayNumber % blockLen) + blockLen) % blockLen;

  const block = getPermutedBlock(blockIdx);
  if (blockIdx > 0) {
    const prevLast = getBlockEndingTwistId(blockIdx - 1);
    if (block[0]!.id === prevLast) {
      const swap = block[1]!;
      block[1] = block[0]!;
      block[0] = swap;
    }
  }

  return block[posInBlock] ?? TWIST_CATALOG[0]!;
}

export function getTwistSequence(twistId: TwistId): string[] {
  if (twistId === 'reverse') {
    return [...ALPHABET].reverse();
  }
  if (twistId === 'skip') {
    return ALPHABET.filter((_, idx) => idx % 2 === 0);
  }
  if (twistId === 'vowel-free') {
    return ALPHABET.filter((ch) => ch !== 'A' && ch !== 'E' && ch !== 'I' && ch !== 'O' && ch !== 'U');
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

  // 40th-fastest index -> faster than 60% of runners (60th percentile pace), never < par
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
  const seq = getTwistSequence(params.twist.id);
  const rng = mulberry32(hash32(`${params.dayKey}:${boss.id}:${params.twist.id}`));
  const baseOffsets = buildBotGhostOffsets(params.targetMs, seq.length);
  const jittered = baseOffsets.map((t, i) => {
    if (i === baseOffsets.length - 1) return params.targetMs;
    const prev = i > 0 ? baseOffsets[i - 1]! : 0;
    const step = t - prev;
    return Math.max(40, Math.round(prev + step * seededRange(rng, 0.85, 1.15)));
  });

  // Ensure monotonic offsets ending strictly on targetMs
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
