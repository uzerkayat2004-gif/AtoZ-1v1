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
  pinned?: boolean | undefined;
};

export type PinDailyPostResult = {
  postId: string;
  dayKey: string;
  pinned: boolean;
  attempts: number;
  unpinnedPostIds: string[];
  error?: string | undefined;
};

const DEFAULT_PIN_RETRY_DELAY_MS = 1000;

export async function getAppPinnedDailyPostIds(): Promise<string[]> {
  try {
    const raw = await redis.get(REDIS_KEYS.appPinnedDailyPosts);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const unique = new Set<string>();
    for (const item of parsed) {
      if (typeof item === 'string' && isT3(item)) {
        unique.add(item);
      }
    }
    return [...unique];
  } catch (err) {
    console.warn('[daily-pin] Failed reading tracked app-pinned post IDs:', err);
    return [];
  }
}

async function saveAppPinnedDailyPostIds(postIds: string[]): Promise<void> {
  const unique = [...new Set(postIds.filter((id) => isT3(id)))];
  try {
    await redis.set(REDIS_KEYS.appPinnedDailyPosts, JSON.stringify(unique));
  } catch (err) {
    console.warn('[daily-pin] Failed saving tracked app-pinned post IDs:', err);
  }
}

/**
 * Unpins any previous daily posts that THIS app pinned (never touches mod-pinned posts
 * such as a hub post in slot 2), then pins `postId` into sticky slot 1.
 * Logs and retries once if pinning fails, and never throws.
 */
export async function pinDailyPost(params: {
  postId: string;
  dayKey: string;
  post?: { sticky?: (position?: 1 | 2 | 3 | 4) => Promise<void> } | undefined;
  retryDelayMs?: number | undefined;
}): Promise<PinDailyPostResult> {
  const { postId, dayKey } = params;
  const retryDelayMs = params.retryDelayMs ?? DEFAULT_PIN_RETRY_DELAY_MS;
  const unpinnedPostIds: string[] = [];

  // 1. Unpin ONLY posts previously pinned by this app (stored in Redis), never mod-pinned posts.
  const previouslyPinnedIds = await getAppPinnedDailyPostIds();
  const idsToUnpin = previouslyPinnedIds.filter((id) => id !== postId);
  for (const oldPostId of idsToUnpin) {
    if (!isT3(oldPostId)) continue;
    try {
      const oldPost = await reddit.getPostById(oldPostId);
      await oldPost.unsticky();
      unpinnedPostIds.push(oldPostId);
      console.info(`[daily-pin] Unpinned previous app-pinned daily post ${oldPostId}`);
    } catch (err) {
      console.warn(
        `[daily-pin] Failed to unpin previous app-pinned daily post ${oldPostId}:`,
        err
      );
    }
  }

  // 2. Pin the daily post into sticky slot 1, retrying once on failure.
  const stickySlotOneOnce = async (): Promise<void> => {
    if (params.post && typeof params.post.sticky === 'function') {
      await params.post.sticky(1);
      return;
    }
    if (!isT3(postId)) {
      throw new Error(`Invalid post ID for sticky: ${postId}`);
    }
    const targetPost = await reddit.getPostById(postId);
    await targetPost.sticky(1);
  };

  let pinned = false;
  let attempts = 0;
  let lastError: string | undefined;

  for (let attempt = 1; attempt <= 2; attempt++) {
    attempts = attempt;
    try {
      await stickySlotOneOnce();
      pinned = true;
      lastError = undefined;
      console.info(`[daily-pin] Pinned daily post ${postId} (${dayKey}) in slot 1 (attempt ${attempt}/2)`);
      break;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (attempt === 1) {
        console.warn(
          `[daily-pin] Failed to pin daily post ${postId} (${dayKey}) on attempt 1/2, retrying once:`,
          err
        );
        if (retryDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
        }
      } else {
        console.error(
          `[daily-pin] Failed to pin daily post ${postId} (${dayKey}) after 2 attempts:`,
          err
        );
      }
    }
  }

  // 3. Persist ONLY app-pinned post IDs in Redis so future runs know what this app pinned.
  const failedUnpinIds = idsToUnpin.filter((id) => !unpinnedPostIds.includes(id));
  const nextTracked = pinned
    ? [postId]
    : [...new Set([...failedUnpinIds, ...(previouslyPinnedIds.includes(postId) ? [postId] : [])])];
  await saveAppPinnedDailyPostIds(nextTracked);

  return {
    postId,
    dayKey,
    pinned,
    attempts,
    unpinnedPostIds,
    error: lastError,
  };
}

/**
 * Manual mod retry helper: pins today's existing AtoZ daily post into sticky slot 1
 * and unpins any previous app-pinned daily posts.
 */
export async function pinTodaysDailyPost(options?: {
  dayKey?: string | undefined;
  retryDelayMs?: number | undefined;
}): Promise<({ found: true } & PinDailyPostResult) | { found: false; dayKey: string }> {
  const dayKey = options?.dayKey ?? getUtcDayKey();
  const postId = await redis.get(REDIS_KEYS.dailyPost(dayKey));
  if (!postId) {
    return { found: false, dayKey };
  }
  const res = await pinDailyPost({
    postId,
    dayKey,
    retryDelayMs: options?.retryDelayMs,
  });
  return { found: true, ...res };
}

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
  pinRetryDelayMs?: number | undefined;
}): Promise<DailyPostResult> {
  const dayKey = options?.dayKey ?? getUtcDayKey();
  const existingPostId = await redis.get(REDIS_KEYS.dailyPost(dayKey));

  if (existingPostId) {
    const postNumber = await getOrAssignPostNumber(dayKey, false);
    const daily = await getEffectiveDailyMetadata(dayKey, postNumber);
    try {
      await ensurePinnedDailyResultsComment({
        postId: existingPostId,
        dayKey,
        postNumber,
        soloName: daily.solo.name,
        formattedDate: daily.formattedDate,
      });
    } catch (err) {
      console.warn(`[daily-post] Results comment refresh failed for ${existingPostId}:`, err);
    }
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
  let yesterdayPostId: string | undefined;
  try {
    yesterdayPostId = await redis.get(REDIS_KEYS.dailyPost(yesterdayKey));
  } catch (err) {
    console.warn(`[daily-post] Failed reading yesterday post ID (${yesterdayKey}):`, err);
  }

  // 1. CREATE TODAY'S POST FIRST — pinning, results comments, community pick & flair cleanup run AFTER.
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
  console.info(`[daily-post] Submitted daily post ${post.id} for ${dayKey} ("${daily.postTitle}")`);

  // 2. Auto-pin today's post in slot 1 (isolated try/catch)
  let pinned = false;
  try {
    const pinRes = await pinDailyPost({
      post,
      postId: post.id,
      dayKey,
      retryDelayMs: options?.pinRetryDelayMs,
    });
    pinned = pinRes.pinned;
  } catch (err) {
    console.error(`[daily-post] Pinning threw unexpectedly for ${post.id} (${dayKey}):`, err);
  }

  // 3. Create today's pinned live results comment (isolated try/catch)
  try {
    await ensurePinnedDailyResultsComment({
      postId: post.id,
      dayKey,
      postNumber,
      soloName: daily.solo.name,
      formattedDate: daily.formattedDate,
    });
  } catch (err) {
    console.warn(`[daily-post] Today results comment failed for ${post.id} (${dayKey}):`, err);
  }

  // 4. Finalize yesterday's results comment (isolated try/catch)
  if (yesterdayPostId) {
    try {
      const yesterdayNum = await getOrAssignPostNumber(yesterdayKey, false);
      await updatePinnedResultsComment({
        postId: yesterdayPostId,
        dayKey: yesterdayKey,
        postNumber: yesterdayNum,
        isFinal: true,
      });
    } catch (err) {
      console.warn(
        `[daily-post] Finalizing yesterday results comment failed (${yesterdayPostId}):`,
        err
      );
    }

    // 5. Evaluate yesterday's top-voted !challenge suggestion (isolated try/catch)
    try {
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
    } catch (err) {
      console.warn(
        `[daily-post] Picking yesterday community challenge failed (${yesterdayPostId}):`,
        err
      );
    }
  }

  // 6. Clear yesterday's "Today's #1" champion flairs (isolated try/catch)
  try {
    await clearChampionsFlairForDay(yesterdayKey);
  } catch (err) {
    console.warn(`[daily-post] Champion flair cleanup failed for ${yesterdayKey}:`, err);
  }

  return {
    postId: post.id,
    dayKey,
    postNumber,
    postTitle: daily.postTitle,
    created: true,
    pinned,
  };
}

export const DEMO_POST_TITLE = "AtoZ 1v1: Race A to Z. Play today's challenge here";

/**
 * Creates a single evergreen demo custom post (`postData: { demoPost: true, evergreen: true }`)
 * without storing a fixed `dayKey`, so it always opens today's live challenge and leaderboard.
 */
export async function createDemoPost(options?: {
  subredditName?: string | undefined;
}): Promise<{ postId: string; title: string }> {
  const subredditName = options?.subredditName ?? context.subredditName;
  if (!subredditName) {
    throw new Error('subredditName is required to submit demo post');
  }

  const post = await reddit.submitCustomPost({
    subredditName,
    title: DEMO_POST_TITLE,
    postData: { demoPost: true, evergreen: true },
    textFallback: {
      text: `${DEMO_POST_TITLE} — Play today's live Daily Solo, 1v1, Twist, Troll, and Cup challenges directly inside Reddit!`,
    },
  });

  console.info(`[demo-post] Submitted evergreen demo post ${post.id} ("${DEMO_POST_TITLE}")`);
  return {
    postId: post.id,
    title: DEMO_POST_TITLE,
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
