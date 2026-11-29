import type { BotPreset, SequenceMode } from './types';

export const BOT_PRESETS: BotPreset[] = [
  {
    id: 'bot-bronze',
    name: 'Rook_BRZ',
    countryCode: 'BR',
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
    countryCode: 'ID',
    tier: 'Silver',
    elo: 1015,
    targetMs: 6300,
    jitterRatio: 0.28,
    mistakeChance: 0.06,
    tagline: 'Clean warmup rhythm (~6.3s A→Z)',
  },
  {
    id: 'bot-gold',
    name: 'Vanguard_IN',
    countryCode: 'IN',
    tier: 'Gold',
    elo: 1220,
    targetMs: 5200,
    jitterRatio: 0.24,
    mistakeChance: 0.045,
    tagline: 'Sharp home-row bursts (~5.2s A→Z)',
  },
  {
    id: 'bot-platinum',
    name: 'Volt_US',
    countryCode: 'US',
    tier: 'Platinum',
    elo: 1410,
    targetMs: 4500,
    jitterRatio: 0.2,
    mistakeChance: 0.03,
    tagline: 'High-pressure ranked duel (~4.5s A→Z)',
  },
  {
    id: 'bot-diamond',
    name: 'Kaze_JP',
    countryCode: 'JP',
    tier: 'Diamond',
    elo: 1610,
    targetMs: 4000,
    jitterRatio: 0.16,
    mistakeChance: 0.02,
    tagline: 'Sub-4s mechanical flow (~4.0s A→Z)',
  },
  {
    id: 'bot-master',
    name: 'Viper_KR',
    countryCode: 'KR',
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
    countryCode: 'DE',
    tier: 'Grandmaster',
    elo: 1995,
    targetMs: 3320,
    jitterRatio: 0.1,
    mistakeChance: 0.01,
    tagline: 'World-record challenger (~3.3s A→Z)',
  },
];

export function pickRivalForElo(elo: number): BotPreset {
  let closest = BOT_PRESETS[0];
  let bestDiff = Math.abs(elo - closest.elo);
  for (const bot of BOT_PRESETS) {
    const diff = Math.abs(elo - bot.elo);
    if (diff < bestDiff) {
      bestDiff = diff;
      closest = bot;
    }
  }
  const variance = Math.round((Math.random() - 0.5) * 32);
  return {
    ...closest,
    elo: Math.max(700, elo + variance),
  };
}

export interface BotTimelineEvent {
  atMs: number;
  type: 'key' | 'stun';
  index: number;
}

export function generateBotSchedule(
  bot: BotPreset,
  sequenceMode: SequenceMode = 'classic'
): { events: BotTimelineEvent[]; totalMs: number } {
  const modeMultiplier =
    sequenceMode === 'classic' ? 1 : sequenceMode === 'reverse' ? 1.25 : 1.9;
  const adjustedTarget = bot.targetMs * modeMultiplier;
  const baseStep = adjustedTarget / 26;

  const events: BotTimelineEvent[] = [];
  let elapsed = 90 + Math.random() * 80; // natural reaction time after GO!

  for (let i = 1; i <= 26; i++) {
    const jitter = 1 + (Math.random() * 2 - 1) * bot.jitterRatio;
    elapsed += Math.max(45, baseStep * jitter);

    if (i > 2 && i < 26 && Math.random() < bot.mistakeChance) {
      events.push({ atMs: Math.round(elapsed), type: 'stun', index: i - 1 });
      elapsed += 250 + Math.random() * 60;
    }

    events.push({ atMs: Math.round(elapsed), type: 'key', index: i });
  }

  return {
    events,
    totalMs: Math.round(elapsed),
  };
}
