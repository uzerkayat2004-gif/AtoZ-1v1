import rawDefinitions from './ruleDefinitions.json';
import { hash32, mulberry32 } from './rng';
import { ALPHABET, generateSequence } from './sequences';

export type RuleMode = 'solo' | '1v1' | '1v1-ranked' | 'twist' | 'troll' | 'cup' | 'custom';

export type RuleSequenceKind =
  | 'classic'
  | 'reverse'
  | 'shuffled'
  | 'every-other'
  | 'double-vowels'
  | 'speed-ladder'
  | 'alphabet-sandwich'
  | 'skip-two'
  | 'relay'
  | 'vowel-free'
  | 'half-reverse';

export type RuleDefinition = {
  ruleId: string;
  mode: RuleMode;
  legacyKind: string;
  name: string;
  description: string;
  explainerClipId: string;
  explainerScript: string;
  sequenceKind: RuleSequenceKind;
  runs: number;
  letterCount: number;
  limitMs: number;
  parMs: number;
  seriesFormat?: 1 | 3 | 5 | 7 | undefined;
  suddenDeath?: boolean | undefined;
  blindAfterIndex?: number | undefined;
  blackoutAfterMs?: number | undefined;
  blackoutImmediate?: boolean | undefined;
  clickOnly?: boolean | undefined;
  mirrored?: boolean | undefined;
  handicapEnabled?: boolean | undefined;
  requireShift?: boolean | undefined;
  typoTaxMs?: number | undefined;
  memoryFlashMs?: number | undefined;
  countdownSprint?: boolean | undefined;
  tugOfWar?: boolean | undefined;
  stealOnMistake?: boolean | undefined;
  pressureShrink?: boolean | undefined;
  mixedBo7?: boolean | undefined;
  voiceCharacter?: 'gremlin' | undefined;
  changesTyping: boolean;
};

export type LockedDailySchedule = {
  dayKey: string;
  soloRuleId: string;
  duelRuleId: string;
  twistRuleId: string;
  trollRuleId: string;
  lockedAtMs: number;
};

const VOWELS = new Set(['A', 'E', 'I', 'O', 'U']);

export const RULE_REGISTRY: readonly RuleDefinition[] = rawDefinitions as RuleDefinition[];

const RULE_BY_ID = new Map<string, RuleDefinition>(
  RULE_REGISTRY.map((rule) => [rule.ruleId, rule])
);

export const SOLO_RULES: readonly RuleDefinition[] = RULE_REGISTRY.filter((r) => r.mode === 'solo');
export const DUEL_RULES: readonly RuleDefinition[] = RULE_REGISTRY.filter((r) => r.mode === '1v1');
export const TWIST_RULES: readonly RuleDefinition[] = RULE_REGISTRY.filter((r) => r.mode === 'twist');
export const CUSTOM_RULES: readonly RuleDefinition[] = RULE_REGISTRY.filter((r) => r.mode === 'custom');

export function getRuleById(ruleId: string): RuleDefinition | undefined {
  return RULE_BY_ID.get(ruleId);
}

export function requireRuleById(ruleId: string): RuleDefinition {
  const found = RULE_BY_ID.get(ruleId);
  if (!found) {
    throw new Error(`Unknown ruleId in RULE_REGISTRY: ${ruleId}`);
  }
  return found;
}

export function resolveRuleIdByModeAndLegacyKind(
  mode: RuleMode,
  legacyKind: string
): string | undefined {
  return RULE_REGISTRY.find((r) => r.mode === mode && r.legacyKind === legacyKind)?.ruleId;
}

/**
 * Hard challenges that change WHAT you type or the order (`changesTyping = true`)
 * run as 1 round (Bo1) in 1v1 daily matches. Plain A-Z and penalty-only rules
 * keep their default format (Best of 3 / Best of 5).
 */
export function resolveDaily1v1SeriesFormat(
  rules: readonly (Pick<RuleDefinition, 'changesTyping'> | undefined | null)[],
  defaultFormat: 1 | 3 | 5 | 7 = 3
): 1 | 3 | 5 | 7 {
  if (rules.some((r) => Boolean(r?.changesTyping))) {
    return 1;
  }
  return defaultFormat;
}

export function formatSeriesFormatLabel(seriesFormat: 1 | 3 | 5 | 7): string {
  if (seriesFormat === 1) return '1 round';
  return `Best of ${seriesFormat}`;
}

export function formatSeriesFormatShort(seriesFormat: 1 | 3 | 5 | 7): string {
  if (seriesFormat === 1) return '1 round';
  return `Bo${seriesFormat}`;
}

const BO7_ROUND_SEQUENCE_KINDS: readonly RuleSequenceKind[] = [
  'classic',
  'reverse',
  'shuffled',
  'every-other',
  'double-vowels',
  'alphabet-sandwich',
  'half-reverse',
] as const;

export function generateSequenceForKind(
  sequenceKind: RuleSequenceKind,
  opts?: { runs?: number | undefined; seed?: string | undefined }
): string[] {
  const runs = Math.max(1, opts?.runs ?? 1);

  if (sequenceKind === 'classic') {
    return generateSequence('classic', { runs });
  }
  if (sequenceKind === 'reverse') {
    return generateSequence('reverse', { runs });
  }
  if (sequenceKind === 'shuffled') {
    return generateSequence('shuffled', { runs, seed: opts?.seed });
  }
  if (sequenceKind === 'every-other') {
    return ALPHABET.filter((_, idx) => idx % 2 === 0);
  }
  if (sequenceKind === 'skip-two') {
    return ALPHABET.filter((_, idx) => idx % 3 === 0);
  }
  if (sequenceKind === 'vowel-free') {
    return ALPHABET.filter((ch) => !VOWELS.has(ch));
  }
  if (sequenceKind === 'double-vowels') {
    const out: string[] = [];
    for (const ch of ALPHABET) {
      out.push(ch);
      if (VOWELS.has(ch)) out.push(ch);
    }
    return out;
  }
  if (sequenceKind === 'speed-ladder') {
    return [...ALPHABET.slice(0, 13), ...ALPHABET];
  }
  if (sequenceKind === 'alphabet-sandwich') {
    const out: string[] = [];
    for (let i = 0; i < 13; i++) {
      out.push(ALPHABET[i]!);
      out.push(ALPHABET[25 - i]!);
    }
    return out;
  }
  if (sequenceKind === 'relay') {
    return [...ALPHABET, ...[...ALPHABET].reverse()];
  }
  if (sequenceKind === 'half-reverse') {
    return [...ALPHABET.slice(0, 13), ...ALPHABET.slice(13).reverse()];
  }
  return [...ALPHABET];
}

export function generateSequenceForRule(
  ruleId: string,
  opts?: { seed?: string | undefined; roundNumber?: number | undefined }
): string[] {
  const rule = requireRuleById(ruleId);
  if (rule.mixedBo7) {
    const rIdx = Math.max(0, (opts?.roundNumber ?? 1) - 1) % BO7_ROUND_SEQUENCE_KINDS.length;
    const roundKind = BO7_ROUND_SEQUENCE_KINDS[rIdx] ?? 'classic';
    return generateSequenceForKind(roundKind, {
      runs: 1,
      seed: opts?.seed ? `${opts.seed}:bo7r${rIdx + 1}` : undefined,
    });
  }
  return generateSequenceForKind(rule.sequenceKind, {
    runs: rule.runs,
    seed: opts?.seed ?? rule.ruleId,
  });
}

/**
 * Deterministic block-based rotation with a guaranteed 7-day rolling no-repeat window
 * for any pool with >= 8 rules (Solo = 16, 1v1 = 10, Twist = 10).
 */
const rotationBlockCache = new Map<string, RuleDefinition[]>();

function buildNoRepeatBlock(
  poolKey: string,
  pool: readonly RuleDefinition[],
  blockIndex: number,
  prevBlock?: RuleDefinition[]
): RuleDefinition[] {
  const n = pool.length;
  const rng = mulberry32(hash32(`rule-rot-v17:${poolKey}:${blockIndex}`));
  const shuffled = [...pool];
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const a = shuffled[i]!;
    const b = shuffled[j]!;
    shuffled[i] = b;
    shuffled[j] = a;
  }

  if (!prevBlock || prevBlock.length !== n || n < 8) {
    return shuffled;
  }

  const lookback = Math.min(6, n - 2);
  const result: RuleDefinition[] = [];
  const remaining = [...shuffled];

  for (let i = 0; i < n; i++) {
    const forbidden = new Set<string>();
    for (let k = 1; k <= lookback; k++) {
      const idx = i - k;
      if (idx < 0) {
        const prevItem = prevBlock[n + idx];
        if (prevItem) forbidden.add(prevItem.ruleId);
      } else {
        const curItem = result[idx];
        if (curItem) forbidden.add(curItem.ruleId);
      }
    }
    const pickIdx = remaining.findIndex((item) => !forbidden.has(item.ruleId));
    const chosen = pickIdx >= 0 ? remaining.splice(pickIdx, 1)[0]! : remaining.shift()!;
    result.push(chosen);
  }
  return result;
}

export function pickNoRepeatRuleForDayNumber(
  poolKey: string,
  pool: readonly RuleDefinition[],
  dayNumber: number
): RuleDefinition {
  const n = pool.length;
  const blockIdx = Math.floor(dayNumber / n);
  const posInBlock = ((dayNumber % n) + n) % n;
  const cacheKey = `${poolKey}:${blockIdx}`;
  const cached = rotationBlockCache.get(cacheKey);
  if (cached) {
    return cached[posInBlock] ?? pool[0]!;
  }

  const anchor = Math.max(0, blockIdx - 2);
  let prev = rotationBlockCache.get(`${poolKey}:${anchor - 1}`);
  for (let b = anchor; b <= blockIdx; b++) {
    const k = `${poolKey}:${b}`;
    const existing = rotationBlockCache.get(k);
    if (existing) {
      prev = existing;
      continue;
    }
    const built = buildNoRepeatBlock(poolKey, pool, b, prev);
    rotationBlockCache.set(k, built);
    prev = built;
  }

  const finalBlock = rotationBlockCache.get(cacheKey) ?? [...pool];
  return finalBlock[posInBlock] ?? pool[0]!;
}
