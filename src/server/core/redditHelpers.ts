import { context, reddit, redis } from '@devvit/web/server';
import { isT1, isT3 } from '@devvit/shared-types/tid.js';
import { getDailyMetadata, getUtcMonthKey } from '../../shared/calendar';
import {
  applyCommunityChallengeToMetadata,
  buildWordleEmojiGrid,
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

/**
 * Ensures the daily post has one stickied app-authored results thread comment
 * and stores its `t1_...` comment ID in Redis per post.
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
    return null;
  }

  const redisKey = REDIS_KEYS.pinnedComment(candidatePostId);
  const existingId = await redis.get(redisKey);
  if (existingId && isT1(existingId)) {
    return existingId;
  }

  const initialBody = formatPinnedDailyResultsComment({
    postNumber: params.postNumber,
    formattedDate: params.formattedDate,
    soloName: params.soloName,
    soloRows: [],
    isFinal: false,
  });

  try {
    const comment = await reddit.submitComment({
      id: candidatePostId,
      text: initialBody,
      runAs: 'APP',
    });
    await comment.distinguish(true).catch((err) => {
      console.warn(`[pinned] Failed to distinguish/sticky ${comment.id}:`, err);
    });
    await redis.set(redisKey, comment.id, {
      expiration: new Date(Date.now() + BOARD_CONFIG.dailyKeyTtlSec * 1000),
    });
    return comment.id;
  } catch (err) {
    console.warn(`[pinned] Failed to create pinned results comment on ${candidatePostId}:`, err);
    return null;
  }
}

/**
 * Updates the stickied results comment with live Top 10 rows or freezes it as
 * Final results at UTC reset.
 */
export async function updatePinnedResultsComment(params: {
  postId: string;
  dayKey: string;
  postNumber: number;
  isFinal: boolean;
}): Promise<boolean> {
  const candidatePostId = params.postId.startsWith('t3_') ? params.postId : `t3_${params.postId}`;
  if (!isT3(candidatePostId)) {
    return false;
  }

  const frozenKey = REDIS_KEYS.pinnedFrozen(candidatePostId);
  const alreadyFrozen = await redis.get(frozenKey);
  if (alreadyFrozen === '1') {
    return false;
  }

  const baseDaily = getDailyMetadata(params.dayKey, params.postNumber);
  let soloName = baseDaily.solo.name;
  try {
    const overrideRaw = await redis.get(REDIS_KEYS.dailyChallengeOverride(params.dayKey));
    if (overrideRaw) {
      const spec = JSON.parse(overrideRaw) as CommunityChallengeSpec;
      soloName = applyCommunityChallengeToMetadata(baseDaily, spec).solo.name;
    }
  } catch {
    // Use default daily metadata
  }

  let commentId: string | null | undefined = await redis.get(
    REDIS_KEYS.pinnedComment(candidatePostId)
  );
  if ((!commentId || !isT1(commentId)) && !params.isFinal) {
    commentId = await ensurePinnedDailyResultsComment({
      postId: candidatePostId,
      dayKey: params.dayKey,
      postNumber: params.postNumber,
      soloName,
      formattedDate: baseDaily.formattedDate,
    });
  }
  if (!commentId || !isT1(commentId)) {
    return false;
  }

  const monthKey = getUtcMonthKey(params.dayKey);
  const [soloBoard, twistBoard] = await Promise.all([
    fetchBoard('today-solo', null, params.dayKey, monthKey),
    fetchBoard('today-twist', null, params.dayKey, monthKey),
  ]);
  const twist = getTwistForDay(params.dayKey);
  const body = formatPinnedDailyResultsComment({
    postNumber: params.postNumber,
    formattedDate: baseDaily.formattedDate,
    soloName,
    soloRows: soloBoard.rows.slice(0, 10),
    twistName: twist.name,
    twistRows: twistBoard.rows.slice(0, 10),
    isFinal: params.isFinal,
  });

  try {
    const existing = await reddit.getCommentById(commentId);
    await existing.edit({ text: body });
    if (params.isFinal) {
      await redis.set(frozenKey, '1', {
        expiration: new Date(Date.now() + BOARD_CONFIG.dailyKeyTtlSec * 1000),
      });
    }
    return true;
  } catch (err) {
    console.warn(`[pinned] Failed to update pinned results comment ${commentId}:`, err);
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
  executor?: UserCommentExecutor | undefined;
}): Promise<{ postedAs: 'USER' | 'CLIPBOARD'; commentId: string | null }> {
  if (!params.allowRunAsUser) {
    return { postedAs: 'CLIPBOARD', commentId: null };
  }
  if (!isT1(params.targetId) && !isT3(params.targetId)) {
    return { postedAs: 'CLIPBOARD', commentId: null };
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
        await created.delete().catch(() => undefined);
      }
      return { postedAs: 'CLIPBOARD', commentId: null };
    }
    return { postedAs: 'USER', commentId: created.id };
  } catch (err) {
    console.warn('[share] User comment unavailable; returning clipboard fallback:', err);
    return { postedAs: 'CLIPBOARD', commentId: null };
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
    return { postedAs: 'CLIPBOARD', parentId: null, targetType, commentText: core };
  }

  const outcome = await submitUserOnlyComment({
    targetId,
    text: core,
    expectedUsername: params.username,
    allowRunAsUser: params.allowRunAsUser,
    executor: params.executor,
  });

  return {
    postedAs: outcome.postedAs,
    parentId: outcome.postedAs === 'USER' ? targetId : null,
    targetType,
    commentText: core,
  };
}

export async function submitChallengeSuggestionComment(params: {
  postId: string;
  username: string;
  kind: 'solo' | 'duel';
  rule: SuggestedChallengeRule;
  limitSec: number;
  name?: string | undefined;
  allowRunAsUser: boolean;
  executor?: UserCommentExecutor | undefined;
}): Promise<{ postedAs: 'USER' | 'CLIPBOARD'; commentText: string }> {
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

  const outcome = await submitUserOnlyComment({
    targetId: candidateId,
    text: command,
    expectedUsername: params.username,
    allowRunAsUser: params.allowRunAsUser,
    executor: params.executor,
  });

  return {
    postedAs: outcome.postedAs,
    commentText: command,
  };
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
      const parsed = parseAndValidateChallengeComment({
        body: c.body.split('\n')[0] ?? c.body,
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
