import { context, reddit, redis } from '@devvit/web/server';
import {
  getAtoZDayIndex,
  getDailyMetadataFromLockedSchedule,
  getUtcDayKey,
  getYesterdayDayKey,
} from '../../shared/calendar';
import {
  applyCommunityChallengeToMetadata,
  type CommunityChallengeSpec,
} from '../../shared/communityChallenge';
import { BOARD_CONFIG } from '../../shared/config';
import { formatCustomChallengeDisplayTitle } from '../../shared/customChallenge';
import { buildRedditPostPermalink } from '../../shared/shareLinks';
import { formatMs } from '../../shared/typingEngine';
import { isT3 } from '@devvit/shared-types/tid.js';
import type { CustomChallenge, DailyMetadata } from '../../shared/types';
import {
  clearChampionsFlairForDay,
  ensurePinnedDailyResultsComment,
  pickTopChallengeSuggestionFromPost,
  submitUserOnlyCustomChallengePost,
  updatePinnedResultsComment,
} from './redditHelpers';
import { getCustomChallenge, saveCustomChallenge } from './customChallengeStore';
import {
  REDIS_KEYS,
  getOrLockDailySchedule,
  recordCommunityChallengeWinner,
  tryAcquireAtomicLock,
} from './redisStore';

export type DailyPostResult = {
  postId: string;
  dayKey: string;
  postNumber: number;
  postTitle: string;
  created: boolean;
};

export async function getOrAssignPostNumber(
  dayKey: string,
  createIfMissing = false
): Promise<number> {
  const calendarDay = getAtoZDayIndex(dayKey);
  const dayNumKey = REDIS_KEYS.dayPostNumber(dayKey);
  const existing = await redis.get(dayNumKey);
  if (existing) {
    const parsed = Number.parseInt(existing, 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
      // Preserve the exact day number assigned when this day's post was created
      // so the Reddit post title ("AtoZ Day N") and card inside always match.
      return parsed;
    }
  }

  const counterRaw = await redis.get(REDIS_KEYS.postNumberCounter);
  if (!createIfMissing && !counterRaw) {
    return calendarDay;
  }

  if (!createIfMissing) {
    const parsedCounter = counterRaw ? Number.parseInt(counterRaw, 10) : calendarDay;
    return Math.max(
      Number.isFinite(parsedCounter) && parsedCounter >= 1 ? parsedCounter : calendarDay,
      calendarDay
    );
  }

  const nextNum = Math.max(await redis.incrBy(REDIS_KEYS.postNumberCounter, 1), calendarDay);
  await redis.set(dayNumKey, String(nextNum));
  return nextNum;
}

export async function getEffectiveDailyMetadata(
  dayKey: string,
  postNumber?: number | undefined
): Promise<DailyMetadata> {
  const locked = await getOrLockDailySchedule(dayKey);
  const base = getDailyMetadataFromLockedSchedule(dayKey, locked, postNumber);
  try {
    const raw = await redis.get(REDIS_KEYS.dailyChallengeOverride(dayKey));
    if (!raw) return base;
    const spec = JSON.parse(raw) as CommunityChallengeSpec;
    return applyCommunityChallengeToMetadata(base, spec);
  } catch {
    return base;
  }
}

/**
 * Ensures today's AtoZ Daily custom post exists (idempotent per UTC dayKey).
 * Evaluates yesterday's top-voted `!challenge` comment, stores community pick for today,
 * awards Challenge Maker credit, and clears yesterday's "Today's #1" champion flairs.
 */
export async function ensureTodaysDailyPost(options?: {
  dayKey?: string | undefined;
  subredditName?: string | undefined;
}): Promise<DailyPostResult> {
  const dayKey = options?.dayKey ?? getUtcDayKey();
  const existingPostId = await redis.get(REDIS_KEYS.dailyPost(dayKey));

  if (existingPostId) {
    const postNumber = await getOrAssignPostNumber(dayKey, false);
    const daily = await getEffectiveDailyMetadata(dayKey, postNumber);
    await ensurePinnedDailyResultsComment({
      postId: existingPostId,
      dayKey,
      postNumber,
      soloName: daily.solo.name,
      formattedDate: daily.formattedDate,
    }).catch(() => null);
    return {
      postId: existingPostId,
      dayKey,
      postNumber,
      postTitle: daily.postTitle,
      created: false,
    };
  }

  const subredditName = options?.subredditName ?? context.subredditName;
  if (!subredditName) {
    throw new Error('subredditName is required to submit daily post');
  }

  const yesterdayKey = getYesterdayDayKey(dayKey);
  const yesterdayPostId = await redis.get(REDIS_KEYS.dailyPost(yesterdayKey));
  if (yesterdayPostId) {
    const yesterdayNum = await getOrAssignPostNumber(yesterdayKey, false);
    await updatePinnedResultsComment({
      postId: yesterdayPostId,
      dayKey: yesterdayKey,
      postNumber: yesterdayNum,
      isFinal: true,
    }).catch((err) => {
      console.warn('[pinned] Failed finalizing yesterday results comment:', err);
    });
    const winnerSpec = await pickTopChallengeSuggestionFromPost(yesterdayPostId);
    if (winnerSpec) {
      await Promise.all([
        redis.set(REDIS_KEYS.dailyChallengeOverride(dayKey), JSON.stringify(winnerSpec), {
          expiration: new Date(Date.now() + BOARD_CONFIG.dailyKeyTtlSec * 1000),
        }),
        recordCommunityChallengeWinner(winnerSpec.authorUsername, winnerSpec.authorUserId),
      ]);
      console.info(
        `[challenge] Selected community pick for ${dayKey} by u/${winnerSpec.authorUsername}: ${winnerSpec.name}`
      );
    }
  }

  const postNumber = await getOrAssignPostNumber(dayKey, true);
  const daily = await getEffectiveDailyMetadata(dayKey, postNumber);

  const post = await reddit.submitCustomPost({
    subredditName,
    title: daily.postTitle,
    postData: { dayKey, postNumber },
    textFallback: {
      text: `${daily.postTitle} (${daily.formattedDate}) — Play AtoZ 1v1 Daily Solo (${daily.solo.name}) and Daily 1v1 (${daily.duel.name}) directly inside Reddit!`,
    },
  });

  await Promise.all([
    redis.set(REDIS_KEYS.dailyPost(dayKey), post.id, {
      expiration: new Date(Date.now() + BOARD_CONFIG.dailyKeyTtlSec * 1000),
    }),
    redis.set(REDIS_KEYS.postDay(post.id), dayKey, {
      expiration: new Date(Date.now() + BOARD_CONFIG.dailyKeyTtlSec * 1000),
    }),
  ]);

  await ensurePinnedDailyResultsComment({
    postId: post.id,
    dayKey,
    postNumber,
    soloName: daily.solo.name,
    formattedDate: daily.formattedDate,
  }).catch(() => null);

  await clearChampionsFlairForDay(yesterdayKey);

  return {
    postId: post.id,
    dayKey,
    postNumber,
    postTitle: daily.postTitle,
    created: true,
  };
}

export type EnsureCustomChallengePostResult = {
  postedAs: 'USER' | 'APP' | 'LINK_FALLBACK';
  postId: string | null;
  postUrl: string | null;
  authorName: string | null;
};

/**
 * Ensures a custom challenge has its OWN dedicated Reddit custom post
 * (`https://www.reddit.com/r/<subreddit>/comments/<challengePostId>/`)
 * with `postData: { customChallengeId }` AND Redis `post:{postId}:customChallengeId`.
 *
 * Tries `runAs: 'USER'` first when `allowRunAsUser` is true; if user-post permission is
 * unavailable in the runtime, creates the dedicated custom challenge post via
 * `reddit.submitCustomPost` so every shared challenge link opens this exact challenge
 * directly instead of falling back to the daily post.
 */
export async function ensureCustomChallengePost(params: {
  challenge: CustomChallenge;
  allowRunAsUser?: boolean | undefined;
  subredditNameOverride?: string | undefined;
}): Promise<EnsureCustomChallengePostResult> {
  const { challenge } = params;
  const subredditName = params.subredditNameOverride ?? context.subredditName;

  if (challenge.postId && challenge.postUrl) {
    await saveCustomChallenge(challenge);
    return {
      postedAs: 'USER',
      postId: challenge.postId,
      postUrl: challenge.postUrl,
      authorName: challenge.hostUsername,
    };
  }

  if (!subredditName || challenge.status === 'awaiting-host' || !challenge.quotaCounted) {
    return {
      postedAs: 'LINK_FALLBACK',
      postId: null,
      postUrl: null,
      authorName: null,
    };
  }

  // Deduplicate concurrent post creation requests for the same challenge
  const postLockKey = REDIS_KEYS.customPostLock(challenge.id);
  const wonPostLock = await tryAcquireAtomicLock(postLockKey, 30).catch(() => true);
  if (!wonPostLock) {
    const latest = await getCustomChallenge(challenge.id).catch(() => null);
    if (latest?.postId) {
      return {
        postedAs: 'APP',
        postId: latest.postId,
        postUrl: latest.postUrl ?? buildRedditPostPermalink(subredditName, latest.postId),
        authorName: null,
      };
    }
    return {
      postedAs: 'LINK_FALLBACK',
      postId: null,
      postUrl: null,
      authorName: null,
    };
  }

  try {
    // Re-check persisted challenge after acquiring lock in case a sibling call just finished
    const fresh = await getCustomChallenge(challenge.id).catch(() => null);
    if (fresh?.postId) {
      challenge.postId = fresh.postId;
      challenge.postUrl = fresh.postUrl ?? buildRedditPostPermalink(subredditName, fresh.postId);
      return {
        postedAs: 'APP',
        postId: challenge.postId,
        postUrl: challenge.postUrl,
        authorName: null,
      };
    }

    const hostTimeDisplay =
      challenge.hostTimeMs !== null ? formatMs(challenge.hostTimeMs) : 'Live lobby race';

    // 1. Prefer user-authored post when runAs USER is allowed
    if (params.allowRunAsUser) {
      const userRes = await submitUserOnlyCustomChallengePost({
        challengeId: challenge.id,
        hostUsername: challenge.hostUsername,
        ruleLabel: challenge.ruleLabel,
        ruleDescription: challenge.ruleDescription,
        hostTimeDisplay,
        allowRunAsUser: true,
        subredditNameOverride: subredditName,
      });
      if (userRes.postId && userRes.postUrl) {
        challenge.postId = userRes.postId;
        challenge.postUrl = userRes.postUrl;
        await saveCustomChallenge(challenge);
        return userRes;
      }
    }

    // 2. Guarantee every challenge still gets its own dedicated Reddit post (never the daily post)
    const title = formatCustomChallengeDisplayTitle(challenge);
    const fallbackBody = `${title} (${challenge.customDescription ?? challenge.ruleDescription}) — Target: ${hostTimeDisplay}. Open in the Reddit app to play!`;

    const post = await reddit.submitCustomPost({
      subredditName,
      title,
      postData: {
        customChallengeId: challenge.id,
      },
      textFallback: {
        text: fallbackBody,
      },
    });
    const postUrl = buildRedditPostPermalink(subredditName, post.id);
    challenge.postId = post.id;
    challenge.postUrl = postUrl;
    await saveCustomChallenge(challenge);
    return {
      postedAs: 'APP',
      postId: post.id,
      postUrl,
      authorName: post.authorName?.trim() || null,
    };
  } catch (err) {
    console.warn(`[customChallenge] Dedicated post creation failed for ${challenge.id}:`, err);
    return {
      postedAs: 'LINK_FALLBACK',
      postId: null,
      postUrl: null,
      authorName: null,
    };
  } finally {
    await redis.del(postLockKey).catch(() => undefined);
  }
}

/**
 * Syncs an edited challenge's updated metadata into its existing Reddit custom post's
 * `postData` (and attempts a text body update where permitted). Reddit does not permit
 * renaming a submission title after posting, so the existing post & permalink are preserved.
 */
export async function syncCustomChallengeRedditPost(challenge: CustomChallenge): Promise<{
  postDataUpdated: boolean;
  bodyUpdated: boolean;
  titleEditableOnReddit: false;
}> {
  if (!challenge.postId) {
    return { postDataUpdated: false, bodyUpdated: false, titleEditableOnReddit: false };
  }
  const t3Id = challenge.postId.startsWith('t3_') ? challenge.postId : `t3_${challenge.postId}`;
  if (!isT3(t3Id)) {
    return { postDataUpdated: false, bodyUpdated: false, titleEditableOnReddit: false };
  }

  let postDataUpdated = false;
  let bodyUpdated = false;
  try {
    const post = await reddit.getPostById(t3Id);
    const displayTitle = formatCustomChallengeDisplayTitle(challenge);
    const hostTimeDisplay =
      challenge.hostTimeMs !== null ? formatMs(challenge.hostTimeMs) : 'Live lobby race';
    await post.setPostData({
      customChallengeId: challenge.id,
      title: displayTitle,
      ruleLabel: challenge.ruleLabel,
      editedAt: challenge.editedAt ?? Date.now(),
    });
    postDataUpdated = true;

    const updatedBody = `${displayTitle} (${challenge.customDescription ?? challenge.ruleDescription}) — Target: ${hostTimeDisplay}. Open in the Reddit app to play!`;
    await post
      .edit({ text: updatedBody })
      .then(() => {
        bodyUpdated = true;
      })
      .catch(() => undefined);
  } catch (err) {
    console.warn(`[customChallenge] Failed syncing Reddit postData for ${challenge.id}:`, err);
  }

  return { postDataUpdated, bodyUpdated, titleEditableOnReddit: false };
}
