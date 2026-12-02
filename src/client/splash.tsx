import './index.css';

import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { context, getShareData, requestExpandedMode } from '@devvit/web/client';
import { Clock, Crown, Flame, Play, Swords, Trophy, Users } from 'lucide-react';
import {
  formatLocalAndUtcTime,
  formatUtcResetCountdown,
  getDailyMetadata,
  getNextUtcResetMs,
  getUtcDayKey,
} from '../shared/calendar';
import { formatCustomChallengeExpiryLabel } from '../shared/customChallenge';
import { formatRemainingTimeShort } from '../shared/cup';
import {
  buildFeedPreviewGhosts,
  mergeLeaderboardWithStoredGhosts,
} from '../shared/ghosts';
import { isMobileBrowserOutsideRedditApp } from '../shared/shareLinks';
import type { InitPayload } from '../shared/types';
import { AvatarCircle } from './components/AvatarBadge';
import { CountryFlag } from './components/CountryFlag';
import { LiveGhostPreviewStrip } from './components/LiveGhostPreviewStrip';
import { Logo } from './components/Logo';
import { OpenInRedditAppCard } from './components/OpenInRedditAppCard';
import { apiClient } from './engine/apiClient';
import { formatLimitSeconds, formatMs } from './engine/typingEngine';
import { applyThemeClass } from './hooks/useUiPrefs';

function detectSplashTheme(): void {
  try {
    const saved = window.localStorage.getItem('atoz:ui:theme');
    if (saved === 'dark' || saved === 'light') {
      applyThemeClass(saved);
      return;
    }
  } catch {
    // ignore storage errors
  }
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  applyThemeClass(prefersDark ? 'dark' : 'light');
}

detectSplashTheme();

function resolveContextUsername(): string | null {
  try {
    return typeof context?.username === 'string' && context.username.length > 0
      ? context.username
      : null;
  } catch {
    return null;
  }
}

function setLaunchIntent(intent: {
  tab: 'today' | '1v1' | 'cup';
  autoStartSolo?: boolean | undefined;
  startTwist?: boolean | undefined;
  cupAction?: 'join' | 'watch-final' | undefined;
  inviteRoomCode?: string | undefined;
  customChallengeId?: string | undefined;
}) {
  try {
    window.localStorage.setItem('atoz:ui:launchIntent', JSON.stringify(intent));
  } catch {
    // ignore storage errors in restricted webviews
  }
}

function readSharedInviteTokens(): { roomCode: string | null; challengeId: string | null } {
  try {
    const share = getShareData()?.trim() ?? '';
    if (share.startsWith('challenge:')) {
      return { roomCode: null, challengeId: share.slice('challenge:'.length).trim() || null };
    }
    if (share.length === 5 && /^[A-Z0-9]{5}$/i.test(share)) {
      return { roomCode: share.toUpperCase(), challengeId: null };
    }
  } catch {
    // ignore shareData errors
  }
  return { roomCode: null, challengeId: null };
}

export function Splash() {
  const [init, setInit] = useState<InitPayload | null>(null);
  const [initDone, setInitDone] = useState(false);
  const [initFailed, setInitFailed] = useState(false);
  const [expandFailed, setExpandFailed] = useState(false);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const mobileBrowserOutsideApp = isMobileBrowserOutsideRedditApp();

  useEffect(() => {
    let active = true;
    void apiClient
      .getInit()
      .then((res) => {
        if (!active) return;
        const offset = res.serverNow - Date.now();
        setInit(res);
        setInitFailed(false);
        setClockOffsetMs(offset);
        setNowMs(Date.now() + offset);
        console.info(
          `[splash-preview] dayKey=${res.postDayKey} lbSolo=${res.boards['today-solo'].rows.length} topGhosts=${res.topGhosts.map((g) => `${g.username}:${g.totalMs}ms:bot=${Boolean(g.isBot)}`).join('|')}`
        );
      })
      .catch(() => {
        if (active) setInitFailed(true);
      })
      .finally(() => {
        if (active) setInitDone(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const safeExpandGame = (nativeEvent: MouseEvent) => {
    try {
      requestExpandedMode(nativeEvent, 'game');
    } catch {
      setExpandFailed(true);
    }
  };

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now() + clockOffsetMs);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [clockOffsetMs]);

  const fallbackDaily = getDailyMetadata(getUtcDayKey());
  const daily = init ? init.postDaily : fallbackDaily;
  const isPastPost = init?.isPastDayPost ?? false;
  const streak = init?.profile?.streak ?? 0;
  const username = init?.profile?.username ?? resolveContextUsername();
  const soloBoardRows = init?.boards['today-solo'].rows ?? [];
  const king = soloBoardRows[0] ?? null;
  const second = soloBoardRows[1] ?? null;
  const third = soloBoardRows[2] ?? null;

  const mergedRealGhosts = mergeLeaderboardWithStoredGhosts(
    init?.topGhosts ?? [],
    soloBoardRows,
    daily.solo.letterCount
  );
  const ghosts = buildFeedPreviewGhosts(mergedRealGhosts, daily.solo.letterCount, 3);
  const resetCountdown = formatUtcResetCountdown(nowMs, false);
  const resetZoneLabel = formatLocalAndUtcTime(getNextUtcResetMs(nowMs));

  const soloDone = Boolean(init?.soloStatus.completed && init.soloStatus.officialTimeMs !== null);
  const soloMs = init?.soloStatus.officialTimeMs ?? null;
  const soloRank = init?.soloStatus.rank ?? null;

  const isViewerKing = Boolean(
    king &&
      (king.isCurrentUser ||
        (username && king.username.toLowerCase() === username.toLowerCase()))
  );

  // Bottom tease prioritizes active streak; never repeats the King row's "Dethrone u/{name}" line
  let bottomLine = 'Claim your spot on today’s board.';
  if (streak > 0) {
    bottomLine = `🔥 ${streak}-day streak. Don't break it.`;
  } else if (soloDone && soloMs !== null && king && soloRank !== 1) {
    const gapSec = Math.max(0.01, (soloMs - king.score) / 1000).toFixed(2);
    bottomLine = `You're ${gapSec}s off the crown.`;
  } else if (!king) {
    bottomLine = 'Claim today’s crown.';
  }

  // Avoid repeating letter count / seconds on Triple Run when troll line already states it
  const trollMentionsCount = daily.trollLine
    .toLowerCase()
    .includes(String(daily.solo.letterCount));
  const soloHeadline =
    daily.solo.kind === 'triple-run' || trollMentionsCount
      ? `${daily.solo.name.toUpperCase()} · ${formatLimitSeconds(daily.solo.limitMs)} limit`
      : `${daily.solo.name.toUpperCase()} · ${daily.solo.letterCount} letters · ${formatLimitSeconds(daily.solo.limitMs)}`;

  const duelHookText =
    daily.duelHook.charAt(0).toUpperCase() === daily.duelHook.charAt(0) &&
    !/^(We|Your|You|Think|Say|Backwards|Three|3|52|A|The)\b/.test(daily.duelHook)
      ? daily.duelHook
      : daily.duelHook.replace(/^([A-Z])/, (m) => m.toLowerCase());

  const racedCount = init?.racedTodayCount ?? 0;
  const duelsCount = init?.liveDuelsCount ?? 0;
  const statsLabel =
    (racedCount < 5 ? 'Be one of the first today' : `${racedCount} raced today`) +
    (duelsCount >= 1 ? ` · ${duelsCount} ${duelsCount === 1 ? 'duel' : 'duels'} live` : '');

  const sharedTokens = readSharedInviteTokens();
  const customChallenge = init?.customChallenge ?? null;
  const activeInviteCode = sharedTokens.roomCode ?? init?.inviteRoomCode ?? null;

  if (customChallenge) {
    return (
      <div className="dot-matrix flex min-h-dvh w-full flex-col justify-between gap-2 bg-[var(--color-bg)] px-4 py-3 text-ink">
        <div className="mx-auto flex w-full max-w-lg items-center justify-between gap-2">
          <Logo compact />
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-line bg-white/80 px-2.5 py-0.5 font-mono text-[11px] font-bold text-ink-2 dark:bg-[#22201D]">
            <Users className="h-3 w-3 text-accent" />
            {customChallenge.slotsLabel}
          </span>
        </div>

        <div className="mx-auto w-full max-w-lg rounded-2xl border border-line bg-white/90 p-4 shadow-2xs dark:bg-[#1E1D1B]">
          <div className="font-mono text-[10px] font-extrabold uppercase tracking-wider text-accent">
            ⚔️ Custom Challenge · {customChallenge.challenge.ruleLabel}
          </div>
          <h1 className="mt-1 text-lg font-extrabold text-ink sm:text-xl">
            {customChallenge.title}
          </h1>
          <p className="mt-1 text-xs font-medium text-ink-2">
            {customChallenge.challenge.ruleDescription} · Time to beat:{' '}
            <strong className="font-mono text-ink">
              {customChallenge.challenge.hostTimeMs !== null
                ? formatMs(customChallenge.challenge.hostTimeMs)
                : 'Pending'}
            </strong>
          </p>
          <p className="mt-1.5 font-mono text-[11px] font-semibold text-ink-3">
            Closes: {formatCustomChallengeExpiryLabel(customChallenge.challenge.expiresAt)}
          </p>
        </div>

        <div className="mx-auto flex w-full max-w-lg flex-col gap-2">
          <button
            type="button"
            onClick={(e) => {
              setLaunchIntent({
                tab: 'today',
                customChallengeId: customChallenge.challenge.id,
              });
              safeExpandGame(e.nativeEvent);
            }}
            className="btn btn-primary btn-lg w-full"
          >
            <Swords className="h-4 w-4" />
            {customChallenge.isClosed
              ? 'View Challenge Standings'
              : customChallenge.challenge.approveJoiners
                ? 'Request to Join Challenge'
                : 'Join Challenge & Race Host Ghost'}
          </button>

          {(mobileBrowserOutsideApp || expandFailed || initFailed) && (
            <OpenInRedditAppCard
              postUrl={customChallenge.challenge.postUrl ?? init?.todayPostUrl}
              subredditName={init?.subredditName ?? 'atoz_1v1_dev'}
              compact={!expandFailed && !initFailed}
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="dot-matrix flex min-h-dvh w-full flex-col justify-between gap-0.5 bg-[var(--color-bg)] px-3 py-1 text-ink sm:px-4 sm:py-1.5">
      {/* Header + Tagline */}
      <div className="mx-auto w-full max-w-lg space-y-0.5">
        <div className="flex items-center justify-between gap-2">
          <Logo compact />
          <div className="flex shrink-0 items-center gap-1.5">
            {streak > 0 && (
              <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber-400/40 bg-amber-500/12 px-2 py-0.5 font-mono text-[11px] font-extrabold text-amber-700 dark:text-[#F5DFC9]">
                <Flame className="h-3 w-3 text-amber-500" />
                {streak}
              </span>
            )}
            <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-line bg-white/80 px-2.5 py-0.5 font-mono text-[11px] font-bold text-ink-2 dark:bg-[#22201D]">
              {isPastPost ? (
                daily.formattedDate
              ) : (
                <>
                  <Clock className="h-3 w-3 text-accent" />
                  {resetCountdown}
                </>
              )}
            </span>
          </div>
        </div>
        <p className="flex flex-wrap items-center justify-between gap-x-2 text-[11px] font-bold text-ink-2">
          <span>Type A to Z. Faster than everyone.</span>
          {!isPastPost && (
            <span className="font-mono text-[10px] font-semibold text-ink-3">
              Reset: {resetZoneLabel}
            </span>
          )}
        </p>
      </div>

      {/* Looping Live Race Preview Strip */}
      <div className="mx-auto w-full max-w-lg">
        <LiveGhostPreviewStrip
          ghosts={ghosts}
          limitMs={daily.solo.limitMs}
          compact
          loading={!initDone}
        />
      </div>

      {/* Challenge Headline + Troll Line + 1v1 Line */}
      <div className="mx-auto w-full max-w-lg rounded-2xl border border-line bg-white/85 px-3 py-1.5 shadow-2xs dark:bg-[#1E1D1B]">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[10px] font-extrabold uppercase tracking-wider text-accent">
            Day {daily.postNumber} · {daily.formattedDate}
          </span>
          {daily.communityAuthorUsername && (
            <span className="truncate rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[9.5px] font-extrabold text-amber-700 dark:text-amber-300">
              💡 Today&apos;s challenge by u/{daily.communityAuthorUsername}
            </span>
          )}
        </div>

        <div className="mt-0.5 text-base font-extrabold leading-snug tracking-tight text-ink sm:text-lg">
          {soloHeadline}
        </div>
        <div className="mt-0.5 text-[11px] font-semibold italic leading-snug text-ink-2">
          &ldquo;{daily.trollLine}&rdquo;
        </div>
        <div className="mt-0.5 text-[10px] font-bold leading-snug text-ink-3">
          ⚔️ 1v1 today: {duelHookText}
        </div>
        {(init?.cupSummary || init?.twistStatus) && !isPastPost && (
          <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 border-t border-line/70 pt-1 text-[10px]">
            {init.cupSummary && (
              <button
                type="button"
                onClick={(e) => {
                  setLaunchIntent({
                    tab: 'cup',
                    cupAction: init.cupSummary.grandFinalReadyToWatch
                      ? 'watch-final'
                      : init.cupSummary.canJoin && !init.cupSummary.joined
                        ? 'join'
                        : undefined,
                  });
                  safeExpandGame(e.nativeEvent);
                }}
                className="inline-flex cursor-pointer items-center gap-1 font-mono font-extrabold text-amber-600 hover:underline dark:text-amber-300"
              >
                <span>
                  🏆 Cup:{' '}
                  {init.cupSummary.grandFinalReadyToWatch
                    ? 'Watch Final'
                    : init.cupSummary.canJoin && !init.cupSummary.joined
                      ? `Join · ${formatRemainingTimeShort(init.cupSummary.windowEndAt - nowMs)}`
                      : `${init.cupSummary.phaseLabel}`}
                </span>
              </button>
            )}
            {init.twistStatus && (
              <button
                type="button"
                onClick={(e) => {
                  setLaunchIntent({ tab: 'today', startTwist: true });
                  safeExpandGame(e.nativeEvent);
                }}
                className="inline-flex cursor-pointer items-center gap-1 font-mono font-extrabold text-purple-600 hover:underline dark:text-purple-300"
              >
                <span>
                  🌀 Today&apos;s Twist: {init.twistStatus.twist.name} · Boss:{' '}
                  {init.twistStatus.boss.name}
                  {init.twistStatus.beatenByCount >= 5
                    ? ` (${init.twistStatus.beatenByCount} wins)`
                    : ''}
                </span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* King of the Post + #2/#3 */}
      <div className="mx-auto grid w-full max-w-lg grid-cols-1 gap-1.5 sm:grid-cols-[1.25fr_0.75fr]">
        <div className="subtile flex items-center justify-between gap-2 rounded-2xl px-3 py-1.5">
          {king ? (
            isViewerKing ? (
              <div className="flex w-full min-w-0 items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <AvatarCircle
                    username={king.username}
                    snoovatarUrl={king.snoovatarUrl}
                    size="xs"
                  />
                  <span className="truncate text-[11px] font-extrabold text-amber-600 dark:text-amber-300">
                    👑 You hold the crown · {king.displayValue}
                  </span>
                </div>
              </div>
            ) : (
              <>
                <div className="flex min-w-0 items-center gap-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-amber-400/25 text-amber-600 dark:text-amber-300">
                    <Crown className="h-3.5 w-3.5" />
                  </span>
                  <CountryFlag code={king.countryCode} size="inline" />
                  <AvatarCircle
                    username={king.username}
                    snoovatarUrl={king.snoovatarUrl}
                    size="xs"
                  />
                  <span className="truncate text-[11px] font-extrabold text-amber-600 dark:text-amber-300">
                    Dethrone u/{king.username}
                  </span>
                </div>
                <span className="shrink-0 font-mono text-sm font-extrabold text-ink">
                  {king.displayValue}
                </span>
              </>
            )
          ) : (
            <div className="flex w-full items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-ink-2">
                <Crown className="h-3.5 w-3.5 text-amber-500" />
                Be the first today
              </span>
              <span className="shrink-0 whitespace-nowrap font-mono text-[10px] font-bold text-accent">
                Crown open
              </span>
            </div>
          )}
        </div>

        <div className="subtile flex items-center justify-between gap-2 rounded-2xl px-2.5 py-2 text-[11px]">
          <div className="w-full space-y-0.5">
            {second ? (
              <div className="flex items-center justify-between gap-1">
                <span className="truncate font-semibold text-ink-2">#2 {second.username}</span>
                <span className="shrink-0 font-mono font-bold text-ink">
                  {second.displayValue}
                </span>
              </div>
            ) : (
              <div className="font-mono text-[10px] font-bold text-accent">
                #2 · Open, claim it
              </div>
            )}
            {third ? (
              <div className="flex items-center justify-between gap-1">
                <span className="truncate font-semibold text-ink-2">#3 {third.username}</span>
                <span className="shrink-0 font-mono font-bold text-ink">
                  {third.displayValue}
                </span>
              </div>
            ) : (
              <div className="font-mono text-[10px] font-bold text-accent">
                #3 · Open, claim it
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Stats Strip + 2 Big Buttons */}
      <div className="mx-auto w-full max-w-lg space-y-1.5">
        <div className="flex items-center justify-between gap-2 px-1 font-mono text-[10px] font-bold text-ink-3">
          <span>{statsLabel}</span>
          {soloDone && soloMs !== null && (
            <span className="shrink-0 whitespace-nowrap text-win">
              Your time: {formatMs(soloMs)}
              {soloRank !== null ? ` · #${soloRank}` : ''}
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={(e) => {
              setLaunchIntent({ tab: 'today', autoStartSolo: !isPastPost });
              safeExpandGame(e.nativeEvent);
            }}
            className="btn btn-primary w-full py-2 text-xs sm:text-sm"
          >
            {isPastPost ? (
              <>
                <Trophy className="h-4 w-4" />
                View Boards
              </>
            ) : (
              <>
                <Play className="h-4 w-4 fill-current" />
                {soloDone ? 'Beat your time' : 'Race Solo'}
              </>
            )}
          </button>

          <button
            type="button"
            onClick={(e) => {
              setLaunchIntent(
                activeInviteCode
                  ? { tab: '1v1', inviteRoomCode: activeInviteCode }
                  : { tab: '1v1' }
              );
              safeExpandGame(e.nativeEvent);
            }}
            className="btn btn-secondary w-full py-2 text-xs sm:text-sm"
          >
            <Swords className="h-4 w-4" />
            {activeInviteCode ? `Join 1v1 (${activeInviteCode})` : '1v1 Me'}
          </button>
        </div>
      </div>

      {(mobileBrowserOutsideApp || expandFailed || initFailed) && (
        <div className="mx-auto w-full max-w-lg pt-1">
          <OpenInRedditAppCard
            postUrl={init?.todayPostUrl}
            subredditName={init?.subredditName ?? 'atoz_1v1_dev'}
            compact={!expandFailed && !initFailed}
          />
        </div>
      )}

      {/* Bottom Avatar + Streak / Non-Duplicate Line */}
      <div className="mx-auto flex w-full max-w-lg items-center justify-between gap-2 px-0.5 text-xs">
        <div className="flex min-w-0 items-center gap-1.5">
          {username ? (
            <AvatarCircle
              username={username}
              snoovatarUrl={init?.profile?.snoovatarUrl}
              size="xs"
            />
          ) : null}
          <span className="truncate font-bold text-ink-2">{bottomLine}</span>
        </div>
        {username && (
          <span className="shrink-0 whitespace-nowrap font-mono text-[10px] font-semibold text-ink-3">
            u/{username}
          </span>
        )}
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);
