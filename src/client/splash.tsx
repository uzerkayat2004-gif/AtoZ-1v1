import './index.css';

import { StrictMode, useEffect, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { createRoot } from 'react-dom/client';
import {
  canRunAsUser,
  context,
  getShareData,
  navigateTo,
  navigateToPost,
  requestExpandedMode,
  showToast,
} from '@devvit/web/client';
import { isT3 } from '@devvit/shared-types/tid.js';
import {
  Check,
  Clock,
  Copy,
  Crown,
  Flame,
  Ghost,
  Loader2,
  Lock,
  Play,
  Radio,
  Swords,
  Trophy,
  Users,
} from 'lucide-react';
import {
  formatLocalAndUtcTime,
  formatLocalTimeWithZone,
  formatUtcResetCountdown,
  getDailyMetadata,
  getNextUtcResetMs,
  getUtcDayKey,
} from '../shared/calendar';
import { readCustomChallengeIdFromPostData } from '../shared/challengeRouting';
import { buildPastDaySplashConfig } from '../shared/navigation';
import { formatRemainingTimeShort } from '../shared/cup';
import {
  buildFeedPreviewGhosts,
  mergeLeaderboardWithStoredGhosts,
} from '../shared/ghosts';
import {
  buildCustomChallengeSharePayload,
  generateChallengeJoinCode,
  isMobileBrowserOutsideRedditApp,
  readDevvitClientSignalsFromRuntime,
} from '../shared/shareLinks';
import type { InitPayload } from '../shared/types';
import { AvatarCircle } from './components/AvatarBadge';
import { CountryFlag } from './components/CountryFlag';
import { LiveGhostPreviewStrip } from './components/LiveGhostPreviewStrip';
import { Logo } from './components/Logo';
import { OpenInRedditAppCard } from './components/OpenInRedditAppCard';
import { apiClient } from './engine/apiClient';
import { copyTextToClipboard } from './engine/shareCard';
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

function resolveContextPostChallengeId(): string | null {
  try {
    return readCustomChallengeIdFromPostData(context?.postData);
  } catch {
    return null;
  }
}

function setLaunchIntent(intent: {
  tab: 'today' | '1v1' | 'cup' | 'rankings';
  autoStartSolo?: boolean | undefined;
  startTwist?: boolean | undefined;
  cupAction?: 'join' | 'watch-final' | undefined;
  inviteRoomCode?: string | undefined;
  customChallengeId?: string | undefined;
  autoStartChallenge?: boolean | undefined;
  autoJoinChallenge?: boolean | undefined;
  focusResults?: boolean | undefined;
  openChallengesHub?: boolean | undefined;
  viewFinalBoards?: boolean | undefined;
  playToday?: boolean | undefined;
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
  const [hostBusy, setHostBusy] = useState(false);
  const [hostCopied, setHostCopied] = useState(false);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [postDataChallengeId] = useState<string | null>(() => resolveContextPostChallengeId());
  const mobileBrowserOutsideApp = isMobileBrowserOutsideRedditApp(
    readDevvitClientSignalsFromRuntime(init?.clientPlatform)
  );

  useEffect(() => {
    let active = true;
    void apiClient
      .getInit(postDataChallengeId)
      .then((res) => {
        if (!active) return;
        const offset = res.serverNow - Date.now();
        setInit(res);
        setInitFailed(false);
        setClockOffsetMs(offset);
        setNowMs(Date.now() + offset);
        console.info(
          `[splash-preview] dayKey=${res.postDayKey} lbSolo=${res.boards['today-solo'].rows.length} customChallenge=${res.customChallenge?.challenge.id ?? 'none'}`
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
  }, [postDataChallengeId]);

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
  const pastSplash = isPastPost ? buildPastDaySplashConfig(daily.dayKey) : null;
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

  // Bottom tease prioritizes active streak; past-day posts always show final results wording
  let bottomLine = pastSplash ? pastSplash.bottomLine : 'Claim your spot on today’s board.';
  if (!pastSplash) {
    if (streak > 0) {
      bottomLine = `🔥 ${streak}-day streak. Don't break it.`;
    } else if (soloDone && soloMs !== null && king && soloRank !== 1) {
      const gapSec = Math.max(0.01, (soloMs - king.score) / 1000).toFixed(2);
      bottomLine = `You're ${gapSec}s off the crown.`;
    } else if (!king) {
      bottomLine = 'Claim today’s crown.';
    }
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
  const statsLabel = pastSplash
    ? pastSplash.statusLine
    : (racedCount < 5 ? 'Be one of the first today' : `${racedCount} raced today`) +
      (duelsCount >= 1 ? ` · ${duelsCount} ${duelsCount === 1 ? 'duel' : 'duels'} live` : '');

  const handleSplashPlayToday = (nativeEvent: MouseEvent) => {
    const todayPostId = init?.todayPostId ?? null;
    const currentPostId = init?.postId ?? null;
    if (todayPostId && todayPostId !== currentPostId) {
      const t3Id = todayPostId.startsWith('t3_') ? todayPostId : `t3_${todayPostId}`;
      if (isT3(t3Id)) {
        try {
          navigateToPost(t3Id, { presentation: 'expanded' });
          return;
        } catch {
          // fall through to URL / expanded today launch
        }
      }
    }
    if (init?.todayPostUrl && todayPostId && todayPostId !== currentPostId) {
      try {
        navigateTo(init.todayPostUrl);
        return;
      } catch {
        // fall through to expanded today launch
      }
    }
    setLaunchIntent({ tab: 'today', playToday: true });
    safeExpandGame(nativeEvent);
  };

  const sharedTokens = readSharedInviteTokens();
  const customChallenge = init?.customChallenge ?? null;
  const activeChallengeIdHint =
    customChallenge?.challenge.id ??
    init?.postCustomChallengeId ??
    postDataChallengeId ??
    sharedTokens.challengeId;
  const activeInviteCode = sharedTokens.roomCode ?? init?.inviteRoomCode ?? null;

  if (!initDone && activeChallengeIdHint) {
    return (
      <div
        className="dot-matrix flex min-h-dvh w-full flex-col items-center justify-center gap-2.5 bg-[var(--color-bg)] px-4 py-3 text-ink"
        data-testid="splash-custom-challenge-loading"
      >
        <Logo compact />
        <div className="inline-flex items-center gap-2 rounded-full border border-line bg-white/85 px-3.5 py-1.5 text-xs font-bold text-ink-2 dark:bg-[#1E1D1B]">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
          Loading challenge...
        </div>
      </div>
    );
  }

  if (customChallenge) {
    const ch = customChallenge.challenge;
    const isLiveMode = ch.mode === 'live';
    const viewerInChallenge =
      customChallenge.viewerIsHost || customChallenge.viewerJoinStatus === 'approved';
    const showFullToViewer = customChallenge.isFull && !viewerInChallenge;
    const isUnavailable =
      customChallenge.isClosed || customChallenge.isExpired || showFullToViewer;
    const closedStatusText = customChallenge.isExpired
      ? 'This challenge has expired.'
      : showFullToViewer
        ? 'This challenge is full.'
        : 'This challenge is closed.';
    const joinCode = ch.joinCode ?? generateChallengeJoinCode(ch.id);

    const handleSplashCopyLink = async (e: ReactMouseEvent<HTMLButtonElement>) => {
      setHostBusy(true);
      try {
        let targetPostId = ch.postId;
        let targetPostUrl = ch.postUrl;
        if (!targetPostId && customChallenge.viewerIsHost) {
          let allowRunAsUser = true;
          try {
            allowRunAsUser = await canRunAsUser(e.nativeEvent);
          } catch {
            allowRunAsUser = false;
          }
          const pub = await apiClient.publishCustomChallengePost({
            challengeId: ch.id,
            allowRunAsUser,
          });
          targetPostId = pub.postId;
          targetPostUrl = pub.postUrl;
          if (pub.view) {
            setInit((prev) => (prev ? { ...prev, customChallenge: pub.view } : prev));
          }
        }
        const payload = buildCustomChallengeSharePayload({
          title: customChallenge.title,
          ruleLabel: ch.ruleLabel,
          hostUsername: ch.hostUsername,
          hostTimeMs: ch.hostTimeMs,
          timeLeftLabel: customChallenge.timeLeftLabel,
          postId: targetPostId,
          postUrl: targetPostUrl,
          joinCode,
          mainPostUrl: init?.todayPostUrl,
          subredditName: init?.subredditName,
        });
        await copyTextToClipboard(payload.copyLink);
        setHostCopied(true);
        showToast({
          appearance: 'success',
          text: payload.isPostPermalink
            ? 'Challenge Reddit link copied!'
            : `Join code ${joinCode} copied!`,
        });
        window.setTimeout(() => setHostCopied(false), 1800);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Unable to copy challenge link.');
      } finally {
        setHostBusy(false);
      }
    };

    const handleSplashCloseChallenge = async () => {
      setHostBusy(true);
      try {
        const res = await apiClient.closeCustomChallenge(ch.id);
        setInit((prev) => (prev ? { ...prev, customChallenge: res.view } : prev));
        showToast('Challenge closed.');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Unable to close challenge.');
      } finally {
        setHostBusy(false);
      }
    };

    return (
      <div
        className="dot-matrix flex min-h-dvh w-full flex-col justify-between gap-2 bg-[var(--color-bg)] px-4 py-3 text-ink"
        data-testid="splash-custom-challenge"
      >
        {/* Top bar: Logo + Mode & Status */}
        <div className="mx-auto flex w-full max-w-lg items-center justify-between gap-2">
          <Logo compact />
          <div className="flex shrink-0 items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full border border-line bg-white/80 px-2 py-0.5 font-mono text-[10px] font-bold text-ink-2 dark:bg-[#22201D]">
              {isLiveMode ? <Radio className="h-3 w-3 text-accent" /> : <Ghost className="h-3 w-3 text-accent" />}
              {isLiveMode ? 'Live' : 'Ghost'}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-extrabold ${
                isUnavailable
                  ? 'bg-rose-500/15 text-danger'
                  : ch.status === 'live-racing'
                    ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                    : 'bg-emerald-500/15 text-win'
              }`}
              data-testid="splash-challenge-status"
            >
              {customChallenge.isExpired
                ? 'Expired'
                : customChallenge.isClosed
                  ? 'Closed'
                  : showFullToViewer
                    ? 'Full'
                    : customChallenge.isFull &&
                        !customChallenge.viewerIsHost &&
                        customChallenge.viewerJoinStatus === 'approved'
                      ? "You're in"
                      : ch.status === 'live-racing'
                        ? 'Live Now'
                        : 'Open'}
            </span>
          </div>
        </div>

        {/* Challenge Card: Host name, Rule, Time left, Players */}
        <div className="mx-auto w-full max-w-lg space-y-2.5 rounded-2xl border border-line bg-white/90 p-3.5 shadow-2xs dark:bg-[#1E1D1B]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <AvatarCircle
                username={ch.hostUsername}
                snoovatarUrl={ch.hostSnoovatarUrl}
                size="xs"
              />
              <span className="truncate text-xs font-extrabold text-ink" data-testid="splash-challenge-host">
                u/{ch.hostUsername}
              </span>
              <span className="rounded-full bg-accent/15 px-1.5 py-0.5 font-mono text-[9px] font-extrabold text-accent">
                HOST
              </span>
            </div>
            <span className="shrink-0 font-mono text-[10px] font-bold text-ink-3">
              Code {joinCode}
            </span>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div
                className="font-mono text-[11px] font-extrabold uppercase tracking-wider text-accent"
                data-testid="splash-challenge-rule"
              >
                ⚔️ {ch.ruleLabel} · {formatLimitSeconds(ch.limitMs)} limit
              </div>
              {ch.editedAt && (
                <span
                  className="rounded-full bg-black/5 px-2 py-0.5 font-mono text-[9.5px] font-bold text-ink-3 dark:bg-white/8"
                  data-testid="splash-challenge-edited-label"
                >
                  Edited · {formatLocalTimeWithZone(ch.editedAt)}
                </span>
              )}
            </div>
            <h1 className="mt-0.5 text-sm font-extrabold text-ink sm:text-base" data-testid="splash-challenge-title">
              {customChallenge.title}
            </h1>
            <p className="mt-0.5 text-xs font-medium text-ink-2">
              {ch.customDescription ? `${ch.customDescription} · ` : ''}
              {ch.ruleDescription}
              {ch.hostTimeMs !== null ? (
                <>
                  {' '}
                  · Target:{' '}
                  <strong className="font-mono text-ink">{formatMs(ch.hostTimeMs)}</strong>
                </>
              ) : isLiveMode ? (
                ' · Real-time lobby race'
              ) : null}
            </p>
            {ch.rulesChangedResetAt && (
              <div
                className="mt-1 inline-flex rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-extrabold text-amber-700 dark:text-amber-300"
                data-testid="splash-challenge-board-reset-badge"
              >
                Rules changed · board reset
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="subtile flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-bold text-ink">
              <Clock className="h-3.5 w-3.5 shrink-0 text-accent" />
              <span className="font-mono text-[11px]" data-testid="splash-challenge-time-left">
                {customChallenge.timeLeftLabel}
              </span>
            </div>
            <div className="subtile flex flex-1 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-bold text-ink">
              <Users className="h-3.5 w-3.5 shrink-0 text-accent" />
              <span
                className="font-mono text-[10.5px] leading-tight sm:text-[11px]"
                data-testid="splash-challenge-players"
              >
                {customChallenge.slotsLabel}
              </span>
            </div>
          </div>

          {customChallenge.leaderBannerText && (
            <div
              className="flex items-center justify-between gap-2 rounded-xl border border-amber-400/35 bg-amber-500/12 px-2.5 py-1.5 text-[11px] font-extrabold text-amber-800 dark:text-amber-200"
              data-testid="splash-challenge-leader-banner"
            >
              <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                <Crown className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                <span className="truncate">{customChallenge.leaderBannerText}</span>
              </span>
              {customChallenge.isNewLeaderRecent && (
                <span className="shrink-0 rounded-full bg-amber-500/20 px-1.5 py-0.5 font-mono text-[9px] font-extrabold text-amber-700 dark:text-amber-300">
                  New leader
                </span>
              )}
            </div>
          )}

          {customChallenge.viewerIsHost &&
            customChallenge.hostBeatenByUsername &&
            customChallenge.hostBeatenByTimeMs !== null && (
              <div
                className="rounded-xl border border-amber-500/35 bg-amber-500/12 px-2.5 py-1.5 text-center text-[11px] font-extrabold text-amber-900 dark:text-amber-200"
                data-testid="splash-host-beaten-banner"
              >
                You&apos;ve been beaten by u/{customChallenge.hostBeatenByUsername} (
                {formatMs(customChallenge.hostBeatenByTimeMs)})
              </div>
            )}

          {!customChallenge.viewerIsHost &&
            customChallenge.viewerJoinStatus === 'approved' &&
            !customChallenge.isClosed &&
            !customChallenge.isExpired && (
              <div
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-extrabold text-emerald-800 dark:text-emerald-200"
                data-testid="splash-joined-status"
              >
                <span>
                  You&apos;re in ·{' '}
                  {customChallenge.viewerBestTimeMs !== null
                    ? formatMs(customChallenge.viewerBestTimeMs)
                    : 'Ready to play'}
                </span>
                {customChallenge.viewerRank !== null && (
                  <span className="font-mono">Rank #{customChallenge.viewerRank}</span>
                )}
              </div>
            )}

          {isUnavailable && (
            <div
              className="rounded-xl bg-rose-500/12 px-3 py-1.5 text-center text-xs font-extrabold text-danger"
              data-testid="splash-challenge-closed-banner"
            >
              {closedStatusText}
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="mx-auto flex w-full max-w-lg flex-col gap-2">
          {customChallenge.viewerIsHost ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={hostBusy}
                  onClick={(e) => void handleSplashCopyLink(e)}
                  className="btn btn-secondary w-full"
                  data-testid="splash-host-copy-link-btn"
                >
                  {hostCopied ? <Check className="h-4 w-4 text-win" /> : <Copy className="h-4 w-4" />}
                  {hostCopied ? 'Copied' : 'Copy Link'}
                </button>
                {ch.status !== 'closed' && !customChallenge.isExpired ? (
                  <button
                    type="button"
                    disabled={hostBusy}
                    onClick={() => void handleSplashCloseChallenge()}
                    className="btn btn-secondary w-full text-danger"
                    data-testid="splash-host-close-btn"
                  >
                    <Lock className="h-4 w-4" />
                    Close
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={(e) => {
                      setLaunchIntent({
                        tab: 'today',
                        customChallengeId: ch.id,
                        focusResults: true,
                      });
                      safeExpandGame(e.nativeEvent);
                    }}
                    className="btn btn-primary w-full"
                    data-testid="splash-see-results-btn"
                  >
                    <Trophy className="h-4 w-4" />
                    See results
                  </button>
                )}
              </div>

              {ch.status !== 'closed' && !customChallenge.isExpired && (
                <button
                  type="button"
                  onClick={(e) => {
                    setLaunchIntent({
                      tab: 'today',
                      customChallengeId: ch.id,
                    });
                    safeExpandGame(e.nativeEvent);
                  }}
                  className="btn btn-primary btn-lg w-full"
                  data-testid="splash-host-open-btn"
                >
                  <Swords className="h-4 w-4" />
                  {customChallenge.hostBeatenByUsername && !isLiveMode
                    ? 'Take it back'
                    : isLiveMode
                      ? 'Open Live Lobby'
                      : ch.status === 'awaiting-host'
                        ? 'Set Your Time'
                        : 'Open Challenge'}
                </button>
              )}
            </>
          ) : isUnavailable ? (
            <button
              type="button"
              onClick={(e) => {
                setLaunchIntent({
                  tab: 'today',
                  customChallengeId: ch.id,
                  focusResults: true,
                });
                safeExpandGame(e.nativeEvent);
              }}
              className="btn btn-primary btn-lg w-full"
              data-testid="splash-see-results-btn"
            >
              <Trophy className="h-4 w-4" />
              See results
            </button>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                setLaunchIntent({
                  tab: 'today',
                  customChallengeId: ch.id,
                  autoStartChallenge: !isLiveMode && (!ch.approveJoiners || customChallenge.viewerJoinStatus === 'approved'),
                  autoJoinChallenge: isLiveMode && (!ch.approveJoiners || customChallenge.viewerJoinStatus === 'approved'),
                });
                safeExpandGame(e.nativeEvent);
              }}
              className="btn btn-primary btn-lg w-full"
              data-testid="splash-start-challenge-btn"
            >
              <Play className="h-4 w-4 fill-current" />
              {customChallenge.viewerJoinStatus === 'approved' &&
              customChallenge.viewerBestTimeMs !== null
                ? 'Play again'
                : 'Start challenge'}
            </button>
          )}

          {mobileBrowserOutsideApp && (
            <OpenInRedditAppCard
              postUrl={ch.postUrl ?? init?.todayPostUrl}
              subredditName={init?.subredditName ?? 'atoz_1v1_dev'}
              compact={!expandFailed && !initFailed}
            />
          )}
          {!mobileBrowserOutsideApp && (expandFailed || initFailed) && (
            <p className="text-center text-[11px] font-semibold text-ink-3" data-testid="splash-retry-hint">
              Tap Open / Start again if the challenge view did not expand.
            </p>
          )}
        </div>
      </div>
    );
  }

  if (initDone && activeChallengeIdHint && !customChallenge) {
    return (
      <div
        className="dot-matrix flex min-h-dvh w-full flex-col justify-between gap-2 bg-[var(--color-bg)] px-4 py-3 text-ink"
        data-testid="splash-custom-challenge-missing"
      >
        <div className="mx-auto flex w-full max-w-lg items-center justify-between gap-2">
          <Logo compact />
          <span className="rounded-full bg-rose-500/15 px-2.5 py-0.5 font-mono text-[10px] font-extrabold text-danger">
            Closed / Expired
          </span>
        </div>
        <div className="mx-auto w-full max-w-lg rounded-2xl border border-line bg-white/90 p-4 text-center shadow-2xs dark:bg-[#1E1D1B]">
          <h1 className="text-base font-extrabold text-ink">Challenge unavailable</h1>
          <p className="mt-1 text-xs font-medium text-ink-2">
            This custom challenge has expired or is no longer active.
          </p>
        </div>
        <div className="mx-auto w-full max-w-lg">
          <button
            type="button"
            onClick={(e) => {
              setLaunchIntent({ tab: 'today', openChallengesHub: true });
              safeExpandGame(e.nativeEvent);
            }}
            className="btn btn-primary btn-lg w-full"
          >
            <Swords className="h-4 w-4" />
            Open Challenges Hub
          </button>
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
          <span>{pastSplash ? pastSplash.statusLine : 'Type A to Z. Faster than everyone.'}</span>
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
          {pastSplash ? `⚔️ 1v1: ${duelHookText}` : `⚔️ 1v1 today: ${duelHookText}`}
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
                    {pastSplash
                      ? `👑 You won · ${king.displayValue}`
                      : `👑 You hold the crown · ${king.displayValue}`}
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
                    {pastSplash ? `${pastSplash.kingPrefix} u/${king.username}` : `Dethrone u/${king.username}`}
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
                {pastSplash ? pastSplash.emptyKingLabel : 'Be the first today'}
              </span>
              <span className="shrink-0 whitespace-nowrap font-mono text-[10px] font-bold text-accent">
                {pastSplash ? pastSplash.emptyKingBadge : 'Crown open'}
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
                {pastSplash ? `#2 · ${pastSplash.emptySlotLabel}` : '#2 · Open, claim it'}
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
                {pastSplash ? `#3 · ${pastSplash.emptySlotLabel}` : '#3 · Open, claim it'}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Stats Strip + 2 Big Buttons */}
      <div className="mx-auto w-full max-w-lg space-y-1.5">
        <div
          className="flex items-center justify-between gap-2 px-1 font-mono text-[10px] font-bold text-ink-3"
          data-testid="splash-stats-strip"
        >
          <span>{statsLabel}</span>
          {soloDone && soloMs !== null && (
            <span className="shrink-0 whitespace-nowrap text-win">
              {pastSplash ? `Final: ${formatMs(soloMs)}` : `Your time: ${formatMs(soloMs)}`}
              {soloRank !== null ? ` · #${soloRank}` : ''}
            </span>
          )}
        </div>

        {pastSplash ? (
          <div className="grid grid-cols-2 gap-2" data-testid="splash-past-actions">
            <button
              type="button"
              onClick={(e) => {
                setLaunchIntent({ tab: 'rankings', viewFinalBoards: true });
                safeExpandGame(e.nativeEvent);
              }}
              className="btn btn-secondary w-full py-2 text-xs sm:text-sm"
              data-testid="splash-view-final-boards-btn"
            >
              <Trophy className="h-4 w-4" />
              {pastSplash.primaryButtonLabel}
            </button>

            <button
              type="button"
              onClick={(e) => handleSplashPlayToday(e.nativeEvent)}
              className="btn btn-primary w-full py-2 text-xs sm:text-sm"
              data-testid="splash-play-today-btn"
            >
              <Play className="h-4 w-4 fill-current" />
              {pastSplash.secondaryButtonLabel}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={(e) => {
                setLaunchIntent({ tab: 'today', autoStartSolo: true });
                safeExpandGame(e.nativeEvent);
              }}
              className="btn btn-primary w-full py-2 text-xs sm:text-sm"
            >
              <Play className="h-4 w-4 fill-current" />
              {soloDone ? 'Beat your time' : 'Race Solo'}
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
        )}
      </div>

      {mobileBrowserOutsideApp && (
        <div className="mx-auto w-full max-w-lg pt-1">
          <OpenInRedditAppCard
            postUrl={init?.todayPostUrl}
            subredditName={init?.subredditName ?? 'atoz_1v1_dev'}
            compact={!expandFailed && !initFailed}
          />
        </div>
      )}
      {!mobileBrowserOutsideApp && (expandFailed || initFailed) && (
        <p className="mx-auto max-w-lg pt-1 text-center text-[11px] font-semibold text-ink-3" data-testid="splash-retry-hint">
          Tap a mode button above again if the post did not expand.
        </p>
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
