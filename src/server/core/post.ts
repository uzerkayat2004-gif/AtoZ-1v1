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
import type { DailyMetadata } from '../../shared/types';
import {
  clearChampionsFlairForDay,
  ensurePinnedDailyResultsComment,
  pickTopChallengeSuggestionFromPost,
  updatePinnedResultsComment,
} from './redditHelpers';
import {
  REDIS_KEYS,
  getOrLockDailySchedule,
  recordCommunityChallengeWinner,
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
      return Math.max(parsed, calendarDay);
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
