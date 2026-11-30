import { context, reddit, redis } from '@devvit/web/server';
import { isT3 } from '@devvit/shared-types/tid.js';
import {
  buildWordleEmojiGrid,
  formatChallengeSuggestionComment,
  formatWordleResultComment,
  parseAndValidateChallengeComment,
  type CommunityChallengeSpec,
  type SuggestedChallengeRule,
} from '../../shared/communityChallenge';
import { BOARD_CONFIG } from '../../shared/config';
import { canReceiveCupChampionRewards } from '../../shared/cup';
import { formatRankedUserFlair } from '../../shared/elo';
import { ALPHABET } from '../../shared/sequences';
import { formatMs } from '../../shared/typingEngine';
import type { KeyLogEntry } from '../../shared/types';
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
  timeMs: number | null;
  rank: number | null;
  streak: number;
  allowRunAsUser: boolean;
  sequence?: readonly string[] | undefined;
  keyLog?: readonly KeyLogEntry[] | undefined;
}): Promise<{ postedAs: 'USER' | 'APP' | 'CLIPBOARD'; commentText: string }> {
  const { gridString } = buildWordleEmojiGrid({
    sequence: params.sequence && params.sequence.length > 0 ? params.sequence : ALPHABET,
    keyLog: params.keyLog ?? [],
  });
  const dayNum = params.postNumber ?? 1;
  const core = formatWordleResultComment({
    postNumber: dayNum,
    challengeName: params.challengeName,
    timeMs: params.timeMs,
    rank: params.rank,
    streak: params.streak,
    gridString,
  });

  const candidateId = params.postId.startsWith('t3_') ? params.postId : `t3_${params.postId}`;
  if (!isT3(candidateId)) {
    return { postedAs: 'CLIPBOARD', commentText: core };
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

  const timeStr = params.timeMs !== null ? formatMs(params.timeMs) : 'DNF';
  const appText = `u/${params.username} finished in ${timeStr}\n\n${core}`;
  try {
    await reddit.submitComment({
      id: candidateId,
      text: appText,
      runAs: 'APP',
    });
    return { postedAs: 'APP', commentText: appText };
  } catch (err) {
    console.warn('[share] Reddit comment failed; falling back to clipboard copy:', err);
    return { postedAs: 'CLIPBOARD', commentText: core };
  }
}

export async function submitChallengeSuggestionComment(params: {
  postId: string;
  username: string;
  kind: 'solo' | 'duel';
  rule: SuggestedChallengeRule;
  limitSec: number;
  name?: string | undefined;
  allowRunAsUser: boolean;
}): Promise<{ postedAs: 'USER' | 'APP' | 'CLIPBOARD'; commentText: string }> {
  const command = formatChallengeSuggestionComment({
    kind: params.kind,
    rule: params.rule,
    limitSec: params.limitSec,
    name: params.name,
  });
  const candidateId = params.postId.startsWith('t3_') ? params.postId : `t3_${params.postId}`;
  if (!isT3(candidateId)) {
    return { postedAs: 'CLIPBOARD', commentText: command };
  }

  if (params.allowRunAsUser) {
    try {
      await reddit.submitComment({
        id: candidateId,
        text: command,
        runAs: 'USER',
      });
      return { postedAs: 'USER', commentText: command };
    } catch {
      // Fall back cleanly to APP account
    }
  }

  const appBody = `${command}\n\n*(Suggested by u/${params.username})*`;
  try {
    await reddit.submitComment({
      id: candidateId,
      text: appBody,
      runAs: 'APP',
    });
    return { postedAs: 'APP', commentText: command };
  } catch (err) {
    console.warn('[challenge] Comment post failed; returning text for clipboard:', err);
    return { postedAs: 'CLIPBOARD', commentText: command };
  }
}

export async function pickTopChallengeSuggestionFromPost(
  postId: string
): Promise<CommunityChallengeSpec | null> {
  const candidateId = postId.startsWith('t3_') ? postId : `t3_${postId}`;
  if (!isT3(candidateId)) return null;
  try {
    const comments = await reddit
      .getComments({
        postId: candidateId,
        sort: 'top',
        limit: 100,
        pageSize: 100,
      })
      .all();

    let best: CommunityChallengeSpec | null = null;
    for (const c of comments) {
      if (c.removed || c.spam) continue;
      const author = c.authorName?.trim();
      if (!author || author === '[deleted]' || author === 'AutoModerator') continue;
      // If posted via APP fallback with "Suggested by u/{name}", attribute the real suggester!
      const appAttr = /\*\(Suggested by u\/([a-zA-Z0-9_-]+)\)\*/.exec(c.body)?.[1];
      const realAuthor = appAttr ?? author;
      const parsed = parseAndValidateChallengeComment({
        body: c.body.split('\n')[0] ?? c.body,
        authorUsername: realAuthor,
        authorUserId: appAttr ? undefined : c.authorId,
        commentId: c.id,
        score: c.score,
      });
      if (!parsed.valid) continue;
      if (!best || parsed.spec.score > best.score) {
        best = parsed.spec;
      }
    }
    return best;
  } catch (err) {
    console.warn(`[challenge] Failed scanning comments on ${candidateId}:`, err);
    return null;
  }
}

/**
 * Syncs subreddit user flair ("💎 Diamond II · 🏆 3" or "🏆 Cup Champ · ...")
 * after ranked or Cup updates. Safely skips if app lacks flair permissions.
 */
export async function syncUserRankedAndCupFlair(userId: string): Promise<boolean> {
  const subredditName = context.subredditName;
  if (!subredditName) return false;
  const profile = await getProfile(userId);
  if (!profile) return false;

  if (profile.showRankFlair === false) {
    try {
      const tracked = await redis.get(REDIS_KEYS.appFlair(userId));
      if (tracked) {
        await reddit.removeUserFlair(subredditName, profile.username);
        await redis.del(REDIS_KEYS.appFlair(userId));
      }
    } catch (err) {
      console.warn(`[flair] Failed removing flair for u/${profile.username}:`, err);
    }
    return false;
  }

  const nowMs = Date.now();
  const isCupChamp = Boolean(profile.cupChampUntil && profile.cupChampUntil > nowMs);
  const flair = formatRankedUserFlair({
    rating: profile.rating,
    rankedGamesPlayed: profile.rankedWins + profile.rankedLosses,
    cupWins: profile.cupWins ?? 0,
    isCupChamp,
  });

  try {
    await reddit.setUserFlair({
      subredditName,
      username: profile.username,
      text: flair.text,
      backgroundColor: flair.backgroundColor,
      textColor: flair.textColor,
    });
    await redis.set(REDIS_KEYS.appFlair(userId), flair.text);
    return true;
  } catch (err) {
    console.warn(`[flair] Skipping user flair for u/${profile.username} (missing permission or error):`, err);
    return false;
  }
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
  return syncUserRankedAndCupFlair(params.userId);
}
