import { context, reddit, redis } from '@devvit/web/server';
import {
  ANTI_CHEAT_CONFIG,
  BOARD_CONFIG,
  COUNTRY_CONFIG,
  ELO_CONFIG,
  GAME_CONFIG,
  LIVE_MATCH_CONFIG,
} from '../../shared/config';
import { pickBossForDay } from '../../shared/bosses';
import { CONTINENTS, getCountryByCode, isValidCountryCode } from '../../shared/countries';
import { isValidMusicTrackId, type MusicTrackId } from '../../shared/musicTracks';
import { computeInactivityDecay } from '../../shared/elo';
import {
  buildBotGhostOffsets,
  buildFeedPreviewGhosts,
  mergeLeaderboardWithStoredGhosts,
} from '../../shared/ghosts';
import { formatMs } from '../../shared/typingEngine';
import {
  advanceDailyStreak,
  computePercentileFaster,
  decodeWinStreakBoardScore,
} from '../../shared/scoring';
import {
  computeTwistBossTargetMs,
  getTwistForDay,
  getTwistSpecByRuleId,
} from '../../shared/twists';
import {
  computeGremlinTargetMs,
  getDailyTrollPranks,
  getTrollWeekdayDifficulty,
  isTrollKeyboardDay,
  TROLL_LIMIT_MS,
} from '../../shared/troll';
import {
  getDuelChallengeForDay,
  getSoloChallengeForDay,
  getUtcDayKey,
  getYesterdayDayKey,
} from '../../shared/calendar';
import type { LockedDailySchedule } from '../../shared/rules';
import { FEATURE_EXPLAINER_IDS } from '../../shared/featureExplainers';
import { getDailyAnnouncerForDay } from '../../shared/voices';
import type {
  BoardTabId,
  DuelDailyStatus,
  EloHistoryPoint,
  FlaggedRunRecord,
  GhostRun,
  LeaderboardResponse,
  LeaderboardRow,
  ModePbEntry,
  PlayerProfile,
  QueueType,
  RankedStanding,
  RankingScope,
  RecentMatchEntry,
  SoloDailyKind,
  SoloStatus,
  TrollPrankSpec,
  TrollStatus,
  TwistStatus,
  UserRulePbGhost,
  VoiceSessionState,
} from '../../shared/types';

export const REDIS_KEYS = {
  profile: (userId: string) => `profile:${userId}`,
  lbSolo: (dayKey: string) => `lb:solo:${dayKey}`,
  soloDone: (dayKey: string, userId: string) => `solo:done:${dayKey}:${userId}`,
  lbDuel: (dayKey: string) => `lb:duel:${dayKey}`,
  duelDone: (dayKey: string, userId: string) => `duel:done:${dayKey}:${userId}`,
  duelStreak: (dayKey: string, userId: string) => `duel:streak:${dayKey}:${userId}`,
  lbTwist: (dayKey: string) => `lb:twist:${dayKey}`,
  twistDone: (dayKey: string, userId: string) => `twist:done:${dayKey}:${userId}`,
  twistTimes: (dayKey: string) => `twist:times:${dayKey}`,
  twistBeaten: (dayKey: string) => `twist:beaten:${dayKey}`,
  twistRace: (raceId: string) => `twist:race:${raceId}`,
  lbTroll: (dayKey: string) => `lb:troll:${dayKey}`,
  trollDone: (dayKey: string, userId: string) => `troll:done:${dayKey}:${userId}`,
  trollTimes: (dayKey: string) => `troll:times:${dayKey}`,
  trollBeaten: (dayKey: string) => `troll:beaten:${dayKey}`,
  trollRace: (raceId: string) => `troll:race:${raceId}`,
  customChallenge: (id: string) => `custom:challenge:${id}`,
  customCreatedCount: (dayKey: string, userId: string) => `challengeLimit:${userId}:${dayKey}`,
  challengeLimit: (userId: string, dayKey: string) => `challengeLimit:${userId}:${dayKey}`,
  customRace: (raceId: string) => `custom:race:${raceId}`,
  postCustomChallenge: (postId: string) => `post:${postId}:customChallengeId`,
  challengePost: (challengeId: string) => `custom:post:${challengeId}`,
  customLeadAlertLock: (challengeId: string, changedAtMs: number) =>
    `custom:leadAlert:${challengeId}:${changedAtMs}`,
  customJoinCode: (code: string) => `custom:code:${code.trim().toUpperCase()}`,
  userChallengesMade: (userId: string) => `custom:made:${userId}`,
  userChallengesJoined: (userId: string) => `custom:joined:${userId}`,
  allCustomChallenges: 'custom:all',
  customChallengesBackfillDone: 'custom:backfill:v2',
  customChallengesUserBackfillDone: (userId: string) => `custom:backfill:user:${userId}:v2`,
  winsDay: (dayKey: string) => `wins:day:${dayKey}`,
  winsMonth: (monthKey: string) => `wins:month:${monthKey}`,
  lbCupWins: 'lb:cup:wins',
  cupState: (dayKey: string) => `cup:state:${dayKey}`,
  cupLock: (dayKey: string) => `cup:lock:${dayKey}`,
  cupYesterdayChamp: (dayKey: string) => `cup:champ:${dayKey}`,
  lbRating: 'lb:rating',
  rankWorld: 'rank:world',
  rankCont: (contCode: string) => `rank:cont:${contCode.toUpperCase()}`,
  rankCountry: (countryCode: string) => `rank:cc:${countryCode.toUpperCase()}`,
  lbSprint: 'lb:sprint',
  postNumberCounter: 'daily:postCount',
  dayPostNumber: (dayKey: string) => `daily:dayNumber:${dayKey}`,
  dailyPost: (dayKey: string) => `daily:${dayKey}:postId`,
  postDay: (postId: string) => `post:${postId}:dayKey`,
  pinnedComment: (postId: string) => `post:${postId}:pinnedCommentId`,
  pinnedCreateLock: (postId: string) => `post:${postId}:pinnedCreateLock`,
  pinnedUpdateLock: (postId: string) => `post:${postId}:pinnedUpdateLock`,
  pinnedUpdateDirty: (postId: string) => `post:${postId}:pinnedUpdateDirty`,
  pinnedTop3Sig: (postId: string) => `post:${postId}:pinnedTop3Sig`,
  pinnedFrozen: (postId: string) => `post:${postId}:pinnedFrozen`,
  champions: (dayKey: string) => `daily:champions:${dayKey}`,
  dailyChallengeOverride: (dayKey: string) => `daily:communityChallenge:${dayKey}`,
  challengeMakerByUsername: (usernameLower: string) =>
    `challenge:maker:${usernameLower.toLowerCase()}`,
  appFlair: (userId: string) => `flair:appSet:${userId}`,
  postResultLock: (dayKey: string, userId: string) => `share:resultComment:${dayKey}:${userId}`,
  ghostsSolo: (dayKey: string) => `ghosts:solo:${dayKey}`,
  ghostsSprint: 'ghosts:sprint',
  racedToday: (dayKey: string) => `raced:day:${dayKey}`,
  activeMatches: 'matches:active',
  emoteCooldown: (matchId: string, userId: string) => `emote:cd:${matchId}:${userId}`,
  race: (raceId: string) => `race:${raceId}`,
  rateStart: (userId: string, bucket: number) => `ratelimit:starts:${userId}:${bucket}`,
  queue: (queue: QueueType, dayKey: string) =>
    queue === 'ranked' ? 'queue:ranked' : `queue:duel:${dayKey}`,
  queueMeta: (userId: string) => `queue:meta:${userId}`,
  userMatch: (userId: string) => `user:match:${userId}`,
  match: (matchId: string) => `match:${matchId}`,
  room: (code: string) => `room:${code.toUpperCase()}`,
  shareLock: (
    dayKey: string,
    kind: 'solo-daily' | 'duel-daily' | 'cup-daily' | 'twist-daily' | 'troll-daily',
    userId: string
  ) => `share:${dayKey}:${kind}:${userId}`,
  flaggedIds: 'flagged:runs:ids',
  flaggedRun: (id: string) => `flagged:run:${id}`,
  dailySchedule: (dayKey: string) => `schedule:${dayKey}`,
  pbGhost: (userId: string, ruleId: string) => `pbghost:${userId}:${ruleId}`,
  shareImageUrl: (resultKey: string) => `shareimg:${resultKey}`,
  voiceWelcomeSeen: (userId: string) => `voice:welcome:${userId}`,
  voiceExplainerSeen: (dayKey: string, userId: string, ruleId: string) =>
    `voice:explainer:${dayKey}:${userId}:${ruleId}`,
  voiceFeatureExplainerSeen: (userId: string, featureId: string) =>
    `voice:feature-explainer:${userId}:${featureId}`,
  rateLimitBucket: (scope: string, subject: string, bucket: number) =>
    `ratelimit:${scope}:${subject}:${bucket}`,
  suggestDailyCount: (dayKey: string, userId: string) => `suggest:daily:${dayKey}:${userId}`,
  customPostLock: (challengeId: string) => `custom:postlock:${challengeId}`,
  liveRequestCooldown: (challengeId: string, userId: string) =>
    `custom:livereqcd:${challengeId}:${userId}`,
  cupSession: (dayKey: string, matchId: string, userId: string) =>
    `cup:session:${dayKey}:${matchId}:${userId}`,
  activeCupSession: (userId: string) => `cup:active:${userId}`,
  cupReminder: (targetDayKey: string, userId: string) => `cup:reminder:${targetDayKey}:${userId}`,
  cupReminderSent: (targetDayKey: string, userId: string, kind: string) =>
    `cup:reminder:sent:${targetDayKey}:${userId}:${kind}`,
  dojoSession: (userId: string) => `dojo:session:${userId}`,
  appPinnedDailyPosts: 'daily:app_pinned_posts',
};

/**
 * Atomic per-window rate limiter using Redis INCRBY.
 * Returns true if the request is within `maxCount` for the current `windowSec` bucket.
 */
export async function checkRateLimit(params: {
  scope: string;
  subject: string;
  maxCount: number;
  windowSec: number;
  nowMs?: number | undefined;
}): Promise<boolean> {
  const nowMs = params.nowMs ?? Date.now();
  const bucket = Math.floor(nowMs / (params.windowSec * 1000));
  const key = REDIS_KEYS.rateLimitBucket(params.scope, params.subject, bucket);
  try {
    const count = await redis.incrBy(key, 1);
    if (count === 1) {
      await redis.expire(key, params.windowSec + 5);
    }
    return count <= params.maxCount;
  } catch {
    return true;
  }
}

/**
 * Atomic one-shot lock acquisition via Redis INCRBY.
 * Returns true ONLY for the first caller while the key is live (ttlSec).
 */
export async function tryAcquireAtomicLock(lockKey: string, ttlSec: number): Promise<boolean> {
  const count = await redis.incrBy(lockKey, 1);
  if (count === 1) {
    await redis.expire(lockKey, Math.max(1, Math.ceil(ttlSec)));
    return true;
  }
  return false;
}

export function createRandomId(prefix: string): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${Date.now().toString(36)}_${hex}`;
}

/**
 * Adds a tiny monotonic tiebreaker fraction so equal scores sort by earliest submission.
 * Note: Math.floor(score) always recovers the exact integer ms / composite score.
 * - For Win Streak composite scores (>= 1e9, single-day board), uses UTC day-offset
 *   scaled by 1e8 so float64 preserves sub-second tie precision without collapsing.
 * - For normal scores (< 1e9), uses ms since 2023-11-14 scaled by 1e12 (monotonic to 2055).
 */
export function buildTieBreakScore(rawIntScore: number, nowMs: number = Date.now()): number {
  const base = Math.floor(rawIntScore);
  if (base >= BOARD_CONFIG.winStreakLateOffset) {
    const dayOffsetMs = ((nowMs % 86_400_000) + 86_400_000) % 86_400_000;
    const fraction = Math.min(0.99, Math.max(0.000001, dayOffsetMs / 100_000_000));
    return base + fraction;
  }
  const epochOrigin = 1_700_000_000_000; // 2023-11-14T22:13:20Z
  const clamped = Math.max(0, nowMs - epochOrigin);
  const fraction = Math.min(0.99, Math.max(0.000001, clamped / 1e12));
  return base + fraction;
}

function parseIntOrDefault(val: string | undefined, fallback: number): number {
  if (!val) return fallback;
  const parsed = Number.parseInt(val, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseRecentTimes(raw: string | undefined): number[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  } catch {
    return [];
  }
}

function parsePbOffsets(raw: string | undefined): number[] | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const nums = parsed.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0);
    return nums.length > 0 ? nums : null;
  } catch {
    return null;
  }
}

function parseLetterStats(raw: string | undefined): Record<string, { totalMs: number; count: number }> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, { totalMs: number; count: number }> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v === 'object') {
        const rec = v as Record<string, unknown>;
        if (typeof rec['totalMs'] === 'number' && typeof rec['count'] === 'number' && rec['count'] > 0) {
          out[k] = { totalMs: rec['totalMs'], count: rec['count'] };
        }
      }
    }
    return out;
  } catch {
    return {};
  }
}

function parseEloHistory(raw: string | undefined): EloHistoryPoint[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is EloHistoryPoint =>
          Boolean(x) &&
          typeof x === 'object' &&
          typeof (x as EloHistoryPoint).dayKey === 'string' &&
          typeof (x as EloHistoryPoint).elo === 'number'
      )
      .slice(-14);
  } catch {
    return [];
  }
}

function parseModePbs(raw: string | undefined): Record<string, ModePbEntry> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, ModePbEntry> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v === 'object') {
        const rec = v as Partial<ModePbEntry>;
        if (typeof rec.timeMs === 'number' && rec.timeMs > 0 && typeof rec.label === 'string') {
          out[k] = {
            timeMs: rec.timeMs,
            label: rec.label,
            setAtDayKey: typeof rec.setAtDayKey === 'string' ? rec.setAtDayKey : '',
          };
        }
      }
    }
    return out;
  } catch {
    return {};
  }
}

function parseRecentMatches(raw: string | undefined): RecentMatchEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as RecentMatchEntry[]).slice(0, 10);
  } catch {
    return [];
  }
}

export async function syncUserGeoSortedSets(
  userId: string,
  rating: number,
  countryCode: string
): Promise<void> {
  const country = getCountryByCode(countryCode);
  await Promise.all([
    redis.zAdd(REDIS_KEYS.lbRating, { member: userId, score: rating }),
    redis.zAdd(REDIS_KEYS.rankWorld, { member: userId, score: rating }),
    redis.zAdd(REDIS_KEYS.rankCont(country.continentCode), { member: userId, score: rating }),
    redis.zAdd(REDIS_KEYS.rankCountry(country.code), { member: userId, score: rating }),
  ]);
}

export async function getProfile(
  userId: string,
  nowMs: number = Date.now()
): Promise<PlayerProfile | null> {
  const raw = await redis.hGetAll(REDIS_KEYS.profile(userId));
  if (!raw || Object.keys(raw).length === 0) {
    return null;
  }

  const sprintRaw = raw['sprintPbMs'];
  const sprintParsed = sprintRaw ? Number.parseInt(sprintRaw, 10) : Number.NaN;
  const rawCc = raw['countryCode'];
  const country = getCountryByCode(rawCc);
  const countryUpdatedAt = parseIntOrDefault(raw['countryUpdatedAt'], 0);

  let rating = parseIntOrDefault(raw['rating'], ELO_CONFIG.startingElo);
  const lastRankedAt = parseIntOrDefault(raw['lastRankedAt'], 0);
  const lastDecayAt = parseIntOrDefault(raw['lastDecayAt'], 0);

  if (rating > ELO_CONFIG.decayThresholdElo && lastRankedAt > 0) {
    const decayRes = computeInactivityDecay({
      rating,
      lastRankedAt,
      lastDecayAt,
      nowMs,
    });
    if (decayRes.appliedDecay > 0) {
      rating = decayRes.decayedRating;
      await redis.hSet(REDIS_KEYS.profile(userId), {
        rating: String(rating),
        lastDecayAt: String(decayRes.nextLastDecayAt),
      });
      await syncUserGeoSortedSets(userId, rating, country.code);
    }
  }

  const rawUsername = raw['username'] ?? 'Player';
  const effectiveChallengeMakerCount = await getEffectiveChallengeMakerCount(
    rawUsername,
    parseIntOrDefault(raw['challengeMakerCount'], 0)
  );

  const todayKey = getUtcDayKey(nowMs);
  const yesterdayKey = getYesterdayDayKey(todayKey);
  const lastStreakDay = raw['lastStreakDay'] ? raw['lastStreakDay'] : null;
  const activeDailyStreak =
    lastStreakDay === todayKey || lastStreakDay === yesterdayKey
      ? parseIntOrDefault(raw['streak'], 0)
      : 0;
  const lastTwistStreakDay = raw['lastTwistStreakDay'] ? raw['lastTwistStreakDay'] : null;
  const activeTwistStreak =
    lastTwistStreakDay === todayKey || lastTwistStreakDay === yesterdayKey
      ? parseIntOrDefault(raw['twistStreak'], 0)
      : 0;
  const lastTrollStreakDay = raw['lastTrollStreakDay'] ? raw['lastTrollStreakDay'] : null;
  const activeTrollStreak =
    lastTrollStreakDay === todayKey || lastTrollStreakDay === yesterdayKey
      ? parseIntOrDefault(raw['trollStreak'], 0)
      : 0;

  let bossBadges: string[] = [];
  if (raw['bossBadges']) {
    try {
      const parsed: unknown = JSON.parse(raw['bossBadges']);
      if (Array.isArray(parsed)) {
        bossBadges = parsed.filter((b): b is string => typeof b === 'string');
      }
    } catch {
      bossBadges = [];
    }
  }

  return {
    userId,
    username: rawUsername,
    snoovatarUrl: raw['snoovatarUrl'] ? raw['snoovatarUrl'] : null,
    countryCode: country.code,
    countryUpdatedAt,
    countryChosen: countryUpdatedAt > 0,
    rating,
    rankedWins: parseIntOrDefault(raw['rankedWins'], 0),
    rankedLosses: parseIntOrDefault(raw['rankedLosses'], 0),
    rankedWinStreak: parseIntOrDefault(raw['rankedWinStreak'], 0),
    bestWinStreak: parseIntOrDefault(
      raw['bestWinStreak'],
      parseIntOrDefault(raw['rankedWinStreak'], 0)
    ),
    eloDeltaToday:
      raw['eloDeltaDayKey'] === todayKey
        ? parseIntOrDefault(raw['eloDeltaToday'], 0)
        : 0,
    eloDeltaDayKey: raw['eloDeltaDayKey'] ? raw['eloDeltaDayKey'] : undefined,
    eloHistory: parseEloHistory(raw['eloHistory']),
    modePbs: parseModePbs(raw['modePbs']),
    recentMatches: parseRecentMatches(raw['recentMatches']),
    lastRankedAt,
    sprintPbMs: Number.isFinite(sprintParsed) && sprintParsed > 0 ? sprintParsed : null,
    pbOffsetsMs: parsePbOffsets(raw['pbOffsetsMs']),
    recentTimes: parseRecentTimes(raw['recentTimes']),
    streak: activeDailyStreak,
    bestStreak: parseIntOrDefault(raw['bestStreak'], 0),
    lastStreakDay,
    cupWins: parseIntOrDefault(raw['cupWins'], 0),
    cupPodiums: parseIntOrDefault(raw['cupPodiums'], 0),
    challengeMakerCount: effectiveChallengeMakerCount,
    twistStreak: activeTwistStreak,
    bestTwistStreak: parseIntOrDefault(raw['bestTwistStreak'], 0),
    lastTwistStreakDay,
    trollStreak: activeTrollStreak,
    bestTrollStreak: parseIntOrDefault(raw['bestTrollStreak'], 0),
    lastTrollStreakDay,
    gremlinsSlain: parseIntOrDefault(raw['gremlinsSlain'], 0),
    gremlinBadgeUnlocked: raw['gremlinBadgeUnlocked'] === '1',
    bossesBeaten: parseIntOrDefault(raw['bossesBeaten'], 0),
    bossBadges,
    showRankFlair: raw['showRankFlair'] !== '0',
    challengeLeadAlerts: raw['challengeLeadAlerts'] !== '0',
    ...(isValidMusicTrackId(raw['musicTrackId']) ? { musicTrackId: raw['musicTrackId'] } : {}),
    ...(raw['musicVolume'] !== undefined && Number.isFinite(Number(raw['musicVolume']))
      ? { musicVolume: Math.max(0, Math.min(1, Number(raw['musicVolume']))) }
      : {}),
    ...(raw['musicEnabled'] === '0' || raw['musicEnabled'] === '1'
      ? { musicEnabled: raw['musicEnabled'] === '1' }
      : {}),
    ...(raw['battleMusicInMatches'] === '0' || raw['battleMusicInMatches'] === '1'
      ? { battleMusicInMatches: raw['battleMusicInMatches'] === '1' }
      : {}),
    cupChampUntil: parseIntOrDefault(raw['cupChampUntil'], 0),
    letterStats: parseLetterStats(raw['letterStats']),
    createdAt: parseIntOrDefault(raw['createdAt'], Date.now()),
  };
}

export async function getOrCreateProfile(params: {
  userId: string;
  username: string;
  snoovatarUrl: string | null;
  refreshSnoovatarCache?: boolean | undefined;
}): Promise<PlayerProfile> {
  const existing = await getProfile(params.userId);
  const nowMs = Date.now();

  if (!existing) {
    const defaultCountry = getCountryByCode('US');
    const profile: PlayerProfile = {
      userId: params.userId,
      username: params.username,
      snoovatarUrl: params.snoovatarUrl,
      countryCode: defaultCountry.code,
      countryUpdatedAt: 0,
      countryChosen: false,
      rating: ELO_CONFIG.startingElo,
      rankedWins: 0,
      rankedLosses: 0,
      rankedWinStreak: 0,
      lastRankedAt: 0,
      sprintPbMs: null,
      pbOffsetsMs: null,
      recentTimes: [],
      streak: 0,
      bestStreak: 0,
      lastStreakDay: null,
      cupWins: 0,
      challengeMakerCount: 0,
      twistStreak: 0,
      bestTwistStreak: 0,
      lastTwistStreakDay: null,
      trollStreak: 0,
      bestTrollStreak: 0,
      lastTrollStreakDay: null,
      gremlinsSlain: 0,
      gremlinBadgeUnlocked: false,
      bossesBeaten: 0,
      bossBadges: [],
      showRankFlair: true,
      challengeLeadAlerts: true,
      cupChampUntil: 0,
      letterStats: {},
      createdAt: nowMs,
    };

    await redis.hSet(REDIS_KEYS.profile(params.userId), {
      username: profile.username,
      snoovatarUrl: profile.snoovatarUrl ?? '',
      snoovatarFetchedAt: String(nowMs),
      countryCode: profile.countryCode,
      countryUpdatedAt: '0',
      rating: String(profile.rating),
      rankedWins: '0',
      rankedLosses: '0',
      rankedWinStreak: '0',
      lastRankedAt: '0',
      lastDecayAt: '0',
      sprintPbMs: '',
      pbOffsetsMs: '[]',
      recentTimes: '[]',
      streak: '0',
      bestStreak: '0',
      lastStreakDay: '',
      cupWins: '0',
      challengeMakerCount: '0',
      twistStreak: '0',
      bestTwistStreak: '0',
      lastTwistStreakDay: '',
      trollStreak: '0',
      bestTrollStreak: '0',
      lastTrollStreakDay: '',
      gremlinsSlain: '0',
      gremlinBadgeUnlocked: '0',
      bossesBeaten: '0',
      bossBadges: '[]',
      showRankFlair: '1',
      challengeLeadAlerts: '1',
      cupChampUntil: '0',
      letterStats: '{}',
      createdAt: String(nowMs),
    });

    await syncUserGeoSortedSets(params.userId, profile.rating, profile.countryCode);
    return profile;
  }

  const updates: Record<string, string> = {};
  if (existing.username !== params.username) {
    updates['username'] = params.username;
    existing.username = params.username;
  }
  if (params.refreshSnoovatarCache) {
    updates['snoovatarUrl'] = params.snoovatarUrl ?? '';
    updates['snoovatarFetchedAt'] = String(nowMs);
    existing.snoovatarUrl = params.snoovatarUrl;
  }

  if (Object.keys(updates).length > 0) {
    await redis.hSet(REDIS_KEYS.profile(params.userId), updates);
  }

  // Ensure existing players from older versions are indexed in regional sorted sets
  const hasRankWorld = await redis.zScore(REDIS_KEYS.rankWorld, params.userId);
  if (hasRankWorld === undefined) {
    await syncUserGeoSortedSets(params.userId, existing.rating, existing.countryCode);
  }

  return existing;
}

export async function updatePlayerCountry(params: {
  userId: string;
  countryCode: string;
  nowMs?: number | undefined;
}): Promise<{ ok: true; profile: PlayerProfile } | { ok: false; error: string }> {
  if (!isValidCountryCode(params.countryCode)) {
    return { ok: false, error: 'Unsupported country code.' };
  }
  const existing = await getProfile(params.userId);
  if (!existing) {
    return { ok: false, error: 'Profile not found.' };
  }

  const nowMs = params.nowMs ?? Date.now();
  const nextCountry = getCountryByCode(params.countryCode);

  if (
    existing.countryChosen &&
    existing.countryCode !== nextCountry.code &&
    nowMs - existing.countryUpdatedAt < COUNTRY_CONFIG.changeCooldownMs
  ) {
    const daysLeft = Math.ceil(
      (COUNTRY_CONFIG.changeCooldownMs - (nowMs - existing.countryUpdatedAt)) / 86_400_000
    );
    return {
      ok: false,
      error: `You can change your country again in ${daysLeft} day${daysLeft === 1 ? '' : 's'}.`,
    };
  }

  const prevCountry = getCountryByCode(existing.countryCode);
  if (prevCountry.code !== nextCountry.code) {
    await Promise.all([
      prevCountry.continentCode !== nextCountry.continentCode
        ? redis.zRem(REDIS_KEYS.rankCont(prevCountry.continentCode), [params.userId])
        : Promise.resolve(0),
      redis.zRem(REDIS_KEYS.rankCountry(prevCountry.code), [params.userId]),
    ]);
  }

  await redis.hSet(REDIS_KEYS.profile(params.userId), {
    countryCode: nextCountry.code,
    countryUpdatedAt: String(nowMs),
  });
  // Re-read current rating so a concurrent ranked finish isn't clobbered with stale Elo
  const freshRatingRaw = await redis.hGet(REDIS_KEYS.profile(params.userId), 'rating');
  const freshRating = parseIntOrDefault(freshRatingRaw, existing.rating);
  await syncUserGeoSortedSets(params.userId, freshRating, nextCountry.code);

  const updated: PlayerProfile = {
    ...existing,
    rating: freshRating,
    countryCode: nextCountry.code,
    countryUpdatedAt: nowMs,
    countryChosen: true,
  };
  return { ok: true, profile: updated };
}

export async function appendNormalizedRecentTime(
  userId: string,
  timeMs: number,
  letterCount: number
): Promise<number[]> {
  const profile = await getProfile(userId);
  const current = profile?.recentTimes ?? [];
  const msPerLetter = Math.round((timeMs / Math.max(1, letterCount)) * 100) / 100;
  const updated = [...current, msPerLetter].slice(-5);
  await redis.hSet(REDIS_KEYS.profile(userId), {
    recentTimes: JSON.stringify(updated),
  });
  return updated;
}

export async function applyDailyCompletionStreak(
  userId: string,
  todayKey: string,
  yesterdayKey: string
): Promise<{ streak: number; bestStreak: number; changed: boolean }> {
  const profile = await getProfile(userId);
  if (!profile) {
    return { streak: 1, bestStreak: 1, changed: true };
  }

  const next = advanceDailyStreak(
    {
      streak: profile.streak,
      bestStreak: profile.bestStreak,
      lastStreakDay: profile.lastStreakDay,
    },
    todayKey,
    yesterdayKey
  );

  const changed =
    next.streak !== profile.streak ||
    next.bestStreak !== profile.bestStreak ||
    next.lastStreakDay !== profile.lastStreakDay;

  if (changed) {
    await redis.hSet(REDIS_KEYS.profile(userId), {
      streak: String(next.streak),
      bestStreak: String(next.bestStreak),
      lastStreakDay: next.lastStreakDay ?? '',
    });
  }

  return { streak: next.streak, bestStreak: next.bestStreak, changed };
}

export async function updateRankedRatingAndRecord(
  userId: string,
  newRating: number,
  won: boolean,
  newWinStreak: number = 0,
  nowMs: number = Date.now()
): Promise<PlayerProfile | null> {
  if (!Number.isFinite(newRating)) return null;
  const profile = await getProfile(userId, nowMs);
  if (!profile) return null;
  const clamped = Math.max(0, Math.round(newRating));
  const rankedWins = profile.rankedWins + (won ? 1 : 0);
  const rankedLosses = profile.rankedLosses + (won ? 0 : 1);
  const bestWinStreak = Math.max(profile.bestWinStreak ?? 0, newWinStreak);
  const todayKey = getUtcDayKey(nowMs);
  const delta = clamped - profile.rating;
  const eloDeltaToday =
    profile.eloDeltaDayKey === todayKey ? (profile.eloDeltaToday ?? 0) + delta : delta;
  const prevHistory = profile.eloHistory ?? [];
  const nextHistory: EloHistoryPoint[] = [
    ...prevHistory.filter((pt) => pt.dayKey !== todayKey),
    { dayKey: todayKey, elo: clamped },
  ].slice(-14);

  await redis.hSet(REDIS_KEYS.profile(userId), {
    rating: String(clamped),
    rankedWins: String(rankedWins),
    rankedLosses: String(rankedLosses),
    rankedWinStreak: String(newWinStreak),
    bestWinStreak: String(bestWinStreak),
    eloDeltaToday: String(eloDeltaToday),
    eloDeltaDayKey: todayKey,
    eloHistory: JSON.stringify(nextHistory),
    lastRankedAt: String(nowMs),
    lastDecayAt: String(nowMs),
  });
  await syncUserGeoSortedSets(userId, clamped, profile.countryCode);

  return {
    ...profile,
    rating: clamped,
    rankedWins,
    rankedLosses,
    rankedWinStreak: newWinStreak,
    bestWinStreak,
    eloDeltaToday,
    eloDeltaDayKey: todayKey,
    eloHistory: nextHistory,
    lastRankedAt: nowMs,
  };
}

export async function recordProfileModePb(params: {
  userId: string;
  key: string;
  label: string;
  timeMs: number;
  dayKey: string;
}): Promise<void> {
  if (!Number.isFinite(params.timeMs) || params.timeMs <= 0) return;
  const profile = await getProfile(params.userId);
  if (!profile) return;
  const map = { ...(profile.modePbs ?? {}) };
  const existing = map[params.key];
  if (!existing || params.timeMs < existing.timeMs) {
    map[params.key] = {
      timeMs: Math.round(params.timeMs),
      label: params.label,
      setAtDayKey: params.dayKey,
    };
    await redis.hSet(REDIS_KEYS.profile(params.userId), {
      modePbs: JSON.stringify(map),
    });
  }
}

export async function appendProfileRecentMatch(
  userId: string,
  entry: RecentMatchEntry
): Promise<void> {
  const profile = await getProfile(userId);
  if (!profile) return;
  const next = [entry, ...(profile.recentMatches ?? [])].slice(0, 10);
  await redis.hSet(REDIS_KEYS.profile(userId), {
    recentMatches: JSON.stringify(next),
  });
}

export async function incrementCupPodium(userId: string): Promise<void> {
  if (!userId || userId.startsWith('bot-')) return;
  const exists = await redis.hGet(REDIS_KEYS.profile(userId), 'username');
  if (!exists) return;
  await redis.hIncrBy(REDIS_KEYS.profile(userId), 'cupPodiums', 1);
}

export async function applyRankedDecaySweep(nowMs: number = Date.now()): Promise<number> {
  const entries = await redis.zRange(REDIS_KEYS.rankWorld, 0, 199, {
    by: 'rank',
    reverse: true,
  });
  let decayedCount = 0;
  for (const e of entries) {
    if (e.score <= ELO_CONFIG.decayThresholdElo) break;
    const before = await redis.hGetAll(REDIS_KEYS.profile(e.member));
    const ratingBefore = parseIntOrDefault(before['rating'], 0);
    // getProfile automatically evaluates and persists inactivity decay
    const updated = await getProfile(e.member, nowMs);
    if (updated && updated.rating < ratingBefore) {
      decayedCount++;
    }
  }
  return decayedCount;
}

export async function mergePlayerLetterStats(
  userId: string,
  deltaStats: Readonly<Record<string, { totalMs: number; count: number }>>
): Promise<Record<string, { totalMs: number; count: number }>> {
  const profile = await getProfile(userId);
  const base = profile ? { ...profile.letterStats } : {};
  for (const [letter, stat] of Object.entries(deltaStats)) {
    if (!stat || stat.count <= 0) continue;
    const prev = base[letter];
    if (prev) {
      base[letter] = {
        totalMs: prev.totalMs + Math.round(stat.totalMs),
        count: prev.count + stat.count,
      };
    } else {
      base[letter] = {
        totalMs: Math.round(stat.totalMs),
        count: stat.count,
      };
    }
  }
  await redis.hSet(REDIS_KEYS.profile(userId), {
    letterStats: JSON.stringify(base),
  });
  return base;
}

export async function markPlayerRacedToday(dayKey: string, userId: string): Promise<void> {
  const key = REDIS_KEYS.racedToday(dayKey);
  await Promise.all([
    redis.zAdd(key, { member: userId, score: Date.now() }),
    redis.expire(key, BOARD_CONFIG.dailyKeyTtlSec),
  ]);
}

export async function getFeedActivityStats(dayKey: string): Promise<{
  racedTodayCount: number;
  liveDuelsCount: number;
}> {
  const nowMs = Date.now();
  // Prune abandoned live matches older than 20 minutes
  await redis.zRemRangeByScore(REDIS_KEYS.activeMatches, 0, nowMs - 20 * 60_000);
  const [racedCard, soloCard, activeCard] = await Promise.all([
    redis.zCard(REDIS_KEYS.racedToday(dayKey)),
    redis.zCard(REDIS_KEYS.lbSolo(dayKey)),
    redis.zCard(REDIS_KEYS.activeMatches),
  ]);
  return {
    racedTodayCount: Math.max(racedCard, soloCard),
    liveDuelsCount: activeCard,
  };
}

export async function recordGhostRun(params: {
  mode: 'solo-daily' | 'sprint';
  dayKey: string;
  userId: string;
  username: string;
  snoovatarUrl: string | null;
  totalMs: number;
  offsetsMs: number[];
}): Promise<void> {
  if (params.offsetsMs.length === 0) return;
  const key =
    params.mode === 'solo-daily' ? REDIS_KEYS.ghostsSolo(params.dayKey) : REDIS_KEYS.ghostsSprint;
  const raw = await redis.get(key);
  let list: Array<GhostRun & { recordedAt?: number }> = [];
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        list = parsed as Array<GhostRun & { recordedAt?: number }>;
      }
    } catch {
      list = [];
    }
  }

  const entry: GhostRun & { recordedAt: number } = {
    userId: params.userId,
    username: params.username,
    snoovatarUrl: params.snoovatarUrl,
    totalMs: Math.round(params.totalMs),
    offsetsMs: params.offsetsMs,
    recordedAt: Date.now(),
  };

  // Replace existing entry for this user only if faster (so top 3 keeps PBs), or update latest timestamp
  const existing = list.find((g) => g.userId === params.userId);
  const bestForUser =
    existing && existing.totalMs <= entry.totalMs
      ? { ...existing, recordedAt: entry.recordedAt, snoovatarUrl: params.snoovatarUrl }
      : entry;

  const others = list.filter((g) => g.userId !== params.userId);
  const combined = [bestForUser, ...others];

  // Keep fastest 15 + most recent 25 unique entries capped at 40
  const bySpeed = [...combined].sort((a, b) => a.totalMs - b.totalMs).slice(0, 15);
  const speedIds = new Set(bySpeed.map((g) => g.userId));
  const byRecent = combined
    .filter((g) => !speedIds.has(g.userId))
    .sort((a, b) => (b.recordedAt ?? 0) - (a.recordedAt ?? 0))
    .slice(0, 25);

  const trimmed = [...bySpeed, ...byRecent];
  if (params.mode === 'solo-daily') {
    await redis.set(key, JSON.stringify(trimmed), {
      expiration: new Date(Date.now() + BOARD_CONFIG.dailyKeyTtlSec * 1000),
    });
  } else {
    await redis.set(key, JSON.stringify(trimmed));
  }
}

export async function getSoloGhostPack(params: {
  mode: 'solo-daily' | 'sprint';
  dayKey: string;
  viewer: PlayerProfile;
  letterCount: number;
}): Promise<GhostRun[]> {
  const key =
    params.mode === 'solo-daily' ? REDIS_KEYS.ghostsSolo(params.dayKey) : REDIS_KEYS.ghostsSprint;
  const raw = await redis.get(key);
  let stored: Array<GhostRun & { recordedAt?: number }> = [];
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        stored = parsed as Array<GhostRun & { recordedAt?: number }>;
      }
    } catch {
      stored = [];
    }
  }

  const compatible = stored.filter(
    (g) => Array.isArray(g.offsetsMs) && g.offsetsMs.length === params.letterCount
  );

  const out: GhostRun[] = [];
  const seen = new Set<string>();

  // 1. Player's own PB ghost if available with matching letter count
  if (
    params.viewer.pbOffsetsMs &&
    params.viewer.pbOffsetsMs.length === params.letterCount
  ) {
    const pbTotal = params.viewer.pbOffsetsMs[params.viewer.pbOffsetsMs.length - 1] ?? 0;
    if (pbTotal > 0) {
      out.push({
        userId: `${params.viewer.userId}:pb`,
        username: `${params.viewer.username} (PB)`,
        snoovatarUrl: params.viewer.snoovatarUrl,
        totalMs: pbTotal,
        offsetsMs: params.viewer.pbOffsetsMs,
        isOwnPb: true,
      });
      seen.add(params.viewer.userId);
    }
  }

  // 2. Today's top 3 (sorted by fastest time)
  const sortedFastest = [...compatible].sort((a, b) => a.totalMs - b.totalMs);
  for (const g of sortedFastest) {
    if (seen.has(g.userId)) continue;
    out.push({
      userId: g.userId,
      username: g.username,
      snoovatarUrl: g.snoovatarUrl,
      totalMs: g.totalMs,
      offsetsMs: g.offsetsMs,
    });
    seen.add(g.userId);
    if (out.filter((x) => !x.isOwnPb).length >= 3) break;
  }

  // 3. Up to 5 recent players on this post
  const sortedRecent = [...compatible].sort((a, b) => (b.recordedAt ?? 0) - (a.recordedAt ?? 0));
  let recentAdded = 0;
  for (const g of sortedRecent) {
    if (seen.has(g.userId)) continue;
    out.push({
      userId: g.userId,
      username: g.username,
      snoovatarUrl: g.snoovatarUrl,
      totalMs: g.totalMs,
      offsetsMs: g.offsetsMs,
    });
    seen.add(g.userId);
    recentAdded++;
    if (recentAdded >= 5) break;
  }

  return out;
}

export async function getFeedTopGhosts(
  dayKey: string,
  letterCount: number,
  soloBoardRows?: readonly LeaderboardRow[] | undefined
): Promise<GhostRun[]> {
  const lbKey = REDIS_KEYS.lbSolo(dayKey);
  const ghostsKey = REDIS_KEYS.ghostsSolo(dayKey);

  let storedRealRuns: GhostRun[] = [];
  const raw = await redis.get(ghostsKey);
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        storedRealRuns = (parsed as GhostRun[]).filter(
          (g) => !g.isBot && Array.isArray(g.offsetsMs) && g.offsetsMs.length > 0 && g.totalMs > 0
        );
      }
    } catch {
      storedRealRuns = [];
    }
  }

  let boardRows: LeaderboardRow[] = soloBoardRows ? [...soloBoardRows] : [];
  if (!soloBoardRows) {
    const entries = await redis.zRange(lbKey, 0, 2, { by: 'rank', reverse: false });
    const profiles = await Promise.all(entries.map((e) => getProfile(e.member)));
    boardRows = entries.map((entry, idx) => {
      const p = profiles[idx];
      return {
        rank: idx + 1,
        userId: entry.member,
        username: p?.username ?? entry.member,
        snoovatarUrl: p?.snoovatarUrl ?? null,
        countryCode: p?.countryCode ?? 'US',
        score: Math.floor(entry.score),
        displayValue: formatMs(Math.floor(entry.score)),
        rating: p?.rating ?? GAME_CONFIG.defaultElo,
        rankedWins: p?.rankedWins ?? 0,
        rankedLosses: p?.rankedLosses ?? 0,
        isCurrentUser: false,
      };
    });
  }

  // Fallback offsets in case an early board score was recorded before key logs shipped
  const mergedRealRuns = mergeLeaderboardWithStoredGhosts(storedRealRuns, boardRows, letterCount).map(
    (g) => ({
      ...g,
      offsetsMs:
        g.offsetsMs.length > 0 ? g.offsetsMs : buildBotGhostOffsets(g.totalMs, letterCount),
    })
  );

  const preview = buildFeedPreviewGhosts(mergedRealRuns, letterCount, 3);
  console.info(
    `[feed-preview] dayKey=${dayKey} lbKey=${lbKey} ghostsKey=${ghostsKey} lbRows=${boardRows.length} storedGhosts=${storedRealRuns.length} realMerged=${mergedRealRuns.length} preview=${preview.map((g) => `${g.username}:${g.totalMs}ms:bot=${Boolean(g.isBot)}`).join('|')}`
  );
  return preview;
}

export async function incrementHumanWinsBoards(
  userId: string,
  dayKey: string,
  monthKey: string
): Promise<void> {
  const dayBoard = REDIS_KEYS.winsDay(dayKey);
  const monthBoard = REDIS_KEYS.winsMonth(monthKey);
  await Promise.all([
    redis.zIncrBy(dayBoard, userId, 1),
    redis.expire(dayBoard, BOARD_CONFIG.dailyKeyTtlSec),
    redis.zIncrBy(monthBoard, userId, 1),
    redis.expire(monthBoard, BOARD_CONFIG.monthlyKeyTtlSec),
  ]);
}

export async function recordSoloDailyBoardEntry(params: {
  userId: string;
  dayKey: string;
  timeMs: number;
  unverified: boolean;
  nowMs?: number | undefined;
}): Promise<{
  rank: number | null;
  totalPlayers: number;
  recorded: boolean;
  improved: boolean;
  isFirstFinish: boolean;
  bestTimeMs: number;
}> {
  const doneKey = REDIS_KEYS.soloDone(params.dayKey, params.userId);
  const boardKey = REDIS_KEYS.lbSolo(params.dayKey);
  const nowMs = params.nowMs ?? Date.now();
  const roundedTimeMs = Math.max(1, Math.round(params.timeMs));

  const [existingScore, existingDoneRaw] = await Promise.all([
    redis.zScore(boardKey, params.userId),
    redis.get(doneKey),
  ]);

  let existingBestMs: number | null =
    typeof existingScore === 'number' && Number.isFinite(existingScore) && existingScore > 0
      ? Math.floor(existingScore)
      : null;

  if (existingBestMs === null && existingDoneRaw) {
    try {
      const parsed = JSON.parse(existingDoneRaw) as {
        officialTimeMs?: number;
        unverified?: boolean;
      };
      if (
        !parsed.unverified &&
        typeof parsed.officialTimeMs === 'number' &&
        Number.isFinite(parsed.officialTimeMs) &&
        parsed.officialTimeMs > 0
      ) {
        existingBestMs = Math.round(parsed.officialTimeMs);
      }
    } catch {
      // ignore malformed prior JSON
    }
  }

  // Atomic first-finish lock so daily streak / flair rewards trigger strictly once per day
  const wonFirstLock = await tryAcquireAtomicLock(
    `${doneKey}:lock`,
    BOARD_CONFIG.dailyKeyTtlSec
  );

  let recorded = false;
  let improved = false;
  let bestTimeMs = existingBestMs ?? roundedTimeMs;

  if (wonFirstLock) {
    recorded = true;
    improved = true;
    bestTimeMs = roundedTimeMs;
    await redis.set(
      doneKey,
      JSON.stringify({
        officialTimeMs: roundedTimeMs,
        passed: true,
        unverified: params.unverified,
        createdAt: nowMs,
      }),
      { expiration: new Date(nowMs + BOARD_CONFIG.dailyKeyTtlSec * 1000) }
    );

    if (!params.unverified) {
      const score = buildTieBreakScore(roundedTimeMs, nowMs);
      await redis.zAdd(boardKey, { member: params.userId, score });
      await redis.expire(boardKey, BOARD_CONFIG.dailyKeyTtlSec);
    }
  } else if (!params.unverified && (existingBestMs === null || roundedTimeMs < existingBestMs)) {
    // v0.0.32: Strictly faster verified retries replace the player's official daily time & rank;
    // slower or tied runs NEVER overwrite a better time!
    recorded = true;
    improved = true;
    bestTimeMs = roundedTimeMs;
    const score = buildTieBreakScore(roundedTimeMs, nowMs);
    await Promise.all([
      redis.zAdd(boardKey, { member: params.userId, score }),
      redis.expire(boardKey, BOARD_CONFIG.dailyKeyTtlSec),
      redis.set(
        doneKey,
        JSON.stringify({
          officialTimeMs: roundedTimeMs,
          passed: true,
          unverified: false,
          createdAt: nowMs,
        }),
        { expiration: new Date(nowMs + BOARD_CONFIG.dailyKeyTtlSec * 1000) }
      ),
    ]);
  }

  const [rankZero, total] = await Promise.all([
    redis.zRank(boardKey, params.userId),
    redis.zCard(boardKey),
  ]);

  return {
    rank: rankZero !== undefined ? rankZero + 1 : null,
    totalPlayers: total,
    recorded,
    improved,
    isFirstFinish: wonFirstLock,
    bestTimeMs,
  };
}

export async function recordDuelDailyBoardEntry(params: {
  userId: string;
  dayKey: string;
  boardScore: number;
  officialTimeMs: number;
  streakCount: number;
  streakGamesPlayed: number;
  streakTimesMs: number[];
  streakClean: boolean;
  unverified: boolean;
  nowMs?: number | undefined;
}): Promise<{
  rank: number | null;
  totalPlayers: number;
  percentileFaster: number | null;
  recorded: boolean;
}> {
  const doneKey = REDIS_KEYS.duelDone(params.dayKey, params.userId);
  const boardKey = REDIS_KEYS.lbDuel(params.dayKey);

  const wonFirstLock = await tryAcquireAtomicLock(
    `${doneKey}:lock`,
    BOARD_CONFIG.dailyKeyTtlSec
  );
  if (wonFirstLock) {
    await redis.set(
      doneKey,
      JSON.stringify({
        officialScore: params.boardScore,
        officialTimeMs: params.officialTimeMs,
        streakCount: params.streakCount,
        streakGamesPlayed: params.streakGamesPlayed,
        streakTimesMs: params.streakTimesMs,
        streakClean: params.streakClean,
        unverified: params.unverified,
        createdAt: params.nowMs ?? Date.now(),
      }),
      { expiration: new Date(Date.now() + BOARD_CONFIG.dailyKeyTtlSec * 1000) }
    );

    if (!params.unverified) {
      const score = buildTieBreakScore(params.boardScore, params.nowMs);
      await redis.zAdd(boardKey, { member: params.userId, score });
      await redis.expire(boardKey, BOARD_CONFIG.dailyKeyTtlSec);
    }
  }

  const [rankZero, total] = await Promise.all([
    redis.zRank(boardKey, params.userId),
    redis.zCard(boardKey),
  ]);

  const rank = rankZero !== undefined ? rankZero + 1 : null;
  const percentileFaster = rank !== null ? computePercentileFaster(rank, total) : null;
  return { rank, totalPlayers: total, percentileFaster, recorded: wonFirstLock };
}

export type StoredStreakProgress = {
  streakCount: number;
  gamesPlayed: number;
  streakTimesMs: number[];
  clean: boolean;
};

export async function getWinStreakProgress(
  dayKey: string,
  userId: string
): Promise<StoredStreakProgress> {
  const raw = await redis.get(REDIS_KEYS.duelStreak(dayKey, userId));
  if (!raw) {
    return { streakCount: 0, gamesPlayed: 0, streakTimesMs: [], clean: true };
  }
  try {
    const parsed = JSON.parse(raw) as StoredStreakProgress;
    return {
      streakCount: parsed.streakCount ?? 0,
      gamesPlayed: parsed.gamesPlayed ?? 0,
      streakTimesMs: Array.isArray(parsed.streakTimesMs) ? parsed.streakTimesMs : [],
      clean: parsed.clean ?? true,
    };
  } catch {
    return { streakCount: 0, gamesPlayed: 0, streakTimesMs: [], clean: true };
  }
}

export async function saveWinStreakProgress(
  dayKey: string,
  userId: string,
  progress: StoredStreakProgress
): Promise<void> {
  await redis.set(REDIS_KEYS.duelStreak(dayKey, userId), JSON.stringify(progress), {
    expiration: new Date(Date.now() + BOARD_CONFIG.dailyKeyTtlSec * 1000),
  });
}

export async function updateSprintPbIfFaster(
  userId: string,
  timeMs: number,
  unverified: boolean,
  nowMs: number = Date.now(),
  offsetsMs?: number[] | undefined
): Promise<{ isNewPb: boolean; pbMs: number | null }> {
  const profile = await getProfile(userId);
  if (unverified) {
    return { isNewPb: false, pbMs: profile?.sprintPbMs ?? null };
  }

  const currentPb = profile?.sprintPbMs ?? null;
  if (currentPb !== null && timeMs >= currentPb) {
    // Ensure lb:sprint still has the user's existing PB even if previously missing
    if (typeof redis.zScore === 'function') {
      const existingBoardScore = await redis.zScore(REDIS_KEYS.lbSprint, userId).catch(() => undefined);
      if (existingBoardScore === undefined) {
        await redis.zAdd(REDIS_KEYS.lbSprint, {
          member: userId,
          score: buildTieBreakScore(currentPb, nowMs),
        });
      }
    }
    return { isNewPb: false, pbMs: currentPb };
  }

  const updates: Record<string, string> = {
    sprintPbMs: String(timeMs),
  };
  if (offsetsMs && offsetsMs.length > 0) {
    updates['pbOffsetsMs'] = JSON.stringify(offsetsMs);
  }
  await redis.hSet(REDIS_KEYS.profile(userId), updates);
  await redis.zAdd(REDIS_KEYS.lbSprint, {
    member: userId,
    score: buildTieBreakScore(timeMs, nowMs),
  });

  return { isNewPb: true, pbMs: timeMs };
}

/**
 * Idempotently backfills Rankings > Records boards (Sprint PBs, Most Wins, Cup Wins)
 * from already-persisted Redis profile history (`sprintPbMs`, `modePbs`, `recentMatches`,
 * `recentTimes`, `rankedWins`, `cupWins`, and today's Solo board).
 * Monotonic only: never inflates or downgrades existing board scores.
 */
export async function backfillUserRecordsBoards(
  userId: string,
  dayKey: string,
  monthKey: string,
  nowMs: number = Date.now()
): Promise<{
  sprintBackfilled: boolean;
  winsTodayBackfilled: boolean;
  winsMonthBackfilled: boolean;
  cupWinsBackfilled: boolean;
}> {
  const empty = {
    sprintBackfilled: false,
    winsTodayBackfilled: false,
    winsMonthBackfilled: false,
    cupWinsBackfilled: false,
  };
  if (
    !userId ||
    userId.startsWith('bot:') ||
    userId.startsWith('bot-') ||
    userId.startsWith('cupbot-') ||
    typeof redis.zScore !== 'function' ||
    typeof redis.zAdd !== 'function'
  ) {
    return empty;
  }

  const profile = await getProfile(userId, nowMs);
  if (!profile) return empty;

  let sprintBackfilled = false;
  let winsTodayBackfilled = false;
  let winsMonthBackfilled = false;
  let cupWinsBackfilled = false;

  // 1. Sprint PB backfill from profile + modePbs + recentMatches + recentTimes + today's solo board
  const sprintCandidates: number[] = [];
  if (profile.sprintPbMs !== null && profile.sprintPbMs > 0) {
    sprintCandidates.push(profile.sprintPbMs);
  }
  for (const [pbKey, pb] of Object.entries(profile.modePbs ?? {})) {
    if (
      (pbKey.startsWith('sprint:') || pbKey.startsWith('solo:')) &&
      Number.isFinite(pb.timeMs) &&
      pb.timeMs > 0
    ) {
      sprintCandidates.push(Math.round(pb.timeMs));
    }
  }
  for (const rm of profile.recentMatches ?? []) {
    if (
      (rm.mode === 'sprint' || rm.mode === 'solo') &&
      typeof rm.timeMs === 'number' &&
      Number.isFinite(rm.timeMs) &&
      rm.timeMs > 0
    ) {
      sprintCandidates.push(Math.round(rm.timeMs));
    }
  }
  for (const rt of profile.recentTimes ?? []) {
    if (Number.isFinite(rt) && rt > 0) {
      sprintCandidates.push(Math.round(rt));
    }
  }
  const todaySoloRaw = await redis.zScore(REDIS_KEYS.lbSolo(dayKey), userId).catch(() => undefined);
  if (typeof todaySoloRaw === 'number' && Number.isFinite(todaySoloRaw) && todaySoloRaw > 0) {
    sprintCandidates.push(Math.floor(todaySoloRaw));
  }

  if (sprintCandidates.length > 0) {
    const bestSprintMs = Math.min(...sprintCandidates);
    const existingSprintScore = await redis.zScore(REDIS_KEYS.lbSprint, userId).catch(() => undefined);
    const existingSprintMs =
      typeof existingSprintScore === 'number' && Number.isFinite(existingSprintScore) && existingSprintScore > 0
        ? Math.floor(existingSprintScore)
        : null;
    if (profile.sprintPbMs === null || bestSprintMs < profile.sprintPbMs) {
      if (typeof redis.hSet === 'function') {
        await redis.hSet(REDIS_KEYS.profile(userId), { sprintPbMs: String(bestSprintMs) }).catch(() => undefined);
      }
    }
    if (existingSprintMs === null || bestSprintMs < existingSprintMs) {
      await redis.zAdd(REDIS_KEYS.lbSprint, {
        member: userId,
        score: buildTieBreakScore(bestSprintMs, nowMs),
      });
      sprintBackfilled = true;
    }
  }

  // 2. Most Wins (Today & This Month) backfill from recentMatches + profile.rankedWins
  let todayFromRecent = 0;
  let monthFromRecent = 0;
  for (const rm of profile.recentMatches ?? []) {
    if (rm.result !== 'win' || rm.mode === 'friend') continue;
    if (rm.dayKey === dayKey) todayFromRecent += 1;
    if (typeof rm.dayKey === 'string' && rm.dayKey.startsWith(monthKey)) {
      monthFromRecent += 1;
    }
  }
  const lastRankedDay = profile.lastRankedAt > 0 ? getUtcDayKey(profile.lastRankedAt) : null;
  const lastRankedInMonth = Boolean(lastRankedDay && lastRankedDay.startsWith(monthKey));
  const monthCandidate = Math.max(
    monthFromRecent,
    profile.rankedWins > 0 && (lastRankedInMonth || monthFromRecent === 0) ? profile.rankedWins : 0
  );
  const todayCandidate = Math.max(
    todayFromRecent,
    lastRankedDay === dayKey && profile.rankedWins > 0 && todayFromRecent === 0 ? 1 : 0
  );

  const dayBoard = REDIS_KEYS.winsDay(dayKey);
  const monthBoard = REDIS_KEYS.winsMonth(monthKey);
  const [existingDayRaw, existingMonthRaw] = await Promise.all([
    redis.zScore(dayBoard, userId).catch(() => undefined),
    redis.zScore(monthBoard, userId).catch(() => undefined),
  ]);
  const existingDayWins =
    typeof existingDayRaw === 'number' && Number.isFinite(existingDayRaw) ? Math.floor(existingDayRaw) : 0;
  const existingMonthWins =
    typeof existingMonthRaw === 'number' && Number.isFinite(existingMonthRaw) ? Math.floor(existingMonthRaw) : 0;

  if (todayCandidate > existingDayWins) {
    await Promise.all([
      redis.zAdd(dayBoard, { member: userId, score: todayCandidate }),
      redis.expire(dayBoard, BOARD_CONFIG.dailyKeyTtlSec),
    ]);
    winsTodayBackfilled = true;
  }
  if (monthCandidate > existingMonthWins) {
    await Promise.all([
      redis.zAdd(monthBoard, { member: userId, score: monthCandidate }),
      redis.expire(monthBoard, BOARD_CONFIG.monthlyKeyTtlSec),
    ]);
    winsMonthBackfilled = true;
  }

  // 3. Cup Wins backfill from profile.cupWins
  const profileCupWins = profile.cupWins ?? 0;
  if (profileCupWins > 0) {
    const existingCupRaw = await redis.zScore(REDIS_KEYS.lbCupWins, userId).catch(() => undefined);
    const existingCupWins =
      typeof existingCupRaw === 'number' && Number.isFinite(existingCupRaw) ? Math.floor(existingCupRaw) : 0;
    if (profileCupWins > existingCupWins) {
      await redis.zAdd(REDIS_KEYS.lbCupWins, { member: userId, score: profileCupWins });
      cupWinsBackfilled = true;
    }
  }

  return {
    sprintBackfilled,
    winsTodayBackfilled,
    winsMonthBackfilled,
    cupWinsBackfilled,
  };
}

export async function getSoloStatus(
  userId: string | null,
  dayKey: string
): Promise<SoloStatus> {
  const boardKey = REDIS_KEYS.lbSolo(dayKey);
  const totalPlayers = await redis.zCard(boardKey);

  if (!userId) {
    return {
      completed: false,
      officialTimeMs: null,
      passed: null,
      unverified: false,
      rank: null,
      totalPlayers,
      percentileFaster: null,
      sharedToday: false,
    };
  }

  const [doneRaw, shareRaw, rankZero] = await Promise.all([
    redis.get(REDIS_KEYS.soloDone(dayKey, userId)),
    redis.get(REDIS_KEYS.shareLock(dayKey, 'solo-daily', userId)),
    redis.zRank(boardKey, userId),
  ]);

  if (!doneRaw) {
    return {
      completed: false,
      officialTimeMs: null,
      passed: null,
      unverified: false,
      rank: null,
      totalPlayers,
      percentileFaster: null,
      sharedToday: Boolean(shareRaw),
    };
  }

  try {
    const parsed = JSON.parse(doneRaw) as {
      officialTimeMs?: number;
      passed?: boolean;
      unverified?: boolean;
    };
    const rank = rankZero !== undefined ? rankZero + 1 : null;
    return {
      completed: true,
      officialTimeMs: parsed.officialTimeMs ?? null,
      passed: parsed.passed ?? true,
      unverified: Boolean(parsed.unverified),
      rank,
      totalPlayers,
      percentileFaster: rank !== null ? computePercentileFaster(rank, totalPlayers) : null,
      sharedToday: Boolean(shareRaw),
    };
  } catch {
    return {
      completed: false,
      officialTimeMs: null,
      passed: null,
      unverified: false,
      rank: null,
      totalPlayers,
      percentileFaster: null,
      sharedToday: Boolean(shareRaw),
    };
  }
}

export async function getDuelDailyStatus(
  userId: string | null,
  dayKey: string
): Promise<DuelDailyStatus> {
  const boardKey = REDIS_KEYS.lbDuel(dayKey);
  const totalPlayers = await redis.zCard(boardKey);

  if (!userId) {
    return {
      completed: false,
      officialScore: null,
      officialTimeMs: null,
      streakCount: 0,
      streakGamesPlayed: 0,
      streakTimesMs: [],
      streakClean: true,
      rank: null,
      totalPlayers,
      percentileFaster: null,
      sharedToday: false,
    };
  }

  const [doneRaw, streakProg, shareRaw, rankZero] = await Promise.all([
    redis.get(REDIS_KEYS.duelDone(dayKey, userId)),
    getWinStreakProgress(dayKey, userId),
    redis.get(REDIS_KEYS.shareLock(dayKey, 'duel-daily', userId)),
    redis.zRank(boardKey, userId),
  ]);

  if (!doneRaw) {
    return {
      completed: false,
      officialScore: null,
      officialTimeMs: null,
      streakCount: streakProg.streakCount,
      streakGamesPlayed: streakProg.gamesPlayed,
      streakTimesMs: streakProg.streakTimesMs,
      streakClean: streakProg.clean,
      rank: null,
      totalPlayers,
      percentileFaster: null,
      sharedToday: Boolean(shareRaw),
    };
  }

  try {
    const parsed = JSON.parse(doneRaw) as {
      officialScore?: number;
      officialTimeMs?: number;
      streakCount?: number;
      streakGamesPlayed?: number;
      streakTimesMs?: number[];
      streakClean?: boolean;
    };
    const rank = rankZero !== undefined ? rankZero + 1 : null;
    return {
      completed: true,
      officialScore: parsed.officialScore ?? null,
      officialTimeMs: parsed.officialTimeMs ?? null,
      streakCount: parsed.streakCount ?? streakProg.streakCount,
      streakGamesPlayed: parsed.streakGamesPlayed ?? streakProg.gamesPlayed,
      streakTimesMs: parsed.streakTimesMs ?? streakProg.streakTimesMs,
      streakClean: parsed.streakClean ?? streakProg.clean,
      rank,
      totalPlayers,
      percentileFaster: rank !== null ? computePercentileFaster(rank, totalPlayers) : null,
      sharedToday: Boolean(shareRaw),
    };
  } catch {
    return {
      completed: false,
      officialScore: null,
      officialTimeMs: null,
      streakCount: streakProg.streakCount,
      streakGamesPlayed: streakProg.gamesPlayed,
      streakTimesMs: streakProg.streakTimesMs,
      streakClean: streakProg.clean,
      rank: null,
      totalPlayers,
      percentileFaster: null,
      sharedToday: Boolean(shareRaw),
    };
  }
}

function getBoardConfig(
  tab: BoardTabId,
  dayKey: string,
  monthKey: string,
  scope?: RankingScope | undefined,
  filterCode?: string | undefined
): { key: string; reverse: boolean } {
  switch (tab) {
    case 'today-solo':
      return { key: REDIS_KEYS.lbSolo(dayKey), reverse: false };
    case 'today-1v1':
      return { key: REDIS_KEYS.lbDuel(dayKey), reverse: false };
    case 'today-twist':
      return { key: REDIS_KEYS.lbTwist(dayKey), reverse: false };
    case 'today-troll':
      return { key: REDIS_KEYS.lbTroll(dayKey), reverse: false };
    case 'wins-today':
      return { key: REDIS_KEYS.winsDay(dayKey), reverse: true };
    case 'wins-month':
      return { key: REDIS_KEYS.winsMonth(monthKey), reverse: true };
    case 'cup-wins':
      return { key: REDIS_KEYS.lbCupWins, reverse: true };
    case 'ranked': {
      if (scope === 'continent' && filterCode) {
        const cleanCont = filterCode.trim().toUpperCase();
        if (CONTINENTS.some((c) => c.code === cleanCont)) {
          return { key: REDIS_KEYS.rankCont(cleanCont), reverse: true };
        }
      }
      if (scope === 'country' && filterCode && isValidCountryCode(filterCode)) {
        return { key: REDIS_KEYS.rankCountry(filterCode.trim().toUpperCase()), reverse: true };
      }
      return { key: REDIS_KEYS.rankWorld, reverse: true };
    }
    case 'sprint':
      return { key: REDIS_KEYS.lbSprint, reverse: false };
  }
}

export async function getRankedStanding(profile: PlayerProfile): Promise<RankedStanding> {
  const country = getCountryByCode(profile.countryCode);
  const worldKey = REDIS_KEYS.rankWorld;
  const contKey = REDIS_KEYS.rankCont(country.continentCode);
  const ccKey = REDIS_KEYS.rankCountry(country.code);

  const [worldRevRank, worldTotal, contRevRank, contTotal, ccRevRank, ccTotal] = await Promise.all([
    redis.zRank(worldKey, profile.userId),
    redis.zCard(worldKey),
    redis.zRank(contKey, profile.userId),
    redis.zCard(contKey),
    redis.zRank(ccKey, profile.userId),
    redis.zCard(ccKey),
  ]);

  // Note: zRank returns ascending (0-based lowest score); reverse rank = total - ascRank
  const toDescRank = (asc: number | undefined, total: number): number | null => {
    if (asc === undefined || total <= 0) return null;
    return Math.max(1, total - asc);
  };

  return {
    worldRank: toDescRank(worldRevRank, worldTotal),
    worldTotal,
    continentRank: toDescRank(contRevRank, contTotal),
    continentTotal: contTotal,
    countryRank: toDescRank(ccRevRank, ccTotal),
    countryTotal: ccTotal,
    continentCode: country.continentCode,
    continentName: country.continent,
    countryCode: country.code,
    countryName: country.name,
    countryFlag: country.flag,
  };
}

function formatBoardValue(tab: BoardTabId, rawScore: number): string {
  const intScore = Math.floor(rawScore);
  if (tab === 'today-solo' || tab === 'today-twist' || tab === 'today-troll' || tab === 'sprint') {
    return formatMs(intScore);
  }
  if (tab === 'today-1v1') {
    if (intScore >= BOARD_CONFIG.winStreakLateOffset / 2) {
      const decoded = decodeWinStreakBoardScore(intScore);
      return `${decoded.clean ? 'Clean' : 'Streak'} · ${formatMs(decoded.sumMs)}`;
    }
    return formatMs(intScore);
  }
  if (tab === 'wins-today' || tab === 'wins-month' || tab === 'cup-wins') {
    return `${intScore} ${tab === 'cup-wins' ? 'cup' : 'win'}${intScore === 1 ? '' : 's'}`;
  }
  return `${intScore} Elo`;
}

export async function fetchBoard(
  tab: BoardTabId,
  currentUserId: string | null,
  dayKey: string,
  monthKey: string,
  scope?: RankingScope | undefined,
  filterCode?: string | undefined,
  skipRecordBackfill = false
): Promise<LeaderboardResponse> {
  if (
    !skipRecordBackfill &&
    currentUserId &&
    (tab === 'sprint' || tab === 'wins-today' || tab === 'wins-month' || tab === 'cup-wins')
  ) {
    await backfillUserRecordsBoards(currentUserId, dayKey, monthKey).catch(() => undefined);
  }
  const cfg = getBoardConfig(tab, dayKey, monthKey, scope, filterCode);
  const [entries, totalPlayers] = await Promise.all([
    redis.zRange(cfg.key, 0, BOARD_CONFIG.topLimit - 1, {
      by: 'rank',
      reverse: cfg.reverse,
    }),
    redis.zCard(cfg.key),
  ]);

  const userIdsToLoad = new Set(entries.map((e) => e.member));
  if (currentUserId) {
    userIdsToLoad.add(currentUserId);
  }

  const profileMap = new Map<string, PlayerProfile>();
  await Promise.all(
    Array.from(userIdsToLoad).map(async (uid) => {
      const p = await getProfile(uid);
      if (!p) return;
      if (!p.snoovatarUrl && !uid.startsWith('bot-') && p.username && p.username !== 'Player') {
        const ctxSnoo =
          context.username &&
          context.username.toLowerCase() === p.username.toLowerCase() &&
          typeof context.snoovatar === 'string' &&
          context.snoovatar.trim().length > 0
            ? context.snoovatar.trim()
            : null;
        if (ctxSnoo) {
          p.snoovatarUrl = ctxSnoo;
          await redis.hSet(REDIS_KEYS.profile(uid), {
            snoovatarUrl: ctxSnoo,
            snoovatarFetchedAt: String(Date.now()),
          });
        } else {
          const fetchedAtRaw = await redis.hGet(REDIS_KEYS.profile(uid), 'snoovatarFetchedAt');
          const fetchedAt = fetchedAtRaw ? Number.parseInt(fetchedAtRaw, 10) : 0;
          if (!Number.isFinite(fetchedAt) || Date.now() - fetchedAt > 60_000) {
            try {
              const fetched = await reddit.getSnoovatarUrl(p.username);
              const clean = fetched && fetched.trim().length > 0 ? fetched.trim() : '';
              await redis.hSet(REDIS_KEYS.profile(uid), {
                snoovatarUrl: clean,
                snoovatarFetchedAt: String(Date.now()),
              });
              p.snoovatarUrl = clean ? clean : null;
            } catch {
              // Skip if lookup fails temporarily
            }
          }
        }
      }
      profileMap.set(uid, p);
    })
  );

  const rows: LeaderboardRow[] = entries.map((entry, idx) => {
    const p = profileMap.get(entry.member);
    return {
      rank: idx + 1,
      userId: entry.member,
      username: p?.username ?? entry.member,
      snoovatarUrl: p?.snoovatarUrl ?? null,
      countryCode: p?.countryCode ?? 'US',
      score: Math.floor(entry.score),
      displayValue: formatBoardValue(tab, entry.score),
      rating: p?.rating ?? GAME_CONFIG.defaultElo,
      rankedWins: p?.rankedWins ?? 0,
      rankedLosses: p?.rankedLosses ?? 0,
      isCurrentUser: currentUserId !== null && entry.member === currentUserId,
    };
  });

  let currentUserRow: LeaderboardRow | null =
    currentUserId !== null ? rows.find((r) => r.userId === currentUserId) ?? null : null;

  if (currentUserId && !currentUserRow) {
    const [ascRank, rawScore] = await Promise.all([
      redis.zRank(cfg.key, currentUserId),
      redis.zScore(cfg.key, currentUserId),
    ]);
    if (ascRank !== undefined && rawScore !== undefined) {
      const rank = cfg.reverse ? Math.max(1, totalPlayers - ascRank) : ascRank + 1;
      const p = profileMap.get(currentUserId);
      currentUserRow = {
        rank,
        userId: currentUserId,
        username: p?.username ?? 'You',
        snoovatarUrl: p?.snoovatarUrl ?? null,
        countryCode: p?.countryCode ?? 'US',
        score: Math.floor(rawScore),
        displayValue: formatBoardValue(tab, rawScore),
        rating: p?.rating ?? GAME_CONFIG.defaultElo,
        rankedWins: p?.rankedWins ?? 0,
        rankedLosses: p?.rankedLosses ?? 0,
        isCurrentUser: true,
      };
    }
  }

  return {
    tab,
    dayKey,
    monthKey,
    scope,
    filterCode,
    rows,
    totalPlayers,
    currentUserRow,
  };
}

export async function updatePlayerPreferences(params: {
  userId: string;
  showRankFlair?: boolean | undefined;
  challengeLeadAlerts?: boolean | undefined;
  musicTrackId?: MusicTrackId | undefined;
  musicVolume?: number | undefined;
  musicEnabled?: boolean | undefined;
  battleMusicInMatches?: boolean | undefined;
}): Promise<PlayerProfile | null> {
  const fields: Record<string, string> = {};
  if (typeof params.showRankFlair === 'boolean') {
    fields['showRankFlair'] = params.showRankFlair ? '1' : '0';
  }
  if (typeof params.challengeLeadAlerts === 'boolean') {
    fields['challengeLeadAlerts'] = params.challengeLeadAlerts ? '1' : '0';
  }
  if (isValidMusicTrackId(params.musicTrackId)) {
    fields['musicTrackId'] = params.musicTrackId;
  }
  if (typeof params.musicVolume === 'number' && Number.isFinite(params.musicVolume)) {
    fields['musicVolume'] = String(Math.max(0, Math.min(1, Number(params.musicVolume.toFixed(2)))));
  }
  if (typeof params.musicEnabled === 'boolean') {
    fields['musicEnabled'] = params.musicEnabled ? '1' : '0';
  }
  if (typeof params.battleMusicInMatches === 'boolean') {
    fields['battleMusicInMatches'] = params.battleMusicInMatches ? '1' : '0';
  }
  if (Object.keys(fields).length > 0) {
    await redis.hSet(REDIS_KEYS.profile(params.userId), fields);
  }
  return getProfile(params.userId);
}

export async function recordCommunityChallengeWinner(
  authorUsername: string,
  authorUserId?: string | undefined
): Promise<void> {
  const cleanName = authorUsername.trim().toLowerCase();
  if (!cleanName || cleanName === '[deleted]') return;
  await redis.incrBy(REDIS_KEYS.challengeMakerByUsername(cleanName), 1);
  if (authorUserId) {
    const exists = await redis.hGet(REDIS_KEYS.profile(authorUserId), 'username');
    if (exists) {
      await redis.hIncrBy(REDIS_KEYS.profile(authorUserId), 'challengeMakerCount', 1);
    }
  }
}

export async function getEffectiveChallengeMakerCount(
  username: string,
  storedCount: number
): Promise<number> {
  const byNameRaw = await redis.get(REDIS_KEYS.challengeMakerByUsername(username));
  const byNameCount = byNameRaw ? Number.parseInt(byNameRaw, 10) : 0;
  return Math.max(storedCount, Number.isFinite(byNameCount) ? byNameCount : 0);
}

export async function incrementCupChampionWin(
  userId: string,
  nowMs: number = Date.now()
): Promise<number> {
  const newTotal = await redis.hIncrBy(REDIS_KEYS.profile(userId), 'cupWins', 1);
  const expiresAt = nowMs + 86_400_000;
  await Promise.all([
    redis.hSet(REDIS_KEYS.profile(userId), { cupChampUntil: String(expiresAt) }),
    redis.zAdd(REDIS_KEYS.lbCupWins, { member: userId, score: newTotal }),
  ]);
  return newTotal;
}

export async function fetchAllBoards(
  currentUserId: string | null,
  dayKey: string,
  monthKey: string
): Promise<Record<BoardTabId, LeaderboardResponse>> {
  if (currentUserId) {
    await backfillUserRecordsBoards(currentUserId, dayKey, monthKey).catch(() => undefined);
  }
  const [todaySolo, today1v1, todayTwist, todayTroll, winsToday, winsMonth, cupWins, ranked, sprint] = await Promise.all([
    fetchBoard('today-solo', currentUserId, dayKey, monthKey, undefined, undefined, true),
    fetchBoard('today-1v1', currentUserId, dayKey, monthKey, undefined, undefined, true),
    fetchBoard('today-twist', currentUserId, dayKey, monthKey, undefined, undefined, true),
    fetchBoard('today-troll', currentUserId, dayKey, monthKey, undefined, undefined, true),
    fetchBoard('wins-today', currentUserId, dayKey, monthKey, undefined, undefined, true),
    fetchBoard('wins-month', currentUserId, dayKey, monthKey, undefined, undefined, true),
    fetchBoard('cup-wins', currentUserId, dayKey, monthKey, undefined, undefined, true),
    fetchBoard('ranked', currentUserId, dayKey, monthKey, undefined, undefined, true),
    fetchBoard('sprint', currentUserId, dayKey, monthKey, undefined, undefined, true),
  ]);

  return {
    'today-solo': todaySolo,
    'today-1v1': today1v1,
    'today-twist': todayTwist,
    'today-troll': todayTroll,
    'wins-today': winsToday,
    'wins-month': winsMonth,
    'cup-wins': cupWins,
    ranked,
    sprint,
  };
}

export type StoredRaceToken = {
  raceId: string;
  ruleId: string;
  explainerClipId: string;
  userId: string;
  mode: 'solo-daily' | 'sprint';
  soloKind?: SoloDailyKind | undefined;
  suddenDeath?: boolean | undefined;
  blindAfterIndex?: number | undefined;
  requireShift?: boolean | undefined;
  typoTaxMs?: number | undefined;
  memoryFlashMs?: number | undefined;
  countdownSprint?: boolean | undefined;
  clickOnly?: boolean | undefined;
  mirrored?: boolean | undefined;
  dayKey: string;
  sequence: string[];
  serverStartAt: number | null;
  limitMs: number | null;
  runs: number;
  isPractice: boolean;
  challengeName: string;
  used: boolean;
};

export async function issueRaceToken(params: {
  userId: string;
  ruleId: string;
  explainerClipId: string;
  mode: 'solo-daily' | 'sprint';
  soloKind?: SoloDailyKind | undefined;
  suddenDeath?: boolean | undefined;
  blindAfterIndex?: number | undefined;
  requireShift?: boolean | undefined;
  typoTaxMs?: number | undefined;
  memoryFlashMs?: number | undefined;
  countdownSprint?: boolean | undefined;
  clickOnly?: boolean | undefined;
  mirrored?: boolean | undefined;
  dayKey: string;
  sequence: string[];
  limitMs: number | null;
  runs: number;
  isPractice: boolean;
  challengeName: string;
}): Promise<{ allowed: boolean; token?: StoredRaceToken }> {
  const nowMs = Date.now();
  const bucket = Math.floor(nowMs / (ANTI_CHEAT_CONFIG.rateWindowSec * 1000));
  const rateKey = REDIS_KEYS.rateStart(params.userId, bucket);
  const startCount = await redis.incrBy(rateKey, 1);
  if (startCount === 1) {
    await redis.expire(rateKey, ANTI_CHEAT_CONFIG.rateWindowSec);
  }
  if (startCount > ANTI_CHEAT_CONFIG.maxStartsPerWindow) {
    return { allowed: false };
  }

  const raceId = createRandomId('race');
  const token: StoredRaceToken = {
    raceId,
    ruleId: params.ruleId,
    explainerClipId: params.explainerClipId,
    userId: params.userId,
    mode: params.mode,
    ...(params.soloKind ? { soloKind: params.soloKind } : {}),
    ...(params.suddenDeath ? { suddenDeath: true } : {}),
    ...(params.blindAfterIndex !== undefined ? { blindAfterIndex: params.blindAfterIndex } : {}),
    ...(params.requireShift ? { requireShift: true } : {}),
    ...(typeof params.typoTaxMs === 'number' ? { typoTaxMs: params.typoTaxMs } : {}),
    ...(typeof params.memoryFlashMs === 'number' ? { memoryFlashMs: params.memoryFlashMs } : {}),
    ...(params.countdownSprint ? { countdownSprint: true } : {}),
    ...(params.clickOnly ? { clickOnly: true } : {}),
    ...(params.mirrored ? { mirrored: true } : {}),
    dayKey: params.dayKey,
    sequence: params.sequence,
    serverStartAt: null,
    limitMs: params.limitMs,
    runs: params.runs,
    isPractice: params.isPractice,
    challengeName: params.challengeName,
    used: false,
  };

  await redis.set(REDIS_KEYS.race(raceId), JSON.stringify(token), {
    expiration: new Date(nowMs + ANTI_CHEAT_CONFIG.raceTokenTtlSec * 1000),
  });

  return { allowed: true, token };
}

export async function triggerSoloRaceCountdown(
  raceId: string,
  userId: string
): Promise<{ serverStartAt: number } | null> {
  const key = REDIS_KEYS.race(raceId);
  for (let attempt = 0; attempt < 3; attempt++) {
    const txn = await redis.watch(key);
    const raw = await redis.get(key);
    if (!raw) {
      await txn.unwatch();
      return null;
    }

    let parsed: StoredRaceToken;
    try {
      parsed = JSON.parse(raw) as StoredRaceToken;
    } catch {
      await txn.unwatch();
      return null;
    }

    if (parsed.used || parsed.userId !== userId) {
      await txn.unwatch();
      return null;
    }

    if (parsed.serverStartAt !== null) {
      await txn.unwatch();
      return { serverStartAt: parsed.serverStartAt };
    }

    const nowMs = Date.now();
    const serverStartAt = nowMs + LIVE_MATCH_CONFIG.countdownMs;
    const updated: StoredRaceToken = { ...parsed, serverStartAt };
    await txn.multi();
    await txn.set(key, JSON.stringify(updated), {
      expiration: new Date(nowMs + ANTI_CHEAT_CONFIG.raceTokenTtlSec * 1000),
    });
    const execRes = await txn.exec();
    if (execRes) {
      return { serverStartAt };
    }
  }
  return null;
}

/**
 * Atomically verifies and consumes a single-use raceId using Redis WATCH/MULTI/EXEC.
 */
export async function consumeRaceToken(
  raceId: string,
  userId: string
): Promise<(StoredRaceToken & { serverStartAt: number }) | null> {
  const key = REDIS_KEYS.race(raceId);
  for (let attempt = 0; attempt < 3; attempt++) {
    const txn = await redis.watch(key);
    const raw = await redis.get(key);
    if (!raw) {
      await txn.unwatch();
      return null;
    }

    let parsed: StoredRaceToken;
    try {
      parsed = JSON.parse(raw) as StoredRaceToken;
    } catch {
      await txn.unwatch();
      return null;
    }

    if (parsed.used || parsed.userId !== userId || parsed.serverStartAt === null) {
      await txn.unwatch();
      return null;
    }

    const markedUsed: StoredRaceToken = { ...parsed, used: true };
    await txn.multi();
    await txn.set(key, JSON.stringify(markedUsed), {
      expiration: new Date(Date.now() + 60_000),
    });
    const result = await txn.exec();
    if (result) {
      return { ...parsed, serverStartAt: parsed.serverStartAt };
    }
  }
  return null;
}

export async function recordFlaggedRun(record: FlaggedRunRecord): Promise<void> {
  await redis.set(REDIS_KEYS.flaggedRun(record.id), JSON.stringify(record));
  const listRaw = await redis.get(REDIS_KEYS.flaggedIds);
  let ids: string[] = [];
  if (listRaw) {
    try {
      const parsed: unknown = JSON.parse(listRaw);
      if (Array.isArray(parsed)) {
        ids = parsed.filter((x): x is string => typeof x === 'string');
      }
    } catch {
      ids = [];
    }
  }
  const updated = [record.id, ...ids.filter((x) => x !== record.id)].slice(0, 100);
  await redis.set(REDIS_KEYS.flaggedIds, JSON.stringify(updated));
}

export async function listPendingFlaggedRuns(): Promise<FlaggedRunRecord[]> {
  const listRaw = await redis.get(REDIS_KEYS.flaggedIds);
  if (!listRaw) return [];
  let ids: string[] = [];
  try {
    const parsed: unknown = JSON.parse(listRaw);
    if (Array.isArray(parsed)) {
      ids = parsed.filter((x): x is string => typeof x === 'string');
    }
  } catch {
    return [];
  }

  const out: FlaggedRunRecord[] = [];
  for (const id of ids) {
    const raw = await redis.get(REDIS_KEYS.flaggedRun(id));
    if (!raw) continue;
    try {
      const item = JSON.parse(raw) as FlaggedRunRecord;
      if (item.status === 'pending') {
        out.push(item);
      }
    } catch {
      // skip corrupted item
    }
  }
  return out;
}

export async function resolveFlaggedRun(
  runId: string,
  approve: boolean
): Promise<FlaggedRunRecord | null> {
  const raw = await redis.get(REDIS_KEYS.flaggedRun(runId));
  if (!raw) return null;

  let record: FlaggedRunRecord;
  try {
    record = JSON.parse(raw) as FlaggedRunRecord;
  } catch {
    return null;
  }

  if (record.status !== 'pending') {
    return record;
  }

  const nextStatus: FlaggedRunRecord['status'] = approve ? 'approved' : 'rejected';
  const updated: FlaggedRunRecord = { ...record, status: nextStatus };
  await redis.set(REDIS_KEYS.flaggedRun(runId), JSON.stringify(updated));

  if (approve) {
    if (record.mode === 'sprint') {
      await updateSprintPbIfFaster(record.userId, record.timeMs, false, record.createdAt);
    } else if (record.boardKey) {
      await redis.zAdd(record.boardKey, {
        member: record.userId,
        score: buildTieBreakScore(record.scoreValue, record.createdAt),
      });
      await redis.expire(record.boardKey, BOARD_CONFIG.dailyKeyTtlSec);

      if (record.lockKey) {
        const lockRaw = await redis.get(record.lockKey);
        if (lockRaw) {
          try {
            const parsedLock = JSON.parse(lockRaw) as Record<string, unknown>;
            parsedLock['unverified'] = false;
            await redis.set(record.lockKey, JSON.stringify(parsedLock), {
              expiration: new Date(Date.now() + BOARD_CONFIG.dailyKeyTtlSec * 1000),
            });
          } catch {
            // ignore
          }
        }
      }
    }
  }

  return updated;
}

export type StoredTwistToken = {
  raceId: string;
  userId: string;
  dayKey: string;
  twistId: TwistStatus['twist']['id'];
  bossId: string;
  bossTargetMs: number;
  sequence: string[];
  limitMs: number;
  issuedAtMs: number;
  isPractice: boolean;
  used: boolean;
};

export async function getOrLockDailySchedule(dayKey: string): Promise<LockedDailySchedule> {
  const key = REDIS_KEYS.dailySchedule(dayKey);
  const existingRaw = await redis.get(key);
  if (existingRaw) {
    try {
      const parsed = JSON.parse(existingRaw) as Partial<LockedDailySchedule>;
      if (
        parsed &&
        typeof parsed.soloRuleId === 'string' &&
        typeof parsed.duelRuleId === 'string' &&
        typeof parsed.twistRuleId === 'string' &&
        typeof parsed.trollRuleId === 'string'
      ) {
        return {
          dayKey,
          soloRuleId: parsed.soloRuleId,
          duelRuleId: parsed.duelRuleId,
          twistRuleId: parsed.twistRuleId,
          trollRuleId: parsed.trollRuleId,
          lockedAtMs: typeof parsed.lockedAtMs === 'number' ? parsed.lockedAtMs : Date.now(),
        };
      }
    } catch {
      // fall through and re-lock
    }
  }

  const solo = getSoloChallengeForDay(dayKey);
  const duel = getDuelChallengeForDay(dayKey);
  const twist = getTwistForDay(dayKey);
  const locked: LockedDailySchedule = {
    dayKey,
    soloRuleId: solo.ruleId,
    duelRuleId: duel.ruleId,
    twistRuleId: twist.ruleId,
    trollRuleId: 'troll:gremlin',
    lockedAtMs: Date.now(),
  };

  await redis.set(key, JSON.stringify(locked), {
    nx: true,
    expiration: new Date(Date.now() + BOARD_CONFIG.dailyKeyTtlSec * 1000),
  });

  const confirmedRaw = await redis.get(key);
  if (confirmedRaw) {
    try {
      const parsed = JSON.parse(confirmedRaw) as LockedDailySchedule;
      if (parsed.soloRuleId && parsed.duelRuleId && parsed.twistRuleId) {
        return parsed;
      }
    } catch {
      // use local locked
    }
  }
  return locked;
}

export async function getUserRulePbGhost(
  userId: string,
  ruleId: string
): Promise<UserRulePbGhost | null> {
  const raw = await redis.get(REDIS_KEYS.pbGhost(userId, ruleId));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as UserRulePbGhost;
    if (
      parsed &&
      typeof parsed.timeMs === 'number' &&
      parsed.timeMs > 0 &&
      Array.isArray(parsed.offsetsMs) &&
      parsed.offsetsMs.length > 0
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export async function getUserRulePbGhosts(
  userId: string,
  ruleIds: readonly string[]
): Promise<Record<string, UserRulePbGhost>> {
  const unique = [
    ...new Set(
      ruleIds
        .filter((id): id is string => typeof id === 'string' && /^[a-z0-9:_-]{2,64}$/i.test(id))
        .slice(0, 50)
    ),
  ];
  const entries = await Promise.all(
    unique.map(async (ruleId) => [ruleId, await getUserRulePbGhost(userId, ruleId)] as const)
  );
  const out: Record<string, UserRulePbGhost> = {};
  for (const [ruleId, ghost] of entries) {
    if (ghost) out[ruleId] = ghost;
  }
  return out;
}

/**
 * Stores one personal-best ghost per user per rule.
 * Replaces the stored ghost ONLY if the new timeMs is strictly faster (or none exists yet).
 */
export async function saveUserRulePbGhostIfFaster(params: {
  userId: string;
  username: string;
  snoovatarUrl: string | null;
  ruleId: string;
  timeMs: number;
  offsetsMs: number[];
  nowMs?: number | undefined;
}): Promise<{ updated: boolean; ghost: UserRulePbGhost }> {
  const roundedMs = Math.round(params.timeMs);
  const existing = await getUserRulePbGhost(params.userId, params.ruleId);
  if (existing && existing.timeMs <= roundedMs) {
    return { updated: false, ghost: existing };
  }
  const next: UserRulePbGhost = {
    userId: params.userId,
    username: params.username,
    snoovatarUrl: params.snoovatarUrl,
    ruleId: params.ruleId,
    timeMs: roundedMs,
    offsetsMs: params.offsetsMs,
    updatedAt: params.nowMs ?? Date.now(),
  };
  await redis.set(REDIS_KEYS.pbGhost(params.userId, params.ruleId), JSON.stringify(next));
  return { updated: true, ghost: next };
}

export async function getTwistBossTargetForDay(dayKey: string): Promise<number> {
  const schedule = await getOrLockDailySchedule(dayKey);
  const twist = getTwistSpecByRuleId(schedule.twistRuleId);
  const raw = await redis.get(REDIS_KEYS.twistTimes(dayKey));
  if (!raw) return twist.defaultBossMs;
  try {
    const parsed = JSON.parse(raw) as number[];
    return computeTwistBossTargetMs(twist, Array.isArray(parsed) ? parsed : []);
  } catch {
    return twist.defaultBossMs;
  }
}

export async function getTwistStatus(
  userId: string | null,
  dayKey: string
): Promise<TwistStatus> {
  const schedule = await getOrLockDailySchedule(dayKey);
  const twist = getTwistSpecByRuleId(schedule.twistRuleId);
  const boss = pickBossForDay(dayKey);
  const [totalPlayers, beatenRaw, bossTargetMs, doneRaw, rankZero] = await Promise.all([
    redis.zCard(REDIS_KEYS.lbTwist(dayKey)),
    redis.get(REDIS_KEYS.twistBeaten(dayKey)),
    getTwistBossTargetForDay(dayKey),
    userId ? redis.get(REDIS_KEYS.twistDone(dayKey, userId)) : Promise.resolve(undefined),
    userId ? redis.zRank(REDIS_KEYS.lbTwist(dayKey), userId) : Promise.resolve(undefined),
  ]);

  const beatenByCount = beatenRaw ? Number.parseInt(beatenRaw, 10) : 0;

  if (!doneRaw) {
    return {
      completed: false,
      officialTimeMs: null,
      beatBoss: false,
      deadAtLetter: null,
      rank: null,
      totalPlayers,
      beatenByCount: Number.isFinite(beatenByCount) ? beatenByCount : 0,
      twist,
      boss,
      bossTargetMs,
    };
  }

  try {
    const parsed = JSON.parse(doneRaw) as {
      officialTimeMs?: number | null;
      beatBoss?: boolean;
      deadAtLetter?: string | null;
    };
    const rank = rankZero !== undefined ? rankZero + 1 : null;
    return {
      completed: true,
      officialTimeMs: parsed.officialTimeMs ?? null,
      beatBoss: Boolean(parsed.beatBoss),
      deadAtLetter: parsed.deadAtLetter ?? null,
      rank,
      totalPlayers,
      beatenByCount: Number.isFinite(beatenByCount) ? beatenByCount : 0,
      twist,
      boss,
      bossTargetMs,
    };
  } catch {
    return {
      completed: false,
      officialTimeMs: null,
      beatBoss: false,
      deadAtLetter: null,
      rank: null,
      totalPlayers,
      beatenByCount: Number.isFinite(beatenByCount) ? beatenByCount : 0,
      twist,
      boss,
      bossTargetMs,
    };
  }
}

export async function issueTwistRaceToken(params: {
  userId: string;
  dayKey: string;
  twistId: TwistStatus['twist']['id'];
  bossId: string;
  bossTargetMs: number;
  sequence: string[];
  limitMs: number;
  issuedAtMs: number;
  isPractice: boolean;
}): Promise<StoredTwistToken> {
  const raceId = createRandomId('twist');
  const token: StoredTwistToken = {
    raceId,
    userId: params.userId,
    dayKey: params.dayKey,
    twistId: params.twistId,
    bossId: params.bossId,
    bossTargetMs: params.bossTargetMs,
    sequence: params.sequence,
    limitMs: params.limitMs,
    issuedAtMs: params.issuedAtMs,
    isPractice: params.isPractice,
    used: false,
  };
  await redis.set(REDIS_KEYS.twistRace(raceId), JSON.stringify(token), {
    expiration: new Date(Date.now() + ANTI_CHEAT_CONFIG.raceTokenTtlSec * 1000),
  });
  return token;
}

export async function consumeTwistRaceToken(
  raceId: string,
  userId: string
): Promise<StoredTwistToken | null> {
  if (!/^twist_[a-z0-9]+_[a-f0-9]{12}$/i.test(raceId)) return null;
  const key = REDIS_KEYS.twistRace(raceId);
  if (typeof redis.watch === 'function') {
    for (let attempt = 0; attempt < 3; attempt++) {
      const txn = await redis.watch(key);
      const raw = await redis.get(key);
      if (!raw) {
        await txn.unwatch();
        return null;
      }
      let parsed: StoredTwistToken;
      try {
        parsed = JSON.parse(raw) as StoredTwistToken;
      } catch {
        await txn.unwatch();
        return null;
      }
      if (parsed.used || parsed.userId !== userId) {
        await txn.unwatch();
        return null;
      }
      await txn.multi();
      await txn.set(key, JSON.stringify({ ...parsed, used: true }), {
        expiration: new Date(Date.now() + 60_000),
      });
      const res = await txn.exec();
      if (res) return parsed;
    }
    return null;
  }

  const raw = await redis.get(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredTwistToken;
    if (parsed.used || parsed.userId !== userId) return null;
    const won = await tryAcquireAtomicLock(`${key}:used`, 120);
    if (!won) return null;
    await redis.set(key, JSON.stringify({ ...parsed, used: true }), {
      expiration: new Date(Date.now() + 60_000),
    });
    return parsed;
  } catch {
    return null;
  }
}

export async function recordTwistDailyFinish(params: {
  userId: string;
  dayKey: string;
  yesterdayKey: string;
  timeMs: number | null;
  passed: boolean;
  beatBoss: boolean;
  deadAtLetter: string | null;
  bossBadgeLabel: string;
  nowMs?: number | undefined;
}): Promise<{
  isOfficialFirstFinish: boolean;
  rank: number | null;
  totalPlayers: number;
  twistStreak: number;
  bestTwistStreak: number;
  beatenByCount: number;
}> {
  const nowMs = params.nowMs ?? Date.now();
  const doneKey = REDIS_KEYS.twistDone(params.dayKey, params.userId);
  const existingDone = await redis.get(doneKey);
  const lbKey = REDIS_KEYS.lbTwist(params.dayKey);

  let isOfficialFirstFinish = false;

  if (!existingDone && params.passed && params.timeMs !== null) {
    const wonFirstLock = await tryAcquireAtomicLock(
      `${doneKey}:lock`,
      BOARD_CONFIG.dailyKeyTtlSec
    );
    if (wonFirstLock) {
      isOfficialFirstFinish = true;
      await Promise.all([
        redis.set(
          doneKey,
          JSON.stringify({
            officialTimeMs: params.timeMs,
            beatBoss: params.beatBoss,
            deadAtLetter: params.deadAtLetter,
          }),
          { expiration: new Date(nowMs + BOARD_CONFIG.dailyKeyTtlSec * 1000) }
        ),
        redis.zAdd(lbKey, {
          member: params.userId,
          score: buildTieBreakScore(params.timeMs, nowMs),
        }),
        redis.expire(lbKey, BOARD_CONFIG.dailyKeyTtlSec),
      ]);

      // Track real run times for adaptive Boss difficulty
      const timesRaw = await redis.get(REDIS_KEYS.twistTimes(params.dayKey));
      let prevTimes: number[] = [];
      if (timesRaw) {
        try {
          const parsed: unknown = JSON.parse(timesRaw);
          if (Array.isArray(parsed)) {
            prevTimes = parsed.filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
          }
        } catch {
          prevTimes = [];
        }
      }
      const nextTimes = [...prevTimes, params.timeMs].slice(-100);
      await redis.set(REDIS_KEYS.twistTimes(params.dayKey), JSON.stringify(nextTimes), {
        expiration: new Date(nowMs + BOARD_CONFIG.dailyKeyTtlSec * 1000),
      });

      // Advance Twist streak independently from Solo/1v1 streak
      const profRaw = await redis.hGetAll(REDIS_KEYS.profile(params.userId));
      const prevTwistStreak = parseIntOrDefault(profRaw['twistStreak'], 0);
      const prevBest = parseIntOrDefault(profRaw['bestTwistStreak'], 0);
      const lastDay = profRaw['lastTwistStreakDay'] ? profRaw['lastTwistStreakDay'] : null;
      const streakOut = advanceDailyStreak(
        {
          streak: prevTwistStreak,
          bestStreak: prevBest,
          lastStreakDay: lastDay,
        },
        params.dayKey,
        params.yesterdayKey
      );
      await redis.hSet(REDIS_KEYS.profile(params.userId), {
        twistStreak: String(streakOut.streak),
        bestTwistStreak: String(streakOut.bestStreak),
        lastTwistStreakDay: streakOut.lastStreakDay ?? params.dayKey,
      });
    }
  }

  // Boss beaten credit (atomic per user per day so concurrent calls cannot double-count)
  if (params.beatBoss) {
    const wonBossCredit = await tryAcquireAtomicLock(
      `twist:bossCredit:${params.dayKey}:${params.userId}`,
      BOARD_CONFIG.dailyKeyTtlSec
    );
    if (wonBossCredit) {
      const prof = await getProfile(params.userId, nowMs);
      const badges = prof?.bossBadges ?? [];
      if (!badges.includes(params.bossBadgeLabel)) {
        const updatedBadges = [params.bossBadgeLabel, ...badges].slice(0, 50);
        await Promise.all([
          redis.incrBy(REDIS_KEYS.twistBeaten(params.dayKey), 1),
          redis.hIncrBy(REDIS_KEYS.profile(params.userId), 'bossesBeaten', 1),
          redis.hSet(REDIS_KEYS.profile(params.userId), {
            bossBadges: JSON.stringify(updatedBadges),
          }),
        ]);
        await redis.expire(REDIS_KEYS.twistBeaten(params.dayKey), BOARD_CONFIG.dailyKeyTtlSec);
      }
    }
  }

  const [rankZero, totalPlayers, beatenRaw, finalProfile] = await Promise.all([
    redis.zRank(lbKey, params.userId),
    redis.zCard(lbKey),
    redis.get(REDIS_KEYS.twistBeaten(params.dayKey)),
    getProfile(params.userId, nowMs),
  ]);

  const beatenByCount = beatenRaw ? Number.parseInt(beatenRaw, 10) : 0;
  return {
    isOfficialFirstFinish,
    rank: rankZero !== undefined ? rankZero + 1 : null,
    totalPlayers,
    twistStreak: finalProfile?.twistStreak ?? 0,
    bestTwistStreak: finalProfile?.bestTwistStreak ?? 0,
    beatenByCount: Number.isFinite(beatenByCount) ? beatenByCount : 0,
  };
}

export type StoredTrollToken = {
  raceId: string;
  userId: string;
  dayKey: string;
  sequence: string[];
  pranks: TrollPrankSpec[];
  isKeyboardDay: boolean;
  gremlinTargetMs: number;
  limitMs: number;
  issuedAtMs: number;
  isPractice: boolean;
  used: boolean;
};

export async function getTrollGremlinTargetForDay(dayKey: string): Promise<number> {
  const pranks = getDailyTrollPranks(dayKey);
  const raw = await redis.get(REDIS_KEYS.trollTimes(dayKey));
  if (!raw) return computeGremlinTargetMs(pranks, [], dayKey);
  try {
    const parsed = JSON.parse(raw) as number[];
    return computeGremlinTargetMs(pranks, Array.isArray(parsed) ? parsed : [], dayKey);
  } catch {
    return computeGremlinTargetMs(pranks, [], dayKey);
  }
}

export async function getTrollStatus(
  userId: string | null,
  dayKey: string
): Promise<TrollStatus> {
  const pranks = getDailyTrollPranks(dayKey);
  const isKeyboardDay = isTrollKeyboardDay(dayKey);
  const difficulty = getTrollWeekdayDifficulty(dayKey);
  const [totalPlayers, beatenRaw, gremlinTargetMs, doneRaw, rankZero, profile] = await Promise.all([
    redis.zCard(REDIS_KEYS.lbTroll(dayKey)),
    redis.get(REDIS_KEYS.trollBeaten(dayKey)),
    getTrollGremlinTargetForDay(dayKey),
    userId ? redis.get(REDIS_KEYS.trollDone(dayKey, userId)) : Promise.resolve(undefined),
    userId ? redis.zRank(REDIS_KEYS.lbTroll(dayKey), userId) : Promise.resolve(undefined),
    userId ? getProfile(userId) : Promise.resolve(null),
  ]);

  const beatenByCount = beatenRaw ? Number.parseInt(beatenRaw, 10) : 0;
  const parsed = doneRaw
    ? (() => {
        try {
          return JSON.parse(doneRaw) as {
            officialTimeMs?: number | null;
            beatGremlin?: boolean;
          };
        } catch {
          return null;
        }
      })()
    : null;

  return {
    dayKey,
    isKeyboardDay,
    difficultyLabel: difficulty.label,
    limitMs: TROLL_LIMIT_MS,
    gremlinTargetMs,
    pranks,
    completed: Boolean(parsed),
    officialTimeMs: parsed?.officialTimeMs ?? null,
    rank: parsed && rankZero !== undefined ? rankZero + 1 : null,
    totalPlayers,
    beatGremlin: Boolean(parsed?.beatGremlin),
    beatenByCount: Number.isFinite(beatenByCount) ? beatenByCount : 0,
    trollStreak: profile?.trollStreak ?? 0,
    bestTrollStreak: profile?.bestTrollStreak ?? 0,
  };
}

export async function issueTrollRaceToken(params: {
  userId: string;
  dayKey: string;
  sequence: string[];
  pranks: TrollPrankSpec[];
  isKeyboardDay: boolean;
  gremlinTargetMs: number;
  limitMs: number;
  issuedAtMs: number;
  isPractice: boolean;
}): Promise<StoredTrollToken> {
  const raceId = createRandomId('troll');
  const token: StoredTrollToken = {
    raceId,
    userId: params.userId,
    dayKey: params.dayKey,
    sequence: params.sequence,
    pranks: params.pranks,
    isKeyboardDay: params.isKeyboardDay,
    gremlinTargetMs: params.gremlinTargetMs,
    limitMs: params.limitMs,
    issuedAtMs: params.issuedAtMs,
    isPractice: params.isPractice,
    used: false,
  };
  await redis.set(REDIS_KEYS.trollRace(raceId), JSON.stringify(token), {
    expiration: new Date(Date.now() + ANTI_CHEAT_CONFIG.raceTokenTtlSec * 1000),
  });
  return token;
}

export async function consumeTrollRaceToken(
  raceId: string,
  userId: string
): Promise<StoredTrollToken | null> {
  if (!/^troll_[a-z0-9]+_[a-f0-9]{12}$/i.test(raceId)) return null;
  const key = REDIS_KEYS.trollRace(raceId);
  if (typeof redis.watch === 'function') {
    for (let attempt = 0; attempt < 3; attempt++) {
      const txn = await redis.watch(key);
      const raw = await redis.get(key);
      if (!raw) {
        await txn.unwatch();
        return null;
      }
      let parsed: StoredTrollToken;
      try {
        parsed = JSON.parse(raw) as StoredTrollToken;
      } catch {
        await txn.unwatch();
        return null;
      }
      if (parsed.used || parsed.userId !== userId) {
        await txn.unwatch();
        return null;
      }
      await txn.multi();
      await txn.set(key, JSON.stringify({ ...parsed, used: true }), {
        expiration: new Date(Date.now() + 60_000),
      });
      const res = await txn.exec();
      if (res) return parsed;
    }
    return null;
  }

  const raw = await redis.get(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredTrollToken;
    if (parsed.used || parsed.userId !== userId) return null;
    const won = await tryAcquireAtomicLock(`${key}:used`, 120);
    if (!won) return null;
    await redis.set(key, JSON.stringify({ ...parsed, used: true }), {
      expiration: new Date(Date.now() + 60_000),
    });
    return parsed;
  } catch {
    return null;
  }
}

export async function peekUnusedRaceTokenByKey<T extends { userId: string; used?: boolean }>(
  key: string,
  userId: string
): Promise<T | null> {
  const raw = await redis.get(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as T;
    if (parsed.used || parsed.userId !== userId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function recordTrollDailyFinish(params: {
  userId: string;
  dayKey: string;
  yesterdayKey: string;
  timeMs: number | null;
  passed: boolean;
  beatGremlin: boolean;
  nowMs?: number | undefined;
}): Promise<{
  isOfficialFirstFinish: boolean;
  rank: number | null;
  totalPlayers: number;
  trollStreak: number;
  bestTrollStreak: number;
  beatenByCount: number;
  badgeNewlyUnlocked: boolean;
}> {
  const nowMs = params.nowMs ?? Date.now();
  const doneKey = REDIS_KEYS.trollDone(params.dayKey, params.userId);
  const existingDone = await redis.get(doneKey);
  const lbKey = REDIS_KEYS.lbTroll(params.dayKey);

  let isOfficialFirstFinish = false;

  if (!existingDone && params.passed && params.timeMs !== null) {
    const wonFirstLock = await tryAcquireAtomicLock(
      `${doneKey}:lock`,
      BOARD_CONFIG.dailyKeyTtlSec
    );
    if (wonFirstLock) {
      isOfficialFirstFinish = true;
      await Promise.all([
        redis.set(
          doneKey,
          JSON.stringify({
            officialTimeMs: params.timeMs,
            beatGremlin: params.beatGremlin,
          }),
          { expiration: new Date(nowMs + BOARD_CONFIG.dailyKeyTtlSec * 1000) }
        ),
        redis.zAdd(lbKey, {
          member: params.userId,
          score: buildTieBreakScore(params.timeMs, nowMs),
        }),
        redis.expire(lbKey, BOARD_CONFIG.dailyKeyTtlSec),
      ]);

      const timesRaw = await redis.get(REDIS_KEYS.trollTimes(params.dayKey));
      let prevTimes: number[] = [];
      if (timesRaw) {
        try {
          const parsed: unknown = JSON.parse(timesRaw);
          if (Array.isArray(parsed)) {
            prevTimes = parsed.filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
          }
        } catch {
          prevTimes = [];
        }
      }
      const nextTimes = [...prevTimes, params.timeMs].slice(-100);
      await redis.set(REDIS_KEYS.trollTimes(params.dayKey), JSON.stringify(nextTimes), {
        expiration: new Date(nowMs + BOARD_CONFIG.dailyKeyTtlSec * 1000),
      });

      const profRaw = await redis.hGetAll(REDIS_KEYS.profile(params.userId));
      const prevStreak = parseIntOrDefault(profRaw['trollStreak'], 0);
      const prevBest = parseIntOrDefault(profRaw['bestTrollStreak'], 0);
      const lastDay = profRaw['lastTrollStreakDay'] ? profRaw['lastTrollStreakDay'] : null;
      const streakOut = advanceDailyStreak(
        {
          streak: prevStreak,
          bestStreak: prevBest,
          lastStreakDay: lastDay,
        },
        params.dayKey,
        params.yesterdayKey
      );
      await redis.hSet(REDIS_KEYS.profile(params.userId), {
        trollStreak: String(streakOut.streak),
        bestTrollStreak: String(streakOut.bestStreak),
        lastTrollStreakDay: streakOut.lastStreakDay ?? params.dayKey,
      });
    }
  }

  let badgeNewlyUnlocked = false;
  if (params.beatGremlin) {
    const wonSlainCredit = await tryAcquireAtomicLock(
      `troll:slainCredit:${params.dayKey}:${params.userId}`,
      BOARD_CONFIG.dailyKeyTtlSec
    );
    if (wonSlainCredit) {
      const prof = await getProfile(params.userId, nowMs);
      if (prof && !prof.gremlinBadgeUnlocked) {
        badgeNewlyUnlocked = true;
      }
      await Promise.all([
        redis.incrBy(REDIS_KEYS.trollBeaten(params.dayKey), 1),
        redis.hIncrBy(REDIS_KEYS.profile(params.userId), 'gremlinsSlain', 1),
        redis.hSet(REDIS_KEYS.profile(params.userId), { gremlinBadgeUnlocked: '1' }),
      ]);
      await redis.expire(REDIS_KEYS.trollBeaten(params.dayKey), BOARD_CONFIG.dailyKeyTtlSec);
    }
  }

  const [rankZero, totalPlayers, beatenRaw, finalProfile] = await Promise.all([
    redis.zRank(lbKey, params.userId),
    redis.zCard(lbKey),
    redis.get(REDIS_KEYS.trollBeaten(params.dayKey)),
    getProfile(params.userId, nowMs),
  ]);

  const beatenByCount = beatenRaw ? Number.parseInt(beatenRaw, 10) : 0;
  return {
    isOfficialFirstFinish,
    rank: rankZero !== undefined ? rankZero + 1 : null,
    totalPlayers,
    trollStreak: finalProfile?.trollStreak ?? 0,
    bestTrollStreak: finalProfile?.bestTrollStreak ?? 0,
    beatenByCount: Number.isFinite(beatenByCount) ? beatenByCount : 0,
    badgeNewlyUnlocked,
  };
}

export async function getVoiceSessionState(
  userId: string | null,
  dayKey: string,
  ruleIds: readonly string[] = []
): Promise<VoiceSessionState> {
  const announcer = getDailyAnnouncerForDay(dayKey);
  const announcerId =
    announcer.id === 'aura9' || announcer.id === 'gremlin' || announcer.id === 'friend'
      ? 'kai'
      : announcer.id;

  const uniqueRuleIds = [...new Set(ruleIds.filter(Boolean))];
  if (!userId) {
    const seenExplainersToday: Record<string, boolean> = {};
    for (const rid of uniqueRuleIds) seenExplainersToday[rid] = false;
    const seenFeatureExplainers: Record<string, boolean> = {};
    for (const fid of FEATURE_EXPLAINER_IDS) seenFeatureExplainers[fid] = false;
    return {
      announcerId,
      announcerName: announcer.name,
      announcerArchetype: announcer.archetype,
      welcomeSeen: false,
      seenExplainersToday,
      seenFeatureExplainers,
    };
  }

  const [welcomeRaw, seenRaws, featureRaws] = await Promise.all([
    redis.get(REDIS_KEYS.voiceWelcomeSeen(userId)),
    Promise.all(
      uniqueRuleIds.map((rid) => redis.get(REDIS_KEYS.voiceExplainerSeen(dayKey, userId, rid)))
    ),
    Promise.all(
      FEATURE_EXPLAINER_IDS.map((fid) =>
        redis.get(REDIS_KEYS.voiceFeatureExplainerSeen(userId, fid))
      )
    ),
  ]);

  const seenExplainersToday: Record<string, boolean> = {};
  uniqueRuleIds.forEach((rid, idx) => {
    seenExplainersToday[rid] = Boolean(seenRaws[idx]);
  });

  const seenFeatureExplainers: Record<string, boolean> = {};
  FEATURE_EXPLAINER_IDS.forEach((fid, idx) => {
    seenFeatureExplainers[fid] = Boolean(featureRaws[idx]);
  });

  return {
    announcerId,
    announcerName: announcer.name,
    announcerArchetype: announcer.archetype,
    welcomeSeen: Boolean(welcomeRaw),
    seenExplainersToday,
    seenFeatureExplainers,
  };
}

export async function markVoiceWelcomeSeen(userId: string): Promise<void> {
  await redis.set(REDIS_KEYS.voiceWelcomeSeen(userId), '1');
}

export async function markVoiceExplainerSeen(
  userId: string,
  dayKey: string,
  ruleId: string
): Promise<void> {
  await redis.set(REDIS_KEYS.voiceExplainerSeen(dayKey, userId, ruleId), '1', {
    expiration: new Date(Date.now() + BOARD_CONFIG.dailyKeyTtlSec * 1000),
  });
}

export async function markVoiceFeatureExplainerSeen(
  userId: string,
  featureId: string
): Promise<void> {
  await redis.set(REDIS_KEYS.voiceFeatureExplainerSeen(userId, featureId), '1');
}
