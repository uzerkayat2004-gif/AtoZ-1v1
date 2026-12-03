import './index.css';

import { lazy, StrictMode, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  context,
  getShareData,
  navigateTo,
  navigateToPost,
  requestExpandedMode,
} from '@devvit/web/client';
import { isT3 } from '@devvit/shared-types/tid.js';
import { readCustomChallengeIdFromPostData } from '../shared/challengeRouting';
import { selectToday1v1Top3, SPLASH_1V1_EMPTY_TEXT } from '../shared/splashFeed';
import {
  formatShortUtcDate,
  formatUtcResetCountdownShort,
  getUtcDayKeyNow,
} from '../shared/timeFormat';
import type { DevvitClientPlatform, InitPayload } from '../shared/types';
import type { SplashLaunchIntent } from './components/SplashCustomChallengeCard';
import { Logo } from './components/Logo';
import { resolveRuntimeSubredditName } from './utils/subreddit';
import { applyThemeClass } from './utils/theme';

const SplashCustomChallengeCard = lazy(() => import('./components/SplashCustomChallengeCard'));
const OpenInRedditAppCard = lazy(() =>
  import('./components/OpenInRedditAppCard').then((m) => ({ default: m.OpenInRedditAppCard }))
);

async function splashFetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!res.ok) {
    const msg =
      parsed && typeof parsed === 'object' && 'error' in parsed && typeof parsed.error === 'string'
        ? parsed.error
        : `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return parsed as T;
}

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

function detectMobileBrowserOutsideApp(serverPlatform?: DevvitClientPlatform | null): boolean {
  if (serverPlatform === 'android-app' || serverPlatform === 'ios-app') return false;
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  if (!isMobileUa) return false;
  if (/Reddit\/|RedditApp|AndroidApp|iOSApp|DevvitWebView|wv\)/i.test(ua)) return false;
  const w = window as unknown as Record<string, unknown>;
  if (w['devvit'] || w['ReactNativeWebView'] || w['webkit']) {
    if (w['devvit'] || w['ReactNativeWebView']) return false;
    const wk = w['webkit'] as { messageHandlers?: unknown } | undefined;
    if (wk?.messageHandlers) return false;
  }
  return serverPlatform === 'shreddit-web' || !serverPlatform;
}

function resolveContextPostChallengeId(): string | null {
  try {
    return readCustomChallengeIdFromPostData(context?.postData);
  } catch {
    return null;
  }
}

function setLaunchIntent(intent: SplashLaunchIntent): void {
  try {
    window.localStorage.setItem('atoz:ui:launchIntent', JSON.stringify(intent));
  } catch {
    // ignore storage errors
  }
}

function readSharedInviteTokens(): { roomCode: string | null; challengeId: string | null } {
  try {
    const raw = getShareData()?.trim() ?? '';
    if (raw.startsWith('challenge:')) {
      return { roomCode: null, challengeId: raw.slice('challenge:'.length).trim() || null };
    }
    if (raw.length === 5 && /^[A-Z0-9]{5}$/i.test(raw)) {
      return { roomCode: raw.toUpperCase(), challengeId: null };
    }
  } catch {
    // ignore
  }
  return { roomCode: null, challengeId: null };
}

function SplashAvatar({
  username,
  snoovatarUrl,
}: {
  username: string;
  snoovatarUrl?: string | null | undefined;
}) {
  const [failed, setFailed] = useState(false);
  const src = snoovatarUrl?.trim() || null;
  if (src && !failed) {
    return (
      <img
        src={src}
        alt={`u/${username}`}
        onError={() => setFailed(true)}
        className="h-5 w-5 shrink-0 rounded-full border border-slate-200 bg-white object-cover dark:border-white/15 dark:bg-[#262522]"
      />
    );
  }
  return (
    <span
      className="inline-flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded-full border border-orange-500/40 bg-[#FF4500]"
      aria-label={`u/${username}`}
    >
      <svg viewBox="0 0 32 32" className="h-full w-full" aria-hidden="true">
        <circle cx="16" cy="16" r="16" fill="#FF4500" />
        <ellipse cx="16" cy="18.2" rx="8.8" ry="6.7" fill="#FFFFFF" />
        <circle cx="12.6" cy="17.2" r="1.5" fill="#FF4500" />
        <circle cx="19.4" cy="17.2" r="1.5" fill="#FF4500" />
      </svg>
    </span>
  );
}

function ClockIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  );
}

function SwordsIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <polyline points="14.5 17.5 3 6 3 3 6 3 17.5 14.5" />
      <line x1="13" y1="19" x2="19" y2="13" />
      <line x1="16" y1="16" x2="20" y2="20" />
      <polyline points="14.5 6.5 18 3 21 3 21 6 17.5 9.5" />
      <line x1="5" y1="14" x2="9" y2="18" />
      <line x1="4" y1="20" x2="7" y2="17" />
    </svg>
  );
}

function TimerIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <line x1="10" y1="2" x2="14" y2="2" />
      <line x1="12" y1="14" x2="15" y2="11" />
      <circle cx="12" cy="14" r="8" />
    </svg>
  );
}

function TrophyIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
      <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
      <path d="M4 22h16" />
      <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
      <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
      <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
    </svg>
  );
}

function PlayIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <polygon points="6 3 20 12 6 21 6 3" />
    </svg>
  );
}

export function Splash() {
  const [init, setInit] = useState<InitPayload | null>(null);
  const [initDone, setInitDone] = useState(false);
  const [initFailed, setInitFailed] = useState(false);
  const [expandFailed, setExpandFailed] = useState(false);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [postDataChallengeId] = useState<string | null>(() => resolveContextPostChallengeId());
  const mobileBrowserOutsideApp = detectMobileBrowserOutsideApp(init?.clientPlatform);

  useEffect(() => {
    let active = true;
    const url = postDataChallengeId
      ? `/api/init?challenge=${encodeURIComponent(postDataChallengeId)}`
      : '/api/init';
    void splashFetchJson<InitPayload>(url, { cache: 'no-store' })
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

  const postDayKey = init?.postDaily.dayKey ?? getUtcDayKeyNow();
  const isPastPost = init?.isPastDayPost ?? false;
  const pastShortDate = isPastPost ? formatShortUtcDate(postDayKey) : null;
  const top1v1Rows = selectToday1v1Top3(init?.boards);
  const resetCountdown = formatUtcResetCountdownShort(nowMs);
  const resolvedSubreddit = resolveRuntimeSubredditName(init?.subredditName);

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
          Loading challenge...
        </div>
      </div>
    );
  }

  if (init && customChallenge) {
    return (
      <Suspense
        fallback={
          <div className="dot-matrix flex min-h-dvh w-full flex-col items-center justify-center gap-2.5 bg-[var(--color-bg)] px-4 py-3 text-ink">
            <Logo compact />
            <div className="rounded-full border border-line bg-white/85 px-3.5 py-1.5 text-xs font-bold text-ink-2 dark:bg-[#1E1D1B]">
              Loading challenge...
            </div>
          </div>
        }
      >
        <SplashCustomChallengeCard
          init={init}
          customChallenge={customChallenge}
          resolvedSubreddit={resolvedSubreddit}
          mobileBrowserOutsideApp={mobileBrowserOutsideApp}
          expandFailed={expandFailed}
          initFailed={initFailed}
          onUpdateCustomChallenge={(view) =>
            setInit((prev) => (prev ? { ...prev, customChallenge: view } : prev))
          }
          onSetLaunchIntent={setLaunchIntent}
          onExpandGame={safeExpandGame}
          fetchJson={splashFetchJson}
        />
      </Suspense>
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
          <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-xs font-bold text-danger">
            Unavailable
          </span>
        </div>

        <div className="mx-auto w-full max-w-lg space-y-2 rounded-2xl border border-line bg-white/90 p-4 text-center shadow-2xs dark:bg-[#1E1D1B]">
          <h1 className="text-base font-extrabold text-ink">Challenge unavailable</h1>
          <p className="text-xs font-medium text-ink-2">
            This challenge has expired, been removed, or is no longer active.
          </p>
        </div>

        <div className="mx-auto flex w-full max-w-lg flex-col gap-2">
          <button
            type="button"
            onClick={(e) => {
              setLaunchIntent({ tab: 'today', openChallengesHub: true });
              safeExpandGame(e.nativeEvent);
            }}
            className="btn btn-primary btn-lg w-full"
            data-testid="splash-open-challenges-hub-btn"
          >
            <SwordsIcon className="h-4 w-4" />
            Open Challenges Hub
          </button>
        </div>
      </div>
    );
  }

  // Daily Feed Card (v0.0.29): clean 4-part layout fitting phone (360px) & desktop with zero scroll
  return (
    <div
      className="dot-matrix flex min-h-dvh w-full items-center justify-center bg-[var(--color-bg)] px-3.5 py-3 text-ink"
      data-testid="splash-feed-card"
    >
      <div className="mx-auto flex w-full max-w-md flex-col gap-4">
        {/* 1. Header: Logo + AtoZ 1v1 + small Resets chip */}
        <header
          className="flex items-center justify-between gap-2"
          data-testid="splash-header"
        >
          <Logo compact />
          <span
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-white/85 px-2.5 py-1 text-xs font-semibold text-ink-2 dark:bg-[#22201D]"
            data-testid="splash-reset-chip"
          >
            <ClockIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
            {isPastPost ? (init?.postDaily.formattedDate ?? postDayKey) : resetCountdown}
          </span>
        </header>

        {/* 2. What it is */}
        <section className="space-y-2.5" data-testid="splash-what-it-is">
          <h1 className="text-lg font-extrabold leading-snug tracking-tight text-ink">
            Type A to Z faster than your rival.
          </h1>
          <ul className="space-y-1.5 text-sm font-medium text-ink-2">
            <li className="flex items-center gap-2.5">
              <SwordsIcon className="h-4 w-4 shrink-0 text-accent" />
              <span>1v1: race a real Redditor live</span>
            </li>
            <li className="flex items-center gap-2.5">
              <TimerIcon className="h-4 w-4 shrink-0 text-accent" />
              <span>Solo: beat the clock</span>
            </li>
            <li className="flex items-center gap-2.5">
              <TrophyIcon className="h-4 w-4 shrink-0 text-amber-500" />
              <span>Climb today&apos;s board</span>
            </li>
          </ul>
        </section>

        {/* 3. Today's 1v1 Top 3 (1v1 human winners ONLY) */}
        <section
          className="rounded-2xl border border-line bg-white/90 px-3.5 py-3 shadow-2xs dark:bg-[#1E1D1B]"
          data-testid="splash-1v1-top3"
        >
          <h2 className="text-xs font-bold uppercase tracking-wide text-ink-3">
            Today&apos;s 1v1 Top 3
          </h2>

          {top1v1Rows.length === 0 ? (
            <p
              className="mt-2 text-sm font-medium text-ink-2"
              data-testid="splash-1v1-empty"
            >
              {SPLASH_1V1_EMPTY_TEXT}
            </p>
          ) : (
            <ol className="mt-2 space-y-1.5" data-testid="splash-1v1-list">
              {top1v1Rows.map((entry) => (
                <li
                  key={`${entry.rank}-${entry.userId}`}
                  className="flex items-center justify-between gap-2.5 rounded-xl bg-black/[0.03] px-2.5 py-1.5 dark:bg-white/[0.04]"
                  data-testid={`splash-1v1-row-${entry.rank}`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span
                      className={`w-5 shrink-0 text-xs font-extrabold ${
                        entry.rank === 1
                          ? 'text-amber-600 dark:text-amber-300'
                          : 'text-ink-3'
                      }`}
                    >
                      #{entry.rank}
                    </span>
                    <SplashAvatar
                      username={entry.username}
                      snoovatarUrl={entry.snoovatarUrl}
                    />
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">
                      u/{entry.username}
                    </span>
                  </div>
                  <span className="shrink-0 text-sm font-bold tabular-nums text-ink">
                    {entry.displayValue}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>

        {/* 4. Buttons: 1v1 Me (big primary purple) + Race Solo (secondary) */}
        <section className="flex flex-col gap-2" data-testid="splash-actions">
          {isPastPost && pastShortDate ? (
            <>
              <button
                type="button"
                onClick={(e) => handleSplashPlayToday(e.nativeEvent)}
                className="btn btn-primary btn-lg w-full text-sm font-bold"
                data-testid="splash-play-today-btn"
              >
                <PlayIcon className="h-4 w-4" />
                Play today&apos;s challenge
              </button>
              <button
                type="button"
                onClick={(e) => {
                  setLaunchIntent({ tab: 'rankings', viewFinalBoards: true });
                  safeExpandGame(e.nativeEvent);
                }}
                className="btn btn-secondary w-full text-sm font-bold"
                data-testid="splash-final-boards-btn"
              >
                <TrophyIcon className="h-4 w-4" />
                See {pastShortDate} final boards
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={(e) => {
                  setLaunchIntent({
                    tab: '1v1',
                    ...(activeInviteCode ? { inviteRoomCode: activeInviteCode } : {}),
                  });
                  safeExpandGame(e.nativeEvent);
                }}
                className="btn btn-primary btn-lg w-full text-sm font-bold"
                data-testid="splash-1v1-btn"
              >
                <SwordsIcon className="h-4 w-4" />
                1v1 Me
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
                <PlayIcon className="h-4 w-4" />
                Race Solo
              </button>
            </>
          )}

          {mobileBrowserOutsideApp && (
            <Suspense fallback={null}>
              <OpenInRedditAppCard
                postUrl={init?.todayPostUrl}
                subredditName={resolvedSubreddit}
                compact={!expandFailed && !initFailed}
              />
            </Suspense>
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
