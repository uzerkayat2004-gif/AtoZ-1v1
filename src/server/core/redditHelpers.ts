import { context, reddit, redis } from '@devvit/web/server';
import { isT3 } from '@devvit/shared-types/tid.js';
import { BOARD_CONFIG } from '../../shared/config';
import { canReceiveCupChampionRewards } from '../../shared/cup';
import { formatMs } from '../../shared/typingEngine';
import { REDIS_KEYS, getOrCreateProfile, getProfile } from './redisStore';

export type ResolvedRedditPlayer = {
  userId: string;
  username: string;
  snoovatarUrl: string | null;
};

/**
 * Resolves the signed-in Reddit player and caches their snoovatar URL in Redis for 24h.
 * Returns null cleanly when the viewer is logged out.
 */
export async function resolveCurrentRedditPlayer(): Promise<ResolvedRedditPlayer | null> {
  const userId = context.userId;
  if (!userId) {
    return null;
  }

  let username: string | undefined;
  try {
    username = await reddit.getCurrentUsername();
  } catch {
    username = context.username;
  }

  if (!username) {
    return null;
  }

  const rawProfile = await redis.hGetAll(REDIS_KEYS.profile(userId));
  const fetchedAtRaw = rawProfile['snoovatarFetchedAt'];
  const fetchedAt = fetchedAtRaw ? Number.parseInt(fetchedAtRaw, 10) : 0;

  let snoovatarUrl: string | null = rawProfile['snoovatarUrl']
    ? rawProfile['snoovatarUrl']
    : null;

  const emptyRetryTtlMs = 60 * 1000;
  const populatedTtlMs = BOARD_CONFIG.snoovatarCacheTtlSec * 1000;
  const cacheFresh =
    fetchedAt > 0 &&
    Date.now() - fetchedAt < (snoovatarUrl ? populatedTtlMs : emptyRetryTtlMs);

  const contextSnoovatar =
    typeof context.snoovatar === 'string' && context.snoovatar.trim().length > 0
      ? context.snoovatar.trim()
      : null;

  let shouldRefreshCache = false;

  if (contextSnoovatar) {
    if (contextSnoovatar !== snoovatarUrl) {
      snoovatarUrl = contextSnoovatar;
      shouldRefreshCache = true;
    }
  } else if (!cacheFresh) {
    let lookupCompleted = false;
    let resolvedUrl: string | null = null;
    try {
      const byName = await reddit.getSnoovatarUrl(username);
      lookupCompleted = true;
      if (byName && byName.trim().length > 0) {
        resolvedUrl = byName.trim();
      } else {
        const user = await reddit.getCurrentUser();
        const fetched = user ? await user.getSnoovatarUrl() : undefined;
        if (fetched && fetched.trim().length > 0) {
          resolvedUrl = fetched.trim();
        }
      }
    } catch {
      // Keep existing or retry on next request
    }
    if (lookupCompleted) {
      snoovatarUrl = resolvedUrl;
      shouldRefreshCache = true;
    }
  }

  const profile = await getOrCreateProfile({
    userId,
    username,
    snoovatarUrl,
    refreshSnoovatarCache: shouldRefreshCache,
  });

  return {
    userId: profile.userId,
    username: profile.username,
    snoovatarUrl: profile.snoovatarUrl,
  };
}

async function safelyGetSubredditFlairText(
  subredditName: string,
  username: string
): Promise<string | null> {
  try {
    const user = await reddit.getUserByUsername(username);
    if (!user) return null;
    const flair = await user.getUserFlairBySubreddit(subredditName);
    const text = flair?.flairText?.trim();
    return text && text.length > 0 ? text : null;
  } catch {
    return null;
  }
}

async function safelySetOrClearAppFlair(params: {
  subredditName: string;
  userId: string;
  username: string;
  targetText: string | null;
}): Promise<void> {
  const { subredditName, userId, username, targetText } = params;
  try {
    const [currentSubFlair, trackedAppFlair] = await Promise.all([
      safelyGetSubredditFlairText(subredditName, username),
      redis.get(REDIS_KEYS.appFlair(userId)),
    ]);

    // Never overwrite flair the player set themselves!
    if (currentSubFlair && currentSubFlair !== trackedAppFlair) {
      return;
    }

    if (!targetText) {
      if (currentSubFlair && trackedAppFlair && currentSubFlair === trackedAppFlair) {
        await reddit.removeUserFlair(subredditName, username);
        await redis.del(REDIS_KEYS.appFlair(userId));
      }
      return;
    }

    if (currentSubFlair === targetText && trackedAppFlair === targetText) {
      return;
    }

    await reddit.setUserFlair({
      subredditName,
      username,
      text: targetText,
      backgroundColor: targetText.startsWith('🏆') ? '#EBA87B' : '#1E1D1B',
      textColor: targetText.startsWith('🏆') ? 'dark' : 'light',
    });
    await redis.set(REDIS_KEYS.appFlair(userId), targetText);
  } catch {
    // Flair calls must never interrupt gameplay
  }
}

async function addChampionForDay(dayKey: string, userId: string): Promise<void> {
  try {
    const key = REDIS_KEYS.champions(dayKey);
    const raw = await redis.get(key);
    const list: string[] = raw ? (JSON.parse(raw) as string[]) : [];
    if (!list.includes(userId)) {
      list.push(userId);
      await redis.set(key, JSON.stringify(list), {
        expiration: new Date(Date.now() + BOARD_CONFIG.dailyKeyTtlSec * 1000),
      });
    }
  } catch {
    // Non-critical
  }
}

/**
 * Updates user flair after finishing a daily challenge:
 * - "🏆 Today's #1" if ranked #1 on either daily board
 * - Otherwise "🔥 <n>-day streak" if streak >= 3
 * - Never overwrites user-authored flair
 */
export async function updateFlairAfterDailyCompletion(params: {
  userId: string;
  username: string;
  dayKey: string;
  streak: number;
}): Promise<void> {
  const subredditName = context.subredditName;
  if (!subredditName) return;

  try {
    const [topSolo, topDuel] = await Promise.all([
      redis.zRange(REDIS_KEYS.lbSolo(params.dayKey), 0, 0, { by: 'rank' }),
      redis.zRange(REDIS_KEYS.lbDuel(params.dayKey), 0, 0, { by: 'rank' }),
    ]);

    const isChampion =
      topSolo[0]?.member === params.userId || topDuel[0]?.member === params.userId;

    if (isChampion) {
      await addChampionForDay(params.dayKey, params.userId);
      await safelySetOrClearAppFlair({
        subredditName,
        userId: params.userId,
        username: params.username,
        targetText: "🏆 Today's #1",
      });
      return;
    }

    if (params.streak >= BOARD_CONFIG.flairMinStreak) {
      await safelySetOrClearAppFlair({
        subredditName,
        userId: params.userId,
        username: params.username,
        targetText: `🔥 ${params.streak}-day streak`,
      });
    }
  } catch {
    // Non-critical
  }
}

/**
 * Clears "🏆 Today's #1" flair from yesterday's champions at UTC daily reset,
 * preserving or downgrading to their active streak flair when applicable.
 */
export async function clearChampionsFlairForDay(yesterdayKey: string): Promise<void> {
  const subredditName = context.subredditName;
  if (!subredditName) return;

  try {
    const raw = await redis.get(REDIS_KEYS.champions(yesterdayKey));
    if (!raw) return;
    const championIds = JSON.parse(raw) as string[];
    if (!Array.isArray(championIds)) return;

    for (const userId of championIds) {
      const tracked = await redis.get(REDIS_KEYS.appFlair(userId));
      if (tracked !== "🏆 Today's #1") continue;
      const profile = await getProfile(userId);
      if (!profile) continue;

      const fallbackFlair =
        profile.streak >= BOARD_CONFIG.flairMinStreak
          ? `🔥 ${profile.streak}-day streak`
          : null;

      await safelySetOrClearAppFlair({
        subredditName,
        userId,
        username: profile.username,
        targetText: fallbackFlair,
      });
    }
  } catch {
    // Non-critical
  }
}

export async function submitDailyShareComment(params: {
  postId: string;
  username: string;
  postNumber?: number | undefined;
  challengeName: string;
  timeMs: number;
  rank: number | null;
  streak: number;
  allowRunAsUser: boolean;
}): Promise<{ postedAs: 'USER' | 'APP'; commentText: string }> {
  const rankPart = params.rank !== null ? `, #${params.rank} today` : '';
  const streakPart = params.streak > 0 ? `, 🔥 ${params.streak}-day streak` : '';
  const dayLabel = params.postNumber ? `AtoZ Day ${params.postNumber}` : 'AtoZ Daily';
  const core = `⚡ ${dayLabel}, ${params.challengeName}: ${formatMs(params.timeMs)}${rankPart}${streakPart}`;
  const candidateId = params.postId.startsWith('t3_') ? params.postId : `t3_${params.postId}`;
  if (!isT3(candidateId)) {
    throw new Error(`Invalid target postId: ${params.postId}`);
  }

  if (params.allowRunAsUser) {
    try {
      await reddit.submitComment({
        id: candidateId,
        text: core,
        runAs: 'USER',
      });
      return { postedAs: 'USER', commentText: core };
    } catch {
      // Fall back to app account cleanly
    }
  }

  const appText = `u/${params.username} finished ${core}`;
  await reddit.submitComment({
    id: candidateId,
    text: appText,
    runAs: 'APP',
  });
  return { postedAs: 'APP', commentText: appText };
}

/**
 * Awards 24h "🏆 Cup Champ" flair exclusively to a human Cup Champion.
 * Never grants flair to a bot and safely skips if subreddit flair permission is absent.
 */
export async function awardCupChampionFlair(params: {
  userId: string;
  username: string;
  isBot: boolean;
}): Promise<boolean> {
  if (!canReceiveCupChampionRewards({ isBot: params.isBot })) {
    return false;
  }
  const subredditName = context.subredditName;
  if (!subredditName) return false;
  const profile = await getProfile(params.userId);
  if (profile?.showRankFlair === false) {
    return false;
  }

  try {
    await reddit.setUserFlair({
      subredditName,
      username: params.username,
      text: '🏆 Cup Champ',
      backgroundColor: '#F59E0B',
      textColor: 'dark',
    });
    await redis.set(REDIS_KEYS.appFlair(params.userId), '🏆 Cup Champ', {
      expiration: new Date(Date.now() + 86_400_000),
    });
    return true;
  } catch (err) {
    console.warn(`[flair] Skipping Cup Champ flair for u/${params.username}:`, err);
    return false;
  }
}
