import type { TierName } from './types';

export type TierDefinition = {
  name: TierName;
  minElo: number;
  maxElo: number | null;
  color: string;
  bgClass: string;
  borderClass: string;
  textClass: string;
  glowClass: string;
};

export const TIERS: TierDefinition[] = [
  {
    name: 'Bronze',
    minElo: 0,
    maxElo: 899,
    color: '#C2855A',
    bgClass: 'bg-[#1A1D24]',
    borderClass: 'border-white/[0.08]',
    textClass: 'text-[#D1D5DB]',
    glowClass: '',
  },
  {
    name: 'Silver',
    minElo: 900,
    maxElo: 1099,
    color: '#A1A8B3',
    bgClass: 'bg-[#1A1D24]',
    borderClass: 'border-white/[0.08]',
    textClass: 'text-[#D1D5DB]',
    glowClass: '',
  },
  {
    name: 'Gold',
    minElo: 1100,
    maxElo: 1299,
    color: '#EAB308',
    bgClass: 'bg-[#1A1D24]',
    borderClass: 'border-white/[0.08]',
    textClass: 'text-[#D1D5DB]',
    glowClass: '',
  },
  {
    name: 'Platinum',
    minElo: 1300,
    maxElo: 1499,
    color: '#2DD4BF',
    bgClass: 'bg-[#1A1D24]',
    borderClass: 'border-white/[0.08]',
    textClass: 'text-[#D1D5DB]',
    glowClass: '',
  },
  {
    name: 'Diamond',
    minElo: 1500,
    maxElo: 1699,
    color: '#60A5FA',
    bgClass: 'bg-[#1A1D24]',
    borderClass: 'border-white/[0.08]',
    textClass: 'text-[#D1D5DB]',
    glowClass: '',
  },
  {
    name: 'Master',
    minElo: 1700,
    maxElo: 1899,
    color: '#A78BFA',
    bgClass: 'bg-[#1A1D24]',
    borderClass: 'border-white/[0.08]',
    textClass: 'text-[#D1D5DB]',
    glowClass: '',
  },
  {
    name: 'Grandmaster',
    minElo: 1900,
    maxElo: null,
    color: '#F472B6',
    bgClass: 'bg-[#1A1D24]',
    borderClass: 'border-white/[0.08]',
    textClass: 'text-[#F3F4F6]',
    glowClass: '',
  },
];

export type TierProgress = {
  tier: TierDefinition;
  division: 'I' | 'II' | 'III' | '';
  label: string;
  nextTierElo: number | null;
  progressPct: number;
};

export function getTierInfo(elo: number): TierProgress {
  const safeElo = Math.max(0, Math.round(elo));
  const fallbackTier = TIERS[0];
  if (!fallbackTier) {
    throw new Error('TIERS list cannot be empty');
  }

  const tier =
    TIERS.find((t) => safeElo >= t.minElo && (t.maxElo === null || safeElo <= t.maxElo)) ??
    fallbackTier;

  if (tier.maxElo === null) {
    return {
      tier,
      division: '',
      label: tier.name,
      nextTierElo: null,
      progressPct: 100,
    };
  }

  const span = tier.maxElo - tier.minElo + 1;
  const rel = safeElo - tier.minElo;
  const pct = Math.min(100, Math.max(0, Math.round((rel / span) * 100)));

  let division: 'I' | 'II' | 'III' = 'III';
  if (rel >= (span * 2) / 3) {
    division = 'I';
  } else if (rel >= span / 3) {
    division = 'II';
  }

  return {
    tier,
    division,
    label: `${tier.name} ${division}`,
    nextTierElo: tier.maxElo + 1,
    progressPct: pct,
  };
}

export function calculateEloDelta(
  playerElo: number,
  opponentElo: number,
  won: boolean,
  matchesPlayed: number
): number {
  const kFactor = matchesPlayed < 10 ? 40 : 32;
  const expectedScore = 1 / (1 + Math.pow(10, (opponentElo - playerElo) / 400));
  const actualScore = won ? 1 : 0;
  const rawDelta = Math.round(kFactor * (actualScore - expectedScore));

  if (won) {
    return Math.max(4, rawDelta);
  }
  return Math.min(-4, rawDelta);
}
