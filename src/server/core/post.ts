import { context, reddit, redis } from '@devvit/web/server';
import { getDailyMetadata, getUtcDayKey, getYesterdayDayKey } from '../../shared/calendar';
import { BOARD_CONFIG } from '../../shared/config';
import { clearChampionsFlairForDay } from './redditHelpers';
import { REDIS_KEYS } from './redisStore';

export type DailyPostResult = {
  postId: string;
  dayKey: string;
  postTitle: string;
  created: boolean;
};

/**
 * Ensures today's AtoZ Daily custom post exists (idempotent per UTC dayKey).
 * Clears yesterday's "Today's #1" champion flairs on fresh day rollover.
 */
export async function ensureTodaysDailyPost(options?: {
  dayKey?: string | undefined;
  subredditName?: string | undefined;
}): Promise<DailyPostResult> {
  const dayKey = options?.dayKey ?? getUtcDayKey();
  const daily = getDailyMetadata(dayKey);
  const existingPostId = await redis.get(REDIS_KEYS.dailyPost(dayKey));

  if (existingPostId) {
    return {
      postId: existingPostId,
      dayKey,
      postTitle: daily.postTitle,
      created: false,
    };
  }

  const subredditName = options?.subredditName ?? context.subredditName;
  if (!subredditName) {
    throw new Error('subredditName is required to submit daily post');
  }

  const post = await reddit.submitCustomPost({
    subredditName,
    title: daily.postTitle,
    postData: { dayKey },
    textFallback: {
      text: `${daily.postTitle} — Play AtoZ 1v1 Daily Solo (${daily.solo.name}) and Daily 1v1 (${daily.duel.name}) directly inside Reddit!`,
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
    postTitle: daily.postTitle,
    created: true,
  };
}
