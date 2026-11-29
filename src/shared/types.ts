export type SequenceMode = 'classic' | 'reverse' | 'shuffled';

export type SeriesFormat = 3 | 5;

export type ArenaMode = 'ranked' | 'custom' | 'bot' | 'solo';

export type KeyLayoutMode = 'qwerty-3d' | 'two-row' | 'single-ribbon';

export type AudioProfile = 'thock' | 'clicky' | 'synth' | 'mute';

export type ThemeMode = 'light' | 'dark';

export interface GameSettings {
  showAmbientBg: boolean;
  showRivalGhost: boolean;
  keyUpSound: boolean;
  showLiveStats: boolean;
}

export type TierName =
  | 'Bronze'
  | 'Silver'
  | 'Gold'
  | 'Platinum'
  | 'Diamond'
  | 'Master'
  | 'Grandmaster';

export type Continent =
  | 'Asia'
  | 'Europe'
  | 'North America'
  | 'South America'
  | 'Africa'
  | 'Oceania';

export interface CountryInfo {
  code: string;
  name: string;
  flag: string;
  continent: Continent;
}

export interface PlayerProfile {
  id: string;
  username: string;
  countryCode: string;
  elo: number;
  wins: number;
  losses: number;
  matchesPlayed: number;
  winStreak: number;
  bestWinStreak: number;
  soloBestMs: number | null;
  createdAt: number;
}

export interface BotPreset {
  id: string;
  name: string;
  countryCode: string;
  tier: TierName;
  elo: number;
  targetMs: number;
  jitterRatio: number;
  mistakeChance: number;
  tagline: string;
}

export interface RoundResult {
  roundNumber: number;
  playerTimeMs: number;
  opponentTimeMs: number | null;
  won: boolean;
  playerMistakes: number;
  playerFalseStart: boolean;
  accuracyPct: number;
}

export interface MatchSummary {
  id: string;
  mode: ArenaMode;
  sequenceMode: SequenceMode;
  seriesFormat: SeriesFormat;
  botId?: string;
  opponentName: string;
  opponentCountryCode: string;
  opponentElo: number;
  opponentTier: TierName;
  playerScore: number;
  opponentScore: number;
  won: boolean;
  eloBefore: number;
  eloAfter: number;
  eloDelta: number;
  bestSplitMs: number;
  avgAccuracyPct: number;
  rounds: RoundResult[];
  timestamp: number;
}

export interface LeaderboardEntry {
  id: string;
  username: string;
  countryCode: string;
  elo: number;
  wins: number;
  losses: number;
  soloBestMs: number | null;
  isCurrentUser?: boolean;
}

export interface ArenaConfig {
  mode: ArenaMode;
  sequenceMode: SequenceMode;
  seriesFormat: SeriesFormat;
  roomCode?: string;
  bot?: BotPreset;
  skipMatching?: boolean;
}
