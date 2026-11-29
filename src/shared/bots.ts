import { GAME_CONFIG, SMART_BOT_CONFIG } from './config';
import { hash32, mulberry32, seededRange } from './rng';
import type {
  BotPreset,
  BotRoundSchedule,
  BotScheduleEvent,
  SequenceMode,
} from './types';

export const BOT_PRESETS: BotPreset[] = [
  {
    id: 'bot-bronze',
    name: 'Rook_BRZ',
    tier: 'Bronze',
    elo: 820,
    targetMs: 7800,
    jitterRatio: 0.35,
    mistakeChance: 0.08,
    tagline: 'Steady beginner pacing (~7.8s A→Z)',
  },
  {
    id: 'bot-silver',
    name: 'Pulse_SLV',
    tier: 'Silver',
    elo: 1015,
    targetMs: 6300,
    jitterRatio: 0.28,
    mistakeChance: 0.06,
    tagline: 'Clean warmup rhythm (~6.3s A→Z)',
  },
  {
    id: 'bot-gold',
    name: 'Vanguard_GLD',
    tier: 'Gold',
    elo: 1220,
    targetMs: 5200,
    jitterRatio: 0.24,
    mistakeChance: 0.045,
    tagline: 'Sharp home-row bursts (~5.2s A→Z)',
  },
  {
    id: 'bot-platinum',
    name: 'Volt_PLT',
    tier: 'Platinum',
    elo: 1410,
    targetMs: 4500,
    jitterRatio: 0.2,
    mistakeChance: 0.03,
    tagline: 'High-pressure ranked duel (~4.5s A→Z)',
  },
  {
    id: 'bot-diamond',
    name: 'Kaze_DMD',
    tier: 'Diamond',
    elo: 1610,
    targetMs: 4000,
    jitterRatio: 0.16,
    mistakeChance: 0.02,
    tagline: 'Sub-4s mechanical flow (~4.0s A→Z)',
  },
  {
    id: 'bot-master',
    name: 'Viper_MST',
    tier: 'Master',
    elo: 1810,
    targetMs: 3600,
    jitterRatio: 0.13,
    mistakeChance: 0.015,
    tagline: 'Tournament finalist pace (~3.6s A→Z)',
  },
  {
    id: 'bot-gm',
    name: 'Apex_Zero',
    tier: 'Grandmaster',
    elo: 1995,
    targetMs: 3320,
    jitterRatio: 0.1,
    mistakeChance: 0.01,
    tagline: 'Grandmaster sprinter (~3.3s A→Z)',
  },
];

const SMART_BOT_NAMES = [
  'TempoBot',
  'SwiftBot',
  'DashBot',
  'KeyBot',
  'CadenceBot',
  'SwitchBot',
  'SnapBot',
  'PulseBot',
] as const;

export function pickSmartBotName(seed: string): string {
  const idx = hash32(seed) % SMART_BOT_NAMES.length;
  return SMART_BOT_NAMES[idx] ?? 'TempoBot';
}

export function pickRivalForElo(elo: number): BotPreset {
  const first = BOT_PRESETS[0];
  if (!first) {
    throw new Error('BOT_PRESETS cannot be empty');
  }
  let closest = first;
  let bestDiff = Math.abs(elo - closest.elo);
  for (const bot of BOT_PRESETS) {
    const diff = Math.abs(elo - bot.elo);
    if (diff < bestDiff) {
      bestDiff = diff;
      closest = bot;
    }
  }
  return closest;
}

/**
 * Normalizes recent player times and returns per-letter pace in ms/letter.
 * Uses the median of the last 5 recent normalized times if >= 3 exist,
 * otherwise falls back to Silver preset pace (6300ms per 26 letters).
 */
export function computeSmartBotMsPerLetter(recentTimesMsPerLetter: readonly number[]): number {
  const valid = recentTimesMsPerLetter.filter((v) => Number.isFinite(v) && v > 0);
  if (valid.length < SMART_BOT_CONFIG.minRecentRacesForPersonalBasis) {
    return SMART_BOT_CONFIG.defaultSilverTargetMs / GAME_CONFIG.alphabetLength;
  }

  const windowSlice = valid.slice(-SMART_BOT_CONFIG.recentWindowSize);
  const sorted = [...windowSlice].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid] ?? SMART_BOT_CONFIG.defaultSilverTargetMs / GAME_CONFIG.alphabetLength;
  }
  const low = sorted[mid - 1] ?? 0;
  const high = sorted[mid] ?? 0;
  return (low + high) / 2;
}

export type BotScheduleParams = {
  roundNumber: number;
  msPerLetter: number;
  letterCount: number;
  sequenceMode: SequenceMode;
  jitterRatio: number;
  mistakeChance: number;
  reactionDelayMinMs: number;
  reactionDelayMaxMs: number;
  seed?: string | undefined;
};

export function generateBotScheduleFromParams(params: BotScheduleParams): BotRoundSchedule {
  const rng = params.seed !== undefined ? mulberry32(hash32(params.seed)) : Math.random;

  const modeMultiplier =
    params.sequenceMode === 'classic'
      ? 1
      : params.sequenceMode === 'reverse'
        ? 1.15
        : 1.45;
  const baseStep = params.msPerLetter * modeMultiplier;

  const events: BotScheduleEvent[] = [];
  let elapsed = seededRange(rng, params.reactionDelayMinMs, params.reactionDelayMaxMs);
  let mistakes = 0;

  for (let i = 1; i <= params.letterCount; i++) {
    const jitter = 1 + (rng() * 2 - 1) * params.jitterRatio;
    elapsed += Math.max(45, baseStep * jitter);

    if (i > 2 && i < params.letterCount && rng() < params.mistakeChance) {
      mistakes += 1;
      events.push({ atMs: Math.round(elapsed), type: 'stun', index: i - 1 });
      elapsed += SMART_BOT_CONFIG.mistakeStunMs;
    }

    events.push({ atMs: Math.round(elapsed), type: 'key', index: i });
  }

  const totalAttempts = params.letterCount + mistakes;
  const accuracyPct =
    totalAttempts > 0
      ? Math.max(0, Math.min(100, Math.round((params.letterCount / totalAttempts) * 1000) / 10))
      : 100;

  return {
    roundNumber: params.roundNumber,
    totalMs: Math.round(elapsed),
    events,
    accuracyPct,
    mistakes,
  };
}

/**
 * Server-deterministic Smart Bot schedule generator per Spec Section 7.
 */
export function generateSmartBotRoundSchedule(options: {
  roundNumber: number;
  recentTimesMsPerLetter: readonly number[];
  letterCount: number;
  sequenceMode: SequenceMode;
  seed: string;
}): BotRoundSchedule {
  const rng = mulberry32(hash32(`${options.seed}:pace`));
  const basisPerLetter = computeSmartBotMsPerLetter(options.recentTimesMsPerLetter);
  const scaleFactor = seededRange(
    rng,
    SMART_BOT_CONFIG.paceFactorMin,
    SMART_BOT_CONFIG.paceFactorMax
  );

  return generateBotScheduleFromParams({
    roundNumber: options.roundNumber,
    msPerLetter: basisPerLetter * scaleFactor,
    letterCount: options.letterCount,
    sequenceMode: options.sequenceMode,
    jitterRatio: SMART_BOT_CONFIG.jitterRatio,
    mistakeChance: SMART_BOT_CONFIG.mistakeChance,
    reactionDelayMinMs: SMART_BOT_CONFIG.reactionDelayMinMs,
    reactionDelayMaxMs: SMART_BOT_CONFIG.reactionDelayMaxMs,
    seed: `${options.seed}:events`,
  });
}

/**
 * Generates an unranked preset bot schedule for Bot Dojo practice.
 */
export function generatePresetBotSchedule(
  bot: BotPreset,
  sequenceMode: SequenceMode = 'classic',
  letterCount: number = GAME_CONFIG.alphabetLength,
  seed?: string
): BotRoundSchedule {
  return generateBotScheduleFromParams({
    roundNumber: 1,
    msPerLetter: bot.targetMs / GAME_CONFIG.alphabetLength,
    letterCount,
    sequenceMode,
    jitterRatio: bot.jitterRatio,
    mistakeChance: bot.mistakeChance,
    reactionDelayMinMs: 90,
    reactionDelayMaxMs: 170,
    seed,
  });
}
