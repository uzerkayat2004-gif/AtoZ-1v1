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
  Ghost,
  Loader2,
  Lock,
  Play,
  Radio,
  Swords,
  Timer,
  Trophy,
  Users,
} from 'lucide-react';
import {
  formatLocalTimeWithZone,
  formatUtcResetCountdown,
  getDailyMetadata,
  getUtcDayKey,
} from '../shared/calendar';
import { readCustomChallengeIdFromPostData } from '../shared/challengeRouting';
import { buildPastDaySplashConfig } from '../shared/navigation';
import {
  buildCustomChallengeSharePayload,
  generateChallengeJoinCode,
  isMobileBrowserOutsideRedditApp,
  readDevvitClientSignalsFromRuntime,
} from '../shared/shareLinks';
import { selectToday1v1Top3, SPLASH_1V1_EMPTY_TEXT } from '../shared/splashFeed';
import type { InitPayload } from '../shared/types';
import { AvatarCircle } from './components/AvatarBadge';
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
  const top1v1Rows = selectToday1v1Top3(init?.boards);
  const resetCountdown = formatUtcResetCountdown(nowMs, false);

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

  const rankBadgeClass = (rank: 1 | 2 | 3) => {
    if (rank === 1) {
      return 'bg-amber-400/20 text-amber-700 dark:text-amber-300';
    }
    if (rank === 2) {
      return 'bg-slate-400/20 text-slate-700 dark:text-slate-300';
    }
    return 'bg-orange-400/20 text-orange-700 dark:text-orange-300';
  };

  return (
    <div
      className="dot-matrix flex min-h-dvh w-full flex-col justify-center bg-[var(--color-bg)] px-4 py-4 text-ink"
      data-testid="splash-feed-card"
    >
      <div className="mx-auto flex w-full max-w-lg flex-col gap-4">
        {/* 1. Header: Logo + Resets chip */}
        <header
          className="flex items-center justify-between gap-2"
          data-testid="splash-header"
        >
          <Logo compact />
          <span
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-white/85 px-2.5 py-1 text-xs font-semibold text-ink-2 dark:bg-[#22201D]"
            data-testid="splash-reset-chip"
          >
            <Clock className="h-3.5 w-3.5 shrink-0 text-accent" />
            {isPastPost ? daily.formattedDate : resetCountdown}
          </span>
        </header>

        {/* 2. What it is */}
        <section className="space-y-2.5" data-testid="splash-what-it-is">
          <h1 className="text-lg font-extrabold leading-snug tracking-tight text-ink">
            Type A to Z faster than your rival.
          </h1>
          <ul className="space-y-1.5 text-sm font-medium text-ink-2">
            <li className="flex items-center gap-2.5">
              <Swords className="h-4 w-4 shrink-0 text-accent" />
              <span>1v1: race a real Redditor live</span>
            </li>
            <li className="flex items-center gap-2.5">
              <Timer className="h-4 w-4 shrink-0 text-accent" />
              <span>Solo: beat the clock</span>
            </li>
            <li className="flex items-center gap-2.5">
              <Trophy className="h-4 w-4 shrink-0 text-accent" />
              <span>Climb today&apos;s board</span>
            </li>
          </ul>
        </section>

        {/* 3. Today's 1v1 Top 3 (1v1 humans ONLY, never bots or solo) */}
        <section
          className="rounded-2xl border border-line bg-white/90 px-4 py-3.5 shadow-2xs dark:bg-[#1E1D1B]"
          data-testid="splash-1v1-top3"
        >
          <h2 className="text-xs font-bold tracking-wide text-ink-2">
            Today&apos;s 1v1 Top 3
          </h2>
          {top1v1Rows.length > 0 ? (
            <ol className="mt-2.5 space-y-2" data-testid="splash-1v1-list">
              {top1v1Rows.map((row) => (
                <li
                  key={row.userId}
                  className="flex items-center justify-between gap-3"
                  data-testid={`splash-1v1-row-${row.rank}`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span
                      className={`inline-flex h-6 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${rankBadgeClass(row.rank)}`}
                    >
                      #{row.rank}
                    </span>
                    <AvatarCircle
                      username={row.username}
                      snoovatarUrl={row.snoovatarUrl}
                      size="xs"
                    />
                    <span
                      className="min-w-0 truncate text-sm font-semibold text-ink"
                      title={row.username}
                      data-testid={`splash-1v1-username-${row.rank}`}
                    >
                      {row.username}
                    </span>
                  </div>
                  <span
                    className="shrink-0 whitespace-nowrap text-sm font-bold tabular-nums text-ink"
                    data-testid={`splash-1v1-value-${row.rank}`}
                  >
                    {row.displayValue}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p
              className="mt-2 text-sm font-medium text-ink-2"
              data-testid="splash-1v1-empty"
            >
              {SPLASH_1V1_EMPTY_TEXT}
            </p>
          )}
        </section>

        {/* 4. Buttons */}
        <section className="flex flex-col gap-2.5" data-testid="splash-actions">
          {pastSplash ? (
            <div className="flex flex-col gap-2" data-testid="splash-past-actions">
              <button
                type="button"
                onClick={(e) => handleSplashPlayToday(e.nativeEvent)}
                className="btn btn-primary btn-lg w-full text-sm font-bold"
                data-testid="splash-play-today-btn"
              >
                <Play className="h-4 w-4 fill-current" />
                {pastSplash.secondaryButtonLabel}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  setLaunchIntent({ tab: 'rankings', viewFinalBoards: true });
                  safeExpandGame(e.nativeEvent);
                }}
                className="btn btn-secondary w-full text-sm font-bold"
                data-testid="splash-view-final-boards-btn"
              >
                <Trophy className="h-4 w-4" />
                {pastSplash.primaryButtonLabel}
              </button>
            </div>
          ) : (
            <>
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
                className="btn btn-primary btn-lg w-full text-sm font-bold"
                data-testid="splash-1v1-btn"
              >
                <Swords className="h-4 w-4" />
                {activeInviteCode ? `Join 1v1 (${activeInviteCode})` : '1v1 Me'}
              </button>

              <button
                type="button"
                onClick={(e) => {
                  setLaunchIntent({ tab: 'today', autoStartSolo: true });
                  safeExpandGame(e.nativeEvent);
                }}
                className="btn btn-secondary w-full text-sm font-bold"
                data-testid="splash-solo-btn"
              >
                <Play className="h-4 w-4 fill-current" />
                Race Solo
              </button>
            </>
          )}

          {mobileBrowserOutsideApp && (
            <OpenInRedditAppCard
              postUrl={init?.todayPostUrl}
              subredditName={init?.subredditName ?? 'atoz_1v1_dev'}
              compact={!expandFailed && !initFailed}
            />
          )}
          {!mobileBrowserOutsideApp && (expandFailed || initFailed) && (
            <p
              className="text-center text-xs font-medium text-ink-3"
              data-testid="splash-retry-hint"
            >
              Tap a button above again if the game did not open.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);
