import { context, reddit, redis } from '@devvit/web/server';
import {
  ANTI_CHEAT_CONFIG,
  BOARD_CONFIG,
  GAME_CONFIG,
  LIVE_MATCH_CONFIG,
} from '../../shared/config';
import { formatMs } from '../../shared/typingEngine';
import {
  advanceDailyStreak,
  computePercentileFaster,
  decodeWinStreakBoardScore,
} from '../../shared/scoring';
import type {
  BoardTabId,
  DuelDailyStatus,
  FlaggedRunRecord,
  LeaderboardResponse,
  LeaderboardRow,
  PlayerProfile,
  QueueType,
  SoloStatus,
} from '../../shared/types';

export const REDIS_KEYS = {
  profile: (userId: string) => `profile:${userId}`,
  lbSolo: (dayKey: string) => `lb:solo:${dayKey}`,
  soloDone: (dayKey: string, userId: string) => `solo:done:${dayKey}:${userId}`,
  lbDuel: (dayKey: string) => `lb:duel:${dayKey}`,
  duelDone: (dayKey: string, userId: string) => `duel:done:${dayKey}:${userId}`,
  duelStreak: (dayKey: string, userId: string) => `duel:streak:${dayKey}:${userId}`,
  winsDay: (dayKey: string) => `wins:day:${dayKey}`,
  winsMonth: (monthKey: string) => `wins:month:${monthKey}`,
  lbRating: 'lb:rating',
  lbSprint: 'lb:sprint',
  dailyPost: (dayKey: string) => `daily:${dayKey}:postId`,
  postDay: (postId: string) => `post:${postId}:dayKey`,
  champions: (dayKey: string) => `daily:champions:${dayKey}`,
  appFlair: (userId: string) => `flair:appSet:${userId}`,
  race: (raceId: string) => `race:${raceId}`,
  rateStart: (userId: string, bucket: number) => `ratelimit:starts:${userId}:${bucket}`,
  queue: (queue: QueueType, dayKey: string) =>
    queue === 'ranked' ? 'queue:ranked' : `queue:duel:${dayKey}`,
  queueMeta: (userId: string) => `queue:meta:${userId}`,
  userMatch: (userId: string) => `user:match:${userId}`,
  match: (matchId: string) => `match:${matchId}`,
  room: (code: string) => `room:${code.toUpperCase()}`,
  shareLock: (dayKey: string, kind: 'solo-daily' | 'duel-daily', userId: string) =>
    `share:${dayKey}:${kind}:${userId}`,
  flaggedIds: 'flagged:runs:ids',
  flaggedRun: (id: string) => `flagged:run:${id}`,
};

export function createRandomId(prefix: string): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${Date.now().toString(36)}_${hex}`;
}

/**
 * Adds a tiny monotonic tiebreaker fraction so equal scores sort by earliest submission.
 * Note: Math.floor(score) always recovers the exact integer ms / composite score.
 */
export function buildTieBreakScore(rawIntScore: number, nowMs: number = Date.now()): number {
  const epochOrigin = 1_790_000_000_000;
  const clamped = Math.max(0, nowMs - epochOrigin);
  const scale = rawIntScore >= BOARD_CONFIG.winStreakLateOffset ? 1e12 : 1e11;
  const fraction = Math.min(0.99, Math.max(0.000001, clamped / scale));
  return Math.floor(rawIntScore) + fraction;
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

export async function getProfile(userId: string): Promise<PlayerProfile | null> {
  const raw = await redis.hGetAll(REDIS_KEYS.profile(userId));
  if (!raw || Object.keys(raw).length === 0) {
    return null;
  }

  const sprintRaw = raw['sprintPbMs'];
  const sprintParsed = sprintRaw ? Number.parseInt(sprintRaw, 10) : Number.NaN;

  return {
    userId,
    username: raw['username'] ?? 'Player',
    snoovatarUrl: raw['snoovatarUrl'] ? raw['snoovatarUrl'] : null,
    rating: parseIntOrDefault(raw['rating'], GAME_CONFIG.defaultElo),
    rankedWins: parseIntOrDefault(raw['rankedWins'], 0),
    rankedLosses: parseIntOrDefault(raw['rankedLosses'], 0),
    sprintPbMs: Number.isFinite(sprintParsed) && sprintParsed > 0 ? sprintParsed : null,
    recentTimes: parseRecentTimes(raw['recentTimes']),
    streak: parseIntOrDefault(raw['streak'], 0),
    bestStreak: parseIntOrDefault(raw['bestStreak'], 0),
    lastStreakDay: raw['lastStreakDay'] ? raw['lastStreakDay'] : null,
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
    const profile: PlayerProfile = {
      userId: params.userId,
      username: params.username,
      snoovatarUrl: params.snoovatarUrl,
      rating: GAME_CONFIG.defaultElo,
      rankedWins: 0,
      rankedLosses: 0,
      sprintPbMs: null,
      recentTimes: [],
      streak: 0,
      bestStreak: 0,
      lastStreakDay: null,
      createdAt: nowMs,
    };

    await redis.hSet(REDIS_KEYS.profile(params.userId), {
      username: profile.username,
      snoovatarUrl: profile.snoovatarUrl ?? '',
      snoovatarFetchedAt: String(nowMs),
      rating: String(profile.rating),
      rankedWins: '0',
      rankedLosses: '0',
      sprintPbMs: '',
      recentTimes: '[]',
      streak: '0',
      bestStreak: '0',
      lastStreakDay: '',
      createdAt: String(nowMs),
    });

    await redis.zAdd(REDIS_KEYS.lbRating, { member: params.userId, score: profile.rating });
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

  return existing;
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
  won: boolean
): Promise<PlayerProfile | null> {
  const profile = await getProfile(userId);
  if (!profile) return null;
  const clamped = Math.max(100, Math.round(newRating));
  const rankedWins = profile.rankedWins + (won ? 1 : 0);
  const rankedLosses = profile.rankedLosses + (won ? 0 : 1);

  await redis.hSet(REDIS_KEYS.profile(userId), {
    rating: String(clamped),
    rankedWins: String(rankedWins),
    rankedLosses: String(rankedLosses),
  });
  await redis.zAdd(REDIS_KEYS.lbRating, { member: userId, score: clamped });

  return {
    ...profile,
    rating: clamped,
    rankedWins,
    rankedLosses,
  };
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
}): Promise<{ rank: number | null; totalPlayers: number }> {
  const doneKey = REDIS_KEYS.soloDone(params.dayKey, params.userId);
  const boardKey = REDIS_KEYS.lbSolo(params.dayKey);

  await redis.set(
    doneKey,
    JSON.stringify({
      officialTimeMs: params.timeMs,
      passed: true,
      unverified: params.unverified,
      createdAt: params.nowMs ?? Date.now(),
    }),
    { expiration: new Date(Date.now() + BOARD_CONFIG.dailyKeyTtlSec * 1000) }
  );

  if (!params.unverified) {
    const score = buildTieBreakScore(params.timeMs, params.nowMs);
    await redis.zAdd(boardKey, { member: params.userId, score });
    await redis.expire(boardKey, BOARD_CONFIG.dailyKeyTtlSec);
  }

  const [rankZero, total] = await Promise.all([
    redis.zRank(boardKey, params.userId),
    redis.zCard(boardKey),
  ]);

  return {
    rank: rankZero !== undefined ? rankZero + 1 : null,
    totalPlayers: total,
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
}): Promise<{ rank: number | null; totalPlayers: number; percentileFaster: number | null }> {
  const doneKey = REDIS_KEYS.duelDone(params.dayKey, params.userId);
  const boardKey = REDIS_KEYS.lbDuel(params.dayKey);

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

  const [rankZero, total] = await Promise.all([
    redis.zRank(boardKey, params.userId),
    redis.zCard(boardKey),
  ]);

  const rank = rankZero !== undefined ? rankZero + 1 : null;
  const percentileFaster = rank !== null ? computePercentileFaster(rank, total) : null;
  return { rank, totalPlayers: total, percentileFaster };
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
  nowMs: number = Date.now()
): Promise<{ isNewPb: boolean; pbMs: number | null }> {
  const profile = await getProfile(userId);
  if (unverified) {
    return { isNewPb: false, pbMs: profile?.sprintPbMs ?? null };
  }

  const currentPb = profile?.sprintPbMs ?? null;
  if (currentPb !== null && timeMs >= currentPb) {
    return { isNewPb: false, pbMs: currentPb };
  }

  await redis.hSet(REDIS_KEYS.profile(userId), {
    sprintPbMs: String(timeMs),
  });
  await redis.zAdd(REDIS_KEYS.lbSprint, {
    member: userId,
    score: buildTieBreakScore(timeMs, nowMs),
  });

  return { isNewPb: true, pbMs: timeMs };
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
  monthKey: string
): { key: string; reverse: boolean } {
  switch (tab) {
    case 'today-solo':
      return { key: REDIS_KEYS.lbSolo(dayKey), reverse: false };
    case 'today-1v1':
      return { key: REDIS_KEYS.lbDuel(dayKey), reverse: false };
    case 'wins-today':
      return { key: REDIS_KEYS.winsDay(dayKey), reverse: true };
    case 'wins-month':
      return { key: REDIS_KEYS.winsMonth(monthKey), reverse: true };
    case 'ranked':
      return { key: REDIS_KEYS.lbRating, reverse: true };
    case 'sprint':
      return { key: REDIS_KEYS.lbSprint, reverse: false };
  }
}

function formatBoardValue(tab: BoardTabId, rawScore: number): string {
  const intScore = Math.floor(rawScore);
  if (tab === 'today-solo' || tab === 'sprint') {
    return formatMs(intScore);
  }
  if (tab === 'today-1v1') {
    if (intScore >= BOARD_CONFIG.winStreakLateOffset / 2) {
      const decoded = decodeWinStreakBoardScore(intScore);
      return `${decoded.clean ? 'Clean' : 'Streak'} · ${formatMs(decoded.sumMs)}`;
    }
    return formatMs(intScore);
  }
  if (tab === 'wins-today' || tab === 'wins-month') {
    return `${intScore} win${intScore === 1 ? '' : 's'}`;
  }
  return `${intScore} Elo`;
}

export async function fetchBoard(
  tab: BoardTabId,
  currentUserId: string | null,
  dayKey: string,
  monthKey: string
): Promise<LeaderboardResponse> {
  const cfg = getBoardConfig(tab, dayKey, monthKey);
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
      score: Math.floor(entry.score),
      displayValue: formatBoardValue(tab, entry.score),
      rating: p?.rating ?? GAME_CONFIG.defaultElo,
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
        score: Math.floor(rawScore),
        displayValue: formatBoardValue(tab, rawScore),
        rating: p?.rating ?? GAME_CONFIG.defaultElo,
        isCurrentUser: true,
      };
    }
  }

  return {
    tab,
    dayKey,
    monthKey,
    rows,
    totalPlayers,
    currentUserRow,
  };
}

export async function fetchAllBoards(
  currentUserId: string | null,
  dayKey: string,
  monthKey: string
): Promise<Record<BoardTabId, LeaderboardResponse>> {
  const [todaySolo, today1v1, winsToday, winsMonth, ranked, sprint] = await Promise.all([
    fetchBoard('today-solo', currentUserId, dayKey, monthKey),
    fetchBoard('today-1v1', currentUserId, dayKey, monthKey),
    fetchBoard('wins-today', currentUserId, dayKey, monthKey),
    fetchBoard('wins-month', currentUserId, dayKey, monthKey),
    fetchBoard('ranked', currentUserId, dayKey, monthKey),
    fetchBoard('sprint', currentUserId, dayKey, monthKey),
  ]);

  return {
    'today-solo': todaySolo,
    'today-1v1': today1v1,
    'wins-today': winsToday,
    'wins-month': winsMonth,
    ranked,
    sprint,
  };
}

export type StoredRaceToken = {
  raceId: string;
  userId: string;
  mode: 'solo-daily' | 'sprint';
  dayKey: string;
  sequence: string[];
  serverStartAt: number;
  limitMs: number | null;
  runs: number;
  isPractice: boolean;
  challengeName: string;
  used: boolean;
};

export async function issueRaceToken(params: {
  userId: string;
  mode: 'solo-daily' | 'sprint';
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
  const serverStartAt = nowMs + LIVE_MATCH_CONFIG.countdownMs;
  const token: StoredRaceToken = {
    raceId,
    userId: params.userId,
    mode: params.mode,
    dayKey: params.dayKey,
    sequence: params.sequence,
    serverStartAt,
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

/**
 * Atomically verifies and consumes a single-use raceId using Redis WATCH/MULTI/EXEC.
 */
export async function consumeRaceToken(
  raceId: string,
  userId: string
): Promise<StoredRaceToken | null> {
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

    const markedUsed: StoredRaceToken = { ...parsed, used: true };
    await txn.multi();
    await txn.set(key, JSON.stringify(markedUsed), {
      expiration: new Date(Date.now() + 60_000),
    });
    const result = await txn.exec();
    if (result) {
      return parsed;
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
