import { context, reddit, redis } from '@devvit/web/server';
import { getDailyMetadata, getUtcDayKey, getYesterdayDayKey } from '../../shared/calendar';
import { BOARD_CONFIG } from '../../shared/config';
import { clearChampionsFlairForDay } from './redditHelpers';
import { REDIS_KEYS } from './redisStore';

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
  const dayNumKey = REDIS_KEYS.dayPostNumber(dayKey);
  const existing = await redis.get(dayNumKey);
  if (existing) {
    const parsed = Number.parseInt(existing, 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
      return parsed;
    }
  }

  const counterRaw = await redis.get(REDIS_KEYS.postNumberCounter);
  if (!createIfMissing && !counterRaw) {
    return 1;
  }

  if (!createIfMissing) {
    const parsedCounter = counterRaw ? Number.parseInt(counterRaw, 10) : 1;
    return Number.isFinite(parsedCounter) && parsedCounter >= 1 ? parsedCounter : 1;
  }

  const nextNum = await redis.incrBy(REDIS_KEYS.postNumberCounter, 1);
  await redis.set(dayNumKey, String(nextNum));
  return nextNum;
}

/**
 * Ensures today's AtoZ Daily custom post exists (idempotent per UTC dayKey).
 * Clears yesterday's "Today's #1" champion flairs on fresh day rollover.
 */
export async function ensureTodaysDailyPost(options?: {
  dayKey?: string | undefined;
  subredditName?: string | undefined;
}): Promise<DailyPostResult> {
  const dayKey = options?.dayKey ?? getUtcDayKey();
  const existingPostId = await redis.get(REDIS_KEYS.dailyPost(dayKey));

  if (existingPostId) {
    const postNumber = await getOrAssignPostNumber(dayKey, false);
    const daily = getDailyMetadata(dayKey, postNumber);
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

  const postNumber = await getOrAssignPostNumber(dayKey, true);
  const daily = getDailyMetadata(dayKey, postNumber);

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

  const yesterdayKey = getYesterdayDayKey(dayKey);
  await clearChampionsFlairForDay(yesterdayKey);

  return {
    postId: post.id,
    dayKey,
    postNumber,
    postTitle: daily.postTitle,
    created: true,
  };
}
