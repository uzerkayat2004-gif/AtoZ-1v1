import { getUtcDayKey, getYesterdayDayKey } from '../../shared/calendar';
import { syncCupStateForDay } from './cupEngine';
import { ensureTodaysDailyPost, type DailyPostResult } from './post';
import { applyRankedDecaySweep } from './redisStore';

export type DailyPostJobDeps = {
  ensureDailyPost?: typeof ensureTodaysDailyPost | undefined;
  syncCup?: typeof syncCupStateForDay | undefined;
  applyDecay?: typeof applyRankedDecaySweep | undefined;
};

export type DailyPostJobResult = {
  post: DailyPostResult;
  yesterdayCupOk: boolean;
  todayCupOk: boolean;
  decayOk: boolean;
};

/**
 * Idempotent daily-post runner used by the 00:00 UTC cron, the 00:15 UTC backup cron,
 * and the moderator "AtoZ: create today's post" menu item.
 *
 * Guarantees POST FIRST, then runs cup sync and ranked decay AFTERWARDS,
 * each in its own try/catch with a log line so no secondary failure can ever
 * prevent today's daily post from being created.
 */
export async function runDailyPostJob(options?: {
  nowMs?: number | undefined;
  dayKey?: string | undefined;
  subredditName?: string | undefined;
  pinRetryDelayMs?: number | undefined;
  deps?: DailyPostJobDeps | undefined;
}): Promise<DailyPostJobResult> {
  const nowMs = options?.nowMs ?? Date.now();
  const todayKey = options?.dayKey ?? getUtcDayKey(nowMs);
  const ensureDailyPost = options?.deps?.ensureDailyPost ?? ensureTodaysDailyPost;
  const syncCup = options?.deps?.syncCup ?? syncCupStateForDay;
  const applyDecay = options?.deps?.applyDecay ?? applyRankedDecaySweep;

  console.info(`[daily-post] Starting daily post job for ${todayKey}`);

  // 1. POST FIRST — never let cup sync, decay, or cleanup block post creation
  const post = await ensureDailyPost({
    dayKey: todayKey,
    subredditName: options?.subredditName,
    pinRetryDelayMs: options?.pinRetryDelayMs,
  });
  console.info(
    `[daily-post] Daily post ready for ${post.dayKey}: ${post.postId} (created=${post.created}, pinned=${String(post.pinned ?? false)})`
  );

  // 2. Finalize yesterday's Cup (isolated try/catch)
  let yesterdayCupOk = false;
  try {
    await syncCup(getYesterdayDayKey(todayKey), nowMs);
    yesterdayCupOk = true;
  } catch (err) {
    console.warn(`[daily-post] Yesterday cup sync failed for ${todayKey}:`, err);
  }

  // 3. Initialize/sync today's Cup (isolated try/catch)
  let todayCupOk = false;
  try {
    await syncCup(post.dayKey, nowMs);
    todayCupOk = true;
  } catch (err) {
    console.warn(`[daily-post] Today cup sync failed for ${post.dayKey}:`, err);
  }

  // 4. Ranked inactivity decay sweep (isolated try/catch)
  let decayOk = false;
  try {
    await applyDecay();
    decayOk = true;
  } catch (err) {
    console.warn(`[daily-post] Ranked decay sweep failed for ${post.dayKey}:`, err);
  }

  return {
    post,
    yesterdayCupOk,
    todayCupOk,
    decayOk,
  };
}
