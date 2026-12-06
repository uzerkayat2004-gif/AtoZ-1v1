import { context, reddit, redis } from '@devvit/web/server';
import { isT1, isT3 } from '@devvit/shared-types/tid.js';
import { getAtoZDayIndex, getDailyMetadata, getUtcMonthKey } from '../../shared/calendar';
import {
  applyCommunityChallengeToMetadata,
  buildWordleEmojiGrid,
  formatAppAttributedSuggestionComment,
  formatChallengeSuggestionComment,
  formatPinnedDailyResultsComment,
  formatWordleResultComment,
  parseAndValidateChallengeComment,
  type CommunityChallengeSpec,
  type SuggestedChallengeRule,
} from '../../shared/communityChallenge';
import { BOARD_CONFIG } from '../../shared/config';
import { canReceiveCupChampionRewards } from '../../shared/cup';
import { formatChallengeGapSeconds } from '../../shared/customChallenge';
import { formatRankedUserFlair } from '../../shared/elo';
import { ALPHABET } from '../../shared/sequences';
import { buildRedditPostPermalink } from '../../shared/shareLinks';
import { getTwistForDay } from '../../shared/twists';
import { formatMs } from '../../shared/typingEngine';
import type { KeyLogEntry } from '../../shared/types';
import { REDIS_KEYS, fetchBoard, getOrCreateProfile, getProfile, tryAcquireAtomicLock } from './redisStore';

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

export type UserCommentExecutor = (opts: {
  id: string;
  text: string;
  runAs: 'USER';
}) => Promise<{
  id: string;
  authorName?: string | undefined;
  delete?: () => Promise<void>;
}>;

export type SuggestAppCommentExecutor = (opts: {
  id: string;
  text: string;
  runAs: 'APP';
}) => Promise<{
  id: string;
  authorName?: string | undefined;
}>;

/**
 * Builds a deterministic Top-3 snapshot string across Solo, Daily 1v1, and Twist boards
 * so run-finish hooks only edit the pinned comment when today's Top 3 actually changed.
 */
export function buildPinnedTop3Signature(params: {
  soloRows: ReadonlyArray<{ rank: number; username: string; displayValue: string }>;
  duelRows?: ReadonlyArray<{ rank: number; username: string; displayValue: string }> | undefined;
  twistRows?: ReadonlyArray<{ rank: number; username: string; displayValue: string }> | undefined;
}): string {
  const pickTop3 = (
    rows?: ReadonlyArray<{ rank: number; username: string; displayValue: string }>
  ) =>
    (rows ?? [])
      .slice(0, 3)
      .map((r) => `${r.rank}:${r.username}:${r.displayValue}`)
      .join('|');
  return `solo=[${pickTop3(params.soloRows)}];duel=[${pickTop3(params.duelRows)}];twist=[${pickTop3(params.twistRows)}]`;
}

/**
 * Ensures the daily post has one stickied app-authored results thread comment
 * and stores its `t1_...` comment ID in Redis per post.
 * Uses an atomic Redis lock so concurrent requests never create duplicate pinned comments.
 */
export async function ensurePinnedDailyResultsComment(params: {
  postId: string;
  dayKey: string;
  postNumber: number;
  soloName: string;
  formattedDate: string;
}): Promise<string | null> {
  const candidatePostId = params.postId.startsWith('t3_') ? params.postId : `t3_${params.postId}`;
  if (!isT3(candidatePostId)) {
    console.warn(
      `[comment-error] flow=pinned-create postId=${params.postId} dayKey=${params.dayKey} reason=invalid_post_id`
    );
    return null;
  }

  const redisKey = REDIS_KEYS.pinnedComment(candidatePostId);
  const existingId = await redis.get(redisKey);
  if (existingId && isT1(existingId)) {
    return existingId;
  }

  const createLockKey = REDIS_KEYS.pinnedCreateLock(candidatePostId);
  const acquired = await tryAcquireAtomicLock(createLockKey, 20).catch(() => true);
  if (!acquired) {
    // Another request is currently creating today's pinned comment; poll briefly for its saved ID.
    for (let attempt = 0; attempt < 6; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      const createdByOther = await redis.get(redisKey);
      if (createdByOther && isT1(createdByOther)) {
        return createdByOther;
      }
    }
    console.warn(
      `[comment-error] flow=pinned-create postId=${candidatePostId} dayKey=${params.dayKey} reason=create_lock_busy`
    );
    return null;
  }

  try {
    const doubleCheck = await redis.get(redisKey);
    if (doubleCheck && isT1(doubleCheck)) {
      return doubleCheck;
    }

    const initialBody = formatPinnedDailyResultsComment({
      postNumber: params.postNumber,
      formattedDate: params.formattedDate,
      soloName: params.soloName,
      soloRows: [],
      isFinal: false,
    });

    const comment = await reddit.submitComment({
      id: candidatePostId,
      text: initialBody,
      runAs: 'APP',
    });
    await comment.distinguish(true).catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(
        `[comment-error] flow=pinned-distinguish postId=${candidatePostId} commentId=${comment.id} dayKey=${params.dayKey} reason=${msg}`
      );
    });
    await redis.set(redisKey, comment.id, {
      expiration: new Date(Date.now() + BOARD_CONFIG.dailyKeyTtlSec * 1000),
    });
    console.info(
      `[pinned] Created pinned results comment ${comment.id} on ${candidatePostId} (${params.dayKey})`
    );
    return comment.id;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(
      `[comment-error] flow=pinned-create postId=${candidatePostId} dayKey=${params.dayKey} reason=${msg}`
    );
    return null;
  } finally {
    await redis.del(createLockKey).catch(() => undefined);
  }
}

export type UpdatePinnedResultsDeps = {
  fetchBoardFn?: typeof fetchBoard | undefined;
  getCommentByIdFn?: ((id: `t1_${string}`) => Promise<{ edit: (opts: { text: string }) => Promise<unknown> }>) | undefined;
  ensurePinnedFn?: typeof ensurePinnedDailyResultsComment | undefined;
};

/**
 * Updates the stickied results comment as APP with live Top 10 rows or freezes it as
 * Final results at UTC reset.
 *
 * Uses an atomic Redis lock + dirty-flag recheck so two concurrent finishes never
 * overwrite each other and the latest Top 3 always wins.
 */
export async function updatePinnedResultsComment(params: {
  postId: string;
  dayKey: string;
  postNumber: number;
  isFinal: boolean;
  onlyIfTop3Changed?: boolean | undefined;
  deps?: UpdatePinnedResultsDeps | undefined;
}): Promise<boolean> {
  const candidatePostId = params.postId.startsWith('t3_') ? params.postId : `t3_${params.postId}`;
  if (!isT3(candidatePostId)) {
    console.warn(
      `[comment-error] flow=pinned-update postId=${params.postId} dayKey=${params.dayKey} reason=invalid_post_id`
    );
    return false;
  }

  const frozenKey = REDIS_KEYS.pinnedFrozen(candidatePostId);
  const alreadyFrozen = await redis.get(frozenKey);
  if (alreadyFrozen === '1') {
    return false;
  }

  const lockKey = REDIS_KEYS.pinnedUpdateLock(candidatePostId);
  const dirtyKey = REDIS_KEYS.pinnedUpdateDirty(candidatePostId);
  const sigKey = REDIS_KEYS.pinnedTop3Sig(candidatePostId);

  const acquired = await tryAcquireAtomicLock(lockKey, 20).catch(() => true);
  if (!acquired) {
    // Another run finish is actively editing the pinned comment; mark dirty so the
    // lock holder immediately re-reads the fresh leaderboard before releasing.
    await redis
      .set(dirtyKey, '1', { expiration: new Date(Date.now() + 30 * 1000) })
      .catch(() => undefined);
    console.info(
      `[pinned] Update lock busy for ${candidatePostId} (${params.dayKey}); queued follow-up pass`
    );
    return false;
  }

  const fetchBoardImpl = params.deps?.fetchBoardFn ?? fetchBoard;
  const ensurePinnedImpl = params.deps?.ensurePinnedFn ?? ensurePinnedDailyResultsComment;
  const getCommentByIdImpl =
    params.deps?.getCommentByIdFn ?? ((id: `t1_${string}`) => reddit.getCommentById(id));

  let editedAny = false;
  try {
    for (let pass = 0; pass < 4; pass++) {
      await redis.del(dirtyKey).catch(() => undefined);

      const recheckFrozen = await redis.get(frozenKey);
      if (recheckFrozen === '1') {
        break;
      }

      const baseDaily = getDailyMetadata(params.dayKey, params.postNumber);
      let soloName = baseDaily.solo.name;
      let duelName = baseDaily.duel.name;
      try {
        const overrideRaw = await redis.get(REDIS_KEYS.dailyChallengeOverride(params.dayKey));
        if (overrideRaw) {
          const spec = JSON.parse(overrideRaw) as CommunityChallengeSpec;
          const applied = applyCommunityChallengeToMetadata(baseDaily, spec);
          soloName = applied.solo.name;
          duelName = applied.duel.name;
        }
      } catch {
        // Use default daily metadata
      }

      let commentId: string | null | undefined = await redis.get(
        REDIS_KEYS.pinnedComment(candidatePostId)
      );
      if ((!commentId || !isT1(commentId)) && !params.isFinal) {
        commentId = await ensurePinnedImpl({
          postId: candidatePostId,
          dayKey: params.dayKey,
          postNumber: params.postNumber,
          soloName,
          formattedDate: baseDaily.formattedDate,
        });
      }
      if (!commentId || !isT1(commentId)) {
        console.warn(
          `[comment-error] flow=pinned-update postId=${candidatePostId} dayKey=${params.dayKey} isFinal=${params.isFinal} reason=missing_pinned_comment_id`
        );
        return editedAny;
      }

      const monthKey = getUtcMonthKey(params.dayKey);
      const [soloBoard, duelBoard, twistBoard] = await Promise.all([
        fetchBoardImpl('today-solo', null, params.dayKey, monthKey),
        fetchBoardImpl('today-1v1', null, params.dayKey, monthKey),
        fetchBoardImpl('today-twist', null, params.dayKey, monthKey),
      ]);

      const nextTop3Sig = buildPinnedTop3Signature({
        soloRows: soloBoard.rows,
        duelRows: duelBoard.rows,
        twistRows: twistBoard.rows,
      });

      let shouldEdit = true;
      if (params.onlyIfTop3Changed && !params.isFinal) {
        const prevSig = await redis.get(sigKey);
        if (prevSig === nextTop3Sig) {
          shouldEdit = false;
        }
      }

      if (shouldEdit) {
        const twist = getTwistForDay(params.dayKey);
        const body = formatPinnedDailyResultsComment({
          postNumber: params.postNumber,
          formattedDate: baseDaily.formattedDate,
          soloName,
          soloRows: soloBoard.rows.slice(0, 10),
          duelName,
          duelRows: duelBoard.rows.slice(0, 10),
          twistName: twist.name,
          twistRows: twistBoard.rows.slice(0, 10),
          isFinal: params.isFinal,
        });

        try {
          const existing = await getCommentByIdImpl(commentId);
          await existing.edit({ text: body });
          editedAny = true;
          await redis.set(sigKey, nextTop3Sig, {
            expiration: new Date(Date.now() + BOARD_CONFIG.dailyKeyTtlSec * 1000),
          });
          if (params.isFinal) {
            await redis.set(frozenKey, '1', {
              expiration: new Date(Date.now() + BOARD_CONFIG.dailyKeyTtlSec * 1000),
            });
          }
          console.info(
            `[pinned] Updated pinned results comment ${commentId} on ${candidatePostId} (${params.dayKey}, final=${params.isFinal}, pass=${pass + 1})`
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn(
            `[comment-error] flow=pinned-update postId=${candidatePostId} commentId=${commentId} dayKey=${params.dayKey} isFinal=${params.isFinal} reason=${msg}`
          );
          return editedAny;
        }
      }

      if (params.isFinal) {
        break;
      }
      const dirtyAfter = await redis.get(dirtyKey);
      if (dirtyAfter !== '1') {
        break;
      }
    }
    return editedAny;
  } finally {
    await redis.del(lockKey).catch(() => undefined);
  }
}

/**
 * Triggers an immediate APP-authored edit of today's pinned results comment right after
 * a player finishes a daily challenge run that may have changed today's Top 3.
 */
export async function syncPinnedResultsAfterDailyFinish(params: {
  dayKey: string;
  postIdFallback?: string | null | undefined;
  onlyIfTop3Changed?: boolean | undefined;
  deps?: UpdatePinnedResultsDeps | undefined;
}): Promise<boolean> {
  try {
    let postId = await redis.get(REDIS_KEYS.dailyPost(params.dayKey));
    if (!postId && params.postIdFallback) {
      const candidateFallback = params.postIdFallback.startsWith('t3_')
        ? params.postIdFallback
        : `t3_${params.postIdFallback}`;
      if (isT3(candidateFallback)) {
        const mappedDay = await redis.get(REDIS_KEYS.postDay(candidateFallback));
        if (mappedDay === params.dayKey) {
          postId = candidateFallback;
        }
      }
    }

    if (!postId || !isT3(postId.startsWith('t3_') ? postId : `t3_${postId}`)) {
      console.warn(
        `[comment-error] flow=pinned-finish-sync dayKey=${params.dayKey} reason=missing_daily_post`
      );
      return false;
    }

    const storedNumRaw = await redis.get(REDIS_KEYS.dayPostNumber(params.dayKey));
    const parsedNum = storedNumRaw ? Number.parseInt(storedNumRaw, 10) : NaN;
    const postNumber =
      Number.isFinite(parsedNum) && parsedNum >= 1 ? parsedNum : getAtoZDayIndex(params.dayKey);

    return await updatePinnedResultsComment({
      postId,
      dayKey: params.dayKey,
      postNumber,
      isFinal: false,
      onlyIfTop3Changed: params.onlyIfTop3Changed ?? true,
      deps: params.deps,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(
      `[comment-error] flow=pinned-finish-sync dayKey=${params.dayKey} reason=${msg}`
    );
    return false;
  }
}

export type AppCommentExecutor = (opts: {
  id: `t3_${string}`;
  text: string;
  runAs: 'APP';
}) => Promise<{ id: string }>;

/**
 * Posts at most ONE official APP comment per lead change mentioning u/<host>
 * when a human challenger takes #1 in a challenge.
 * Respects host opt-out (`challengeLeadAlerts === false`) and skips bots.
 */
export async function submitCustomChallengeLeadAlertComment(params: {
  challengeId: string;
  postId: string | null | undefined;
  hostUserId: string;
  hostUsername: string;
  challengerUserId: string;
  challengerUsername: string;
  ruleLabel: string;
  challengerTimeMs: number;
  hostTimeMs: number | null;
  leaderChangedAt: number;
  executor?: AppCommentExecutor | undefined;
}): Promise<{ posted: boolean; reason?: string; commentId?: string }> {
  if (!params.postId) {
    return { posted: false, reason: 'no_post' };
  }
  const t3PostId = params.postId.startsWith('t3_') ? params.postId : `t3_${params.postId}`;
  if (!isT3(t3PostId)) {
    return { posted: false, reason: 'invalid_post_id' };
  }
  if (
    !params.challengerUserId ||
    params.challengerUserId === params.hostUserId ||
    params.challengerUserId.startsWith('bot_') ||
    params.challengerUsername.toLowerCase().endsWith('_bot')
  ) {
    return { posted: false, reason: 'skipped_bot_or_host' };
  }

  const hostProfile = await getProfile(params.hostUserId);
  if (hostProfile && hostProfile.challengeLeadAlerts === false) {
    return { posted: false, reason: 'opted_out' };
  }

  const lockKey = REDIS_KEYS.customLeadAlertLock(params.challengeId, params.leaderChangedAt);
  const acquired = await tryAcquireAtomicLock(lockKey, 7 * 86_400);
  if (!acquired) {
    return { posted: false, reason: 'already_alerted_this_lead' };
  }

  const cleanHost = params.hostUsername.replace(/[^\w-]/g, '').slice(0, 30) || 'host';
  const cleanChallenger =
    params.challengerUsername.replace(/[^\w-]/g, '').slice(0, 30) || 'challenger';
  const challengerTimeStr = formatMs(params.challengerTimeMs);
  const text =
    params.hostTimeMs !== null && params.challengerTimeMs < params.hostTimeMs
      ? `👑 u/${cleanHost} — u/${cleanChallenger} just beat your ${params.ruleLabel} challenge by ${formatChallengeGapSeconds(params.hostTimeMs - params.challengerTimeMs)} (${challengerTimeStr} vs ${formatMs(params.hostTimeMs)}) and took #1!`
      : `👑 u/${cleanHost} — u/${cleanChallenger} just took #1 in your ${params.ruleLabel} challenge (${challengerTimeStr})!`;

  const exec: AppCommentExecutor =
    params.executor ??
    ((opts) =>
      reddit.submitComment({
        id: opts.id,
        text: opts.text,
        runAs: 'APP',
      }));

  try {
    const created = await exec({
      id: t3PostId,
      text,
      runAs: 'APP',
    });
    return { posted: true, commentId: created.id };
  } catch (err) {
    console.warn(`[customChallenge] Failed to post lead alert on ${t3PostId}:`, err);
    return { posted: false, reason: 'reddit_error' };
  }
}

/**
 * Submits a comment strictly as the user (`runAs: 'USER'`). Never falls back to `APP`;
 * deletes and rejects via clipboard fallback if an unapproved runtime posts as non-user.
 */
export async function submitUserOnlyComment(params: {
  targetId: string;
  text: string;
  expectedUsername: string;
  allowRunAsUser: boolean;
  flow?: string | undefined;
  executor?: UserCommentExecutor | undefined;
}): Promise<{ postedAs: 'USER' | 'CLIPBOARD'; commentId: string | null; reason?: string | undefined }> {
  const flow = params.flow ?? 'comment';
  if (!params.allowRunAsUser) {
    console.warn(
      `[comment-error] flow=${flow} user=${params.expectedUsername} targetId=${params.targetId} reason=user_actions_not_allowed`
    );
    return { postedAs: 'CLIPBOARD', commentId: null, reason: 'user_actions_not_allowed' };
  }
  if (!isT1(params.targetId) && !isT3(params.targetId)) {
    console.warn(
      `[comment-error] flow=${flow} user=${params.expectedUsername} targetId=${params.targetId} reason=invalid_target_id`
    );
    return { postedAs: 'CLIPBOARD', commentId: null, reason: 'invalid_target_id' };
  }

  const exec: UserCommentExecutor =
    params.executor ??
    (async (opts) => {
      const tid = isT1(opts.id) ? opts.id : isT3(opts.id) ? opts.id : null;
      if (!tid) {
        throw new Error('Invalid target id');
      }
      return reddit.submitComment({
        id: tid,
        text: opts.text,
        runAs: 'USER',
      });
    });

  try {
    const created = await exec({
      id: params.targetId,
      text: params.text,
      runAs: 'USER',
    });
    const actualAuthor = created.authorName?.trim();
    if (
      !actualAuthor ||
      actualAuthor.toLowerCase() !== params.expectedUsername.trim().toLowerCase()
    ) {
      if (created.delete) {
        await created.delete().catch((delErr) => {
          const delMsg = delErr instanceof Error ? delErr.message : String(delErr);
          console.warn(
            `[comment-error] flow=${flow} user=${params.expectedUsername} targetId=${params.targetId} commentId=${created.id} reason=unexpected_author_delete_failed detail=${delMsg}`
          );
        });
      }
      console.warn(
        `[comment-error] flow=${flow} user=${params.expectedUsername} targetId=${params.targetId} actualAuthor=${actualAuthor ?? 'unknown'} reason=unexpected_author_deleted`
      );
      return { postedAs: 'CLIPBOARD', commentId: null, reason: 'unexpected_author_deleted' };
    }
    return { postedAs: 'USER', commentId: created.id };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.warn(
      `[comment-error] flow=${flow} user=${params.expectedUsername} targetId=${params.targetId} reason=submit_comment_failed detail=${detail}`
    );
    return { postedAs: 'CLIPBOARD', commentId: null, reason: 'submit_comment_failed' };
  }
}

export async function submitDailyShareComment(params: {
  postId: string;
  pinnedCommentId?: string | null | undefined;
  username: string;
  postNumber?: number | undefined;
  challengeName: string;
  timeMs: number | null;
  rank: number | null;
  streak: number;
  allowRunAsUser: boolean;
  userNote?: string | undefined;
  sequence?: readonly string[] | undefined;
  keyLog?: readonly KeyLogEntry[] | undefined;
  executor?: UserCommentExecutor | undefined;
}): Promise<{
  postedAs: 'USER' | 'CLIPBOARD';
  parentId: string | null;
  targetType: 'pinned-reply' | 'top-level';
  commentText: string;
  reason?: string | undefined;
}> {
  const { gridString } = buildWordleEmojiGrid({
    sequence: params.sequence && params.sequence.length > 0 ? params.sequence : ALPHABET,
    keyLog: params.keyLog ?? [],
  });
  const dayNum = params.postNumber ?? 1;
  const trimmedNote = params.userNote?.trim().slice(0, 140) || undefined;
  const targetType: 'pinned-reply' | 'top-level' = trimmedNote ? 'top-level' : 'pinned-reply';

  const core = formatWordleResultComment({
    postNumber: dayNum,
    challengeName: params.challengeName,
    timeMs: params.timeMs,
    rank: params.rank,
    streak: params.streak,
    gridString,
    userNote: trimmedNote,
  });

  const candidatePostId = params.postId.startsWith('t3_') ? params.postId : `t3_${params.postId}`;
  const candidatePinnedId = params.pinnedCommentId
    ? params.pinnedCommentId.startsWith('t1_')
      ? params.pinnedCommentId
      : `t1_${params.pinnedCommentId}`
    : null;

  const targetId =
    targetType === 'top-level'
      ? isT3(candidatePostId)
        ? candidatePostId
        : null
      : candidatePinnedId && isT1(candidatePinnedId)
        ? candidatePinnedId
        : null;

  if (!targetId) {
    console.warn(
      `[comment-error] flow=daily-share user=${params.username} postId=${params.postId} pinnedCommentId=${String(params.pinnedCommentId ?? 'none')} targetType=${targetType} reason=missing_target_id`
    );
    return {
      postedAs: 'CLIPBOARD',
      parentId: null,
      targetType,
      commentText: core,
      reason: 'missing_target_id',
    };
  }

  const outcome = await submitUserOnlyComment({
    targetId,
    text: core,
    expectedUsername: params.username,
    allowRunAsUser: params.allowRunAsUser,
    flow: 'daily-share',
    executor: params.executor,
  });

  return {
    postedAs: outcome.postedAs,
    parentId: outcome.postedAs === 'USER' ? targetId : null,
    targetType,
    commentText: core,
    reason: outcome.reason,
  };
}

export async function submitChallengeSuggestionComment(params: {
  postId: string;
  pinnedCommentId?: string | null | undefined;
  username: string;
  kind: 'solo' | 'duel';
  rule: SuggestedChallengeRule;
  limitSec: number;
  name?: string | undefined;
  allowRunAsUser: boolean;
  executor?: UserCommentExecutor | undefined;
  appExecutor?: SuggestAppCommentExecutor | undefined;
}): Promise<{
  postedAs: 'USER' | 'APP' | 'CLIPBOARD';
  parentId: string | null;
  commentId: string | null;
  commentText: string;
  reason?: string | undefined;
}> {
  const command = formatChallengeSuggestionComment({
    kind: params.kind,
    rule: params.rule,
    limitSec: params.limitSec,
    name: params.name,
  });

  const candidatePinnedId = params.pinnedCommentId
    ? params.pinnedCommentId.startsWith('t1_')
      ? params.pinnedCommentId
      : `t1_${params.pinnedCommentId}`
    : null;

  if (!candidatePinnedId || !isT1(candidatePinnedId)) {
    console.warn(
      `[comment-error] flow=suggest user=${params.username} postId=${params.postId} pinnedCommentId=${String(params.pinnedCommentId ?? 'none')} reason=missing_pinned_comment_id`
    );
    return {
      postedAs: 'CLIPBOARD',
      parentId: null,
      commentId: null,
      commentText: command,
      reason: 'missing_pinned_comment_id',
    };
  }

  const outcome = await submitUserOnlyComment({
    targetId: candidatePinnedId,
    text: command,
    expectedUsername: params.username,
    allowRunAsUser: params.allowRunAsUser,
    flow: 'suggest',
    executor: params.executor,
  });

  if (outcome.postedAs === 'USER') {
    return {
      postedAs: 'USER',
      parentId: candidatePinnedId,
      commentId: outcome.commentId,
      commentText: command,
    };
  }

  // When Reddit blocks runAs: 'USER' (e.g. unpublished/unapproved app or silent app downgrade),
  // fall back to posting the reply as the APP under today's pinned comment with explicit user credit.
  const attributedText = formatAppAttributedSuggestionComment(params.username, command);
  const runAppSubmit: SuggestAppCommentExecutor =
    params.appExecutor ??
    (async (opts) => {
      const created = await reddit.submitComment({
        id: opts.id as `t1_${string}`,
        text: opts.text,
        runAs: 'APP',
      });
      return {
        id: created.id,
        authorName: created.authorName,
      };
    });

  try {
    const appCreated = await runAppSubmit({
      id: candidatePinnedId,
      text: attributedText,
      runAs: 'APP',
    });
    console.info(
      `[comment-info] flow=suggest user=${params.username} targetId=${candidatePinnedId} commentId=${appCreated.id} postedAs=APP fallbackFrom=${outcome.reason ?? 'user_blocked'}`
    );
    return {
      postedAs: 'APP',
      parentId: candidatePinnedId,
      commentId: appCreated.id,
      commentText: attributedText,
      reason: outcome.reason,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.warn(
      `[comment-error] flow=suggest user=${params.username} targetId=${candidatePinnedId} reason=app_fallback_failed userReason=${outcome.reason ?? 'unknown'} detail=${detail}`
    );
    return {
      postedAs: 'CLIPBOARD',
      parentId: null,
      commentId: null,
      commentText: command,
      reason: 'app_fallback_failed',
    };
  }
}

export async function pickTopChallengeSuggestionFromPost(
  postId: string
): Promise<CommunityChallengeSpec | null> {
  const candidateId = postId.startsWith('t3_') ? postId : `t3_${postId}`;
  if (!isT3(candidateId)) return null;
  try {
    const topLevelComments = await reddit
      .getComments({
        postId: candidateId,
        sort: 'top',
        limit: 100,
        pageSize: 100,
      })
      .all();

    const allComments = [...topLevelComments];
    const seenIds = new Set(topLevelComments.map((c) => c.id));

    // Also scan replies under the post's pinned daily results comment where !challenge replies live.
    const pinnedId = await redis.get(REDIS_KEYS.pinnedComment(candidateId)).catch(() => undefined);
    if (pinnedId && isT1(pinnedId)) {
      try {
        const pinnedComment = await reddit.getCommentById(pinnedId);
        const replies = await pinnedComment.replies.all();
        for (const r of replies) {
          if (!seenIds.has(r.id)) {
            seenIds.add(r.id);
            allComments.push(r);
          }
        }
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        console.warn(
          `[comment-error] flow=suggest-scan postId=${candidateId} pinnedCommentId=${pinnedId} reason=${detail}`
        );
      }
    }

    let best: CommunityChallengeSpec | null = null;
    for (const c of allComments) {
      if (c.removed || c.spam) continue;
      const author = c.authorName?.trim();
      if (!author || author === '[deleted]' || author === 'AutoModerator') continue;
      const parsed = parseAndValidateChallengeComment({
        body: c.body,
        authorUsername: author,
        authorUserId: c.authorId,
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
    const detail = err instanceof Error ? err.message : String(err);
    console.warn(`[comment-error] flow=suggest-scan postId=${candidateId} reason=${detail}`);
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

export type UserCustomPostExecutor = (opts: {
  subredditName: string;
  title: string;
  runAs: 'USER';
  userGeneratedContent: { text: string };
  postData: { customChallengeId: string };
  textFallback: { text: string };
}) => Promise<{ id: string; authorName?: string | undefined; delete?: (() => Promise<void>) | undefined }>;

export async function submitUserOnlyCustomChallengePost(params: {
  challengeId: string;
  hostUsername: string;
  ruleLabel: string;
  ruleDescription: string;
  hostTimeDisplay: string;
  allowRunAsUser: boolean;
  subredditNameOverride?: string | undefined;
  executor?: UserCustomPostExecutor | undefined;
}): Promise<{
  postedAs: 'USER' | 'LINK_FALLBACK';
  postId: string | null;
  postUrl: string | null;
  authorName: string | null;
}> {
  const subredditName = params.subredditNameOverride ?? context.subredditName;
  const title = `u/${params.hostUsername} challenges you: ${params.ruleLabel}`;
  const fallbackBody = `${title} (${params.ruleDescription}) — Target: ${params.hostTimeDisplay}.`;

  if (!subredditName || !params.allowRunAsUser) {
    return { postedAs: 'LINK_FALLBACK', postId: null, postUrl: null, authorName: null };
  }

  const exec: UserCustomPostExecutor =
    params.executor ?? ((opts) => reddit.submitCustomPost(opts));

  try {
    const post = await exec({
      subredditName,
      title,
      runAs: 'USER',
      userGeneratedContent: {
        text: fallbackBody,
      },
      postData: {
        customChallengeId: params.challengeId,
      },
      textFallback: {
        text: fallbackBody,
      },
    });
    const author = post.authorName?.trim();
    if (!author || author.toLowerCase() !== params.hostUsername.trim().toLowerCase()) {
      await post.delete?.().catch(() => undefined);
      return { postedAs: 'LINK_FALLBACK', postId: null, postUrl: null, authorName: null };
    }
    const postUrl = buildRedditPostPermalink(subredditName, post.id);
    return { postedAs: 'USER', postId: post.id, postUrl, authorName: author };
  } catch (err) {
    console.warn('[customChallenge] User custom post unavailable; falling back to link:', err);
    return { postedAs: 'LINK_FALLBACK', postId: null, postUrl: null, authorName: null };
  }
}
