export type SequenceMode = 'classic' | 'reverse' | 'shuffled';

export type SeriesFormat = 1 | 3 | 5;

export type ChallengeMode =
  | 'solo-daily'
  | 'duel-daily'
  | 'ranked'
  | 'friend'
  | 'bot-dojo'
  | 'sprint';

export type SoloDailyKind =
  | 'beat-the-clock'
  | 'random-letters'
  | 'reverse'
  | 'triple-run';

export type DuelDailyKind =
  | 'random-letters'
  | 'double-atoz'
  | 'reverse'
  | 'win-streak';

export type QueueType = 'ranked' | 'duel-daily';

export type KeyLayoutMode = 'qwerty-3d' | 'two-row' | 'single-ribbon';

export type AudioProfile = 'thock' | 'clicky' | 'synth' | 'mute';

export type ThemeMode = 'light' | 'dark';

export type TierName =
  | 'Bronze'
  | 'Silver'
  | 'Gold'
  | 'Platinum'
  | 'Diamond'
  | 'Master'
  | 'Grandmaster';

export type GameSettings = {
  showAmbientBg: boolean;
  showRivalGhost: boolean;
  keyUpSound: boolean;
  showLiveStats: boolean;
};

/**
 * Keystroke entry tuple logged for server verification:
 * [letterIndex, msSinceGo, correct]
 */
export type KeyLogEntry = readonly [number, number, boolean];

export type SoloChallengeSpec = {
  index: 0 | 1 | 2 | 3;
  kind: SoloDailyKind;
  name: string;
  description: string;
  sequenceMode: SequenceMode;
  runs: number;
  letterCount: number;
  limitMs: number;
};

export type DuelChallengeSpec = {
  index: 0 | 1 | 2 | 3;
  kind: DuelDailyKind;
  name: string;
  description: string;
  sequenceMode: SequenceMode;
  seriesFormat: SeriesFormat;
  runs: number;
  letterCount: number;
  roundLimitMs: number;
  streakTarget?: number | undefined;
};

export type DailyMetadata = {
  dayKey: string;
  monthKey: string;
  dayNumber: number;
  formattedDate: string;
  postTitle: string;
  solo: SoloChallengeSpec;
  duel: DuelChallengeSpec;
};

export type PlayerProfile = {
  userId: string;
  username: string;
  snoovatarUrl: string | null;
  rating: number;
  rankedWins: number;
  rankedLosses: number;
  sprintPbMs: number | null;
  recentTimes: number[];
  streak: number;
  bestStreak: number;
  lastStreakDay: string | null;
  createdAt: number;
};

export type BotPreset = {
  id: string;
  name: string;
  tier: TierName;
  elo: number;
  targetMs: number;
  jitterRatio: number;
  mistakeChance: number;
  tagline: string;
};

export type BoardTabId =
  | 'today-solo'
  | 'today-1v1'
  | 'wins-today'
  | 'wins-month'
  | 'ranked'
  | 'sprint';

export type LeaderboardRow = {
  rank: number;
  userId: string;
  username: string;
  snoovatarUrl: string | null;
  score: number;
  displayValue: string;
  rating: number;
  isCurrentUser: boolean;
};

export type LeaderboardResponse = {
  tab: BoardTabId;
  dayKey: string;
  monthKey: string;
  rows: LeaderboardRow[];
  totalPlayers: number;
  currentUserRow: LeaderboardRow | null;
};

export type SoloStatus = {
  completed: boolean;
  officialTimeMs: number | null;
  passed: boolean | null;
  unverified: boolean;
  rank: number | null;
  totalPlayers: number;
  percentileFaster: number | null;
  sharedToday: boolean;
};

export type DuelDailyStatus = {
  completed: boolean;
  officialScore: number | null;
  officialTimeMs: number | null;
  streakCount: number;
  streakGamesPlayed: number;
  streakTimesMs: number[];
  streakClean: boolean;
  rank: number | null;
  totalPlayers: number;
  percentileFaster: number | null;
  sharedToday: boolean;
};

export type InitPayload = {
  loggedIn: boolean;
  serverNow: number;
  postId: string | null;
  postDayKey: string;
  todayKey: string;
  isPastDayPost: boolean;
  todayPostId: string | null;
  todayPostUrl: string | null;
  subredditName: string | null;
  daily: DailyMetadata;
  postDaily: DailyMetadata;
  profile: PlayerProfile | null;
  soloStatus: SoloStatus;
  duelStatus: DuelDailyStatus;
  boards: Record<BoardTabId, LeaderboardResponse>;
};

export type RaceStartRequest = {
  mode: 'solo-daily' | 'sprint';
  dayKey?: string | undefined;
};

export type RaceStartResponse = {
  raceId: string;
  mode: 'solo-daily' | 'sprint';
  dayKey: string;
  sequence: string[];
  serverStartAt: number;
  limitMs: number | null;
  runs: number;
  isPractice: boolean;
  challengeName: string;
};

export type SoloFinishRequest = {
  raceId: string;
  mode: 'solo-daily' | 'sprint';
  keyLog: KeyLogEntry[];
  mistakes: number;
  falseStarted: boolean;
  timedOut?: boolean | undefined;
};

export type SoloFinishResponse = {
  accepted: boolean;
  reason?: string | undefined;
  unverified: boolean;
  timeMs: number | null;
  completed: boolean;
  passed: boolean;
  limitMs: number | null;
  reachedIndex: number;
  totalLetters: number;
  accuracyPct: number;
  isOfficialFirstFinish: boolean;
  isPractice: boolean;
  isNewPb: boolean;
  rank: number | null;
  totalPlayers: number;
  percentileFaster: number | null;
  streak: number;
  bestStreak: number;
  canShare: boolean;
  sharedToday: boolean;
  profile: PlayerProfile;
};

export type QueueParticipant = {
  userId: string;
  username: string;
  snoovatarUrl: string | null;
  rating: number;
  isBot: boolean;
  recentTimes?: number[] | undefined;
};

export type RoundSubmission = {
  userId: string;
  finished: boolean;
  validTimeMs: number | null;
  cursor: number;
  mistakes: number;
  accuracyPct: number;
  forfeited: boolean;
  unverified: boolean;
  submittedAtMs: number;
};

export type MatchRoundSummary = {
  roundNumber: number;
  winnerUserId: string | null;
  replayed: boolean;
  sequenceMode: SequenceMode;
  letterCount: number;
  players: Record<string, RoundSubmission>;
};

export type BotScheduleEvent = {
  atMs: number;
  type: 'key' | 'stun';
  index: number;
};

export type BotRoundSchedule = {
  roundNumber: number;
  totalMs: number;
  events: BotScheduleEvent[];
  accuracyPct: number;
  mistakes: number;
};

export type MatchMode = 'duel-daily' | 'ranked' | 'friend';

export type MatchState = {
  matchId: string;
  dayKey: string;
  mode: MatchMode;
  queueOrigin: QueueType | 'friend';
  unrankedBotFallback: boolean;
  duelKind?: DuelDailyKind | undefined;
  sequenceMode: SequenceMode;
  seriesFormat: SeriesFormat;
  runs: number;
  letterCount: number;
  roundLimitMs: number;
  status: 'countdown' | 'racing' | 'round-over' | 'finished';
  players: [QueueParticipant, QueueParticipant];
  playerIds: [string, string];
  scores: Record<string, number>;
  currentRound: number;
  roundStartAt: number;
  roundSeed: string;
  sequence: string[];
  submissions: Record<string, RoundSubmission>;
  roundHistory: MatchRoundSummary[];
  winnerUserId: string | null;
  botSchedules?: Record<number, BotRoundSchedule> | undefined;
  eloChanges?: Record<string, { before: number; after: number; delta: number }> | undefined;
  streakUpdate?: { streak: number; bestStreak: number } | undefined;
  dailyCompletedBy?: Record<
    string,
    {
      officialTimeMs: number | null;
      rank: number | null;
      totalPlayers: number;
      percentileFaster: number | null;
      streakCount: number;
      streakClean: boolean;
    }
  > | undefined;
  lastHeartbeatAt: Record<string, number>;
  lastProgressAt: Record<string, number>;
  lastProgressIndex: Record<string, number>;
  createdAt: number;
  updatedAt: number;
  reason?: string | undefined;
};

export type QueueStatusResponse = {
  status: 'idle' | 'queued' | 'matched';
  queue: QueueType | null;
  waitedMs: number;
  match?: MatchState | undefined;
};

export type FriendRoomCreateRequest = {
  sequenceMode: SequenceMode;
  seriesFormat: 3 | 5;
};

export type FriendRoom = {
  code: string;
  host: QueueParticipant;
  sequenceMode: SequenceMode;
  seriesFormat: 3 | 5;
  matchId: string | null;
  createdAt: number;
};

export type RealtimeUserEvent =
  | { type: 'match_found'; matchId: string; match: MatchState }
  | { type: 'friend_joined'; code: string; matchId: string; match: MatchState };

export type RealtimeMatchEvent =
  | { type: 'match_found'; match: MatchState }
  | {
      type: 'round_ready';
      matchId: string;
      round: number;
      sequence: string[];
      serverStartAt: number;
      roundLimitMs: number;
      runs: number;
    }
  | { type: 'progress'; matchId: string; round: number; userId: string; index: number }
  | { type: 'round_result'; matchId: string; summary: MatchRoundSummary; match: MatchState }
  | { type: 'match_result'; matchId: string; match: MatchState }
  | { type: 'opponent_left'; matchId: string; userId: string; match: MatchState };

export type FlaggedRunRecord = {
  id: string;
  userId: string;
  username: string;
  mode: 'solo-daily' | 'duel-daily' | 'ranked' | 'sprint';
  dayKey: string;
  timeMs: number;
  equivalent26Ms: number;
  letterCount: number;
  scoreValue: number;
  boardKey: string;
  lockKey?: string | undefined;
  matchId?: string | undefined;
  createdAt: number;
  status: 'pending' | 'approved' | 'rejected';
};

export type ShareRequest = {
  challengeKind: 'solo-daily' | 'duel-daily';
  dayKey: string;
  allowRunAsUser?: boolean | undefined;
};

export type ShareResponse = {
  ok: boolean;
  alreadyShared: boolean;
  postedAs: 'USER' | 'APP';
  commentText: string;
  error?: string | undefined;
};
