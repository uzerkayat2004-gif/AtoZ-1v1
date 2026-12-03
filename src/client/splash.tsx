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
import {
  buildSplashChallengePresentation,
  selectTodayChallengeStats,
  selectTodayChallengeTop3,
  selectViewerBestToday,
  SPLASH_STATS_EMPTY_TEXT,
  SPLASH_TODAY_EMPTY_TEXT,
} from '../shared/splashFeed';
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
        className="h-4 w-4 shrink-0 rounded-full border border-slate-200 bg-white object-cover dark:border-white/15 dark:bg-[#262522]"
      />
    );
  }
  return (
    <span
      className="inline-flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full border border-orange-500/40 bg-[#FF4500]"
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
    let inFlight = false;
    let lastFetchAt = 0;
    const url = postDataChallengeId
      ? `/api/init?challenge=${encodeURIComponent(postDataChallengeId)}`
      : '/api/init';

    const loadInit = (isRefresh: boolean) => {
      if (!active || inFlight) return;
      const now = Date.now();
      if (isRefresh && now - lastFetchAt < 2000) return;
      inFlight = true;
      lastFetchAt = now;
      void splashFetchJson<InitPayload>(url, { cache: 'no-store' })
        .then((res) => {
          if (!active) return;
          const offset = res.serverNow - Date.now();
          setInit(res);
          setInitFailed(false);
          setClockOffsetMs(offset);
          setNowMs(Date.now() + offset);
          if (!isRefresh) {
            console.info(
              `[splash-preview] dayKey=${res.postDayKey} lbSolo=${res.boards['today-solo'].rows.length} customChallenge=${res.customChallenge?.challenge.id ?? 'none'}`
            );
          }
        })
        .catch(() => {
          if (active && !isRefresh) setInitFailed(true);
        })
        .finally(() => {
          inFlight = false;
          if (active && !isRefresh) setInitDone(true);
        });
    };

    loadInit(false);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        loadInit(true);
      }
    };
    const onFocus = () => {
      loadInit(true);
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    const pollTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadInit(true);
      }
    }, 30_000);

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      window.clearInterval(pollTimer);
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
  const challengeHero = buildSplashChallengePresentation(init?.postDaily);
  const todayStats = selectTodayChallengeStats(init?.boards);
  const topChallengeRows = selectTodayChallengeTop3(init?.boards);
  const viewerBest = selectViewerBestToday(init);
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
        className="dot-matrix flex h-full w-full flex-col items-center justify-center gap-2.5 overflow-hidden bg-[var(--color-bg)] px-4 py-3 text-ink"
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
          <div className="dot-matrix flex h-full w-full flex-col items-center justify-center gap-2.5 overflow-hidden bg-[var(--color-bg)] px-4 py-3 text-ink">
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
        className="dot-matrix flex h-full w-full flex-col justify-between gap-2 overflow-hidden bg-[var(--color-bg)] px-4 py-3 text-ink"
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

  const BG_LETTERS = [
    { ch: 'A', cls: 'left-[4%] top-[6%] text-5xl', dur: '15s', delay: '0s', x: '10px', y: '-12px', rot: '-8deg' },
    { ch: 'Z', cls: 'right-[6%] top-[10%] text-6xl', dur: '18s', delay: '-4s', x: '-12px', y: '10px', rot: '10deg' },
    { ch: 'Q', cls: 'left-[8%] top-[44%] text-5xl', dur: '16s', delay: '-7s', x: '8px', y: '14px', rot: '6deg' },
    { ch: 'M', cls: 'right-[5%] top-[48%] text-5xl', dur: '19s', delay: '-2s', x: '-10px', y: '-14px', rot: '-6deg' },
    { ch: 'R', cls: 'left-[10%] bottom-[8%] text-5xl', dur: '17s', delay: '-9s', x: '12px', y: '-10px', rot: '9deg' },
    { ch: 'K', cls: 'right-[9%] bottom-[6%] text-6xl', dur: '14s', delay: '-5s', x: '-8px', y: '-12px', rot: '-10deg' },
  ] as const;

  const stripDurationSec = Math.max(3.6, challengeHero.patternTiles.length * 0.34);

  // Daily Feed Card (v0.0.33): No-scroll fixed-height layout fitting Devvit tall (512px) inline posts
  return (
    <div
      className="dot-matrix relative flex h-full w-full items-center justify-center overflow-hidden bg-[var(--color-bg)] px-3 py-[clamp(6px,1.6dvh,14px)] text-ink"
      data-testid="splash-feed-card"
    >
      {/* Soft CSS-only faint drifting letters background */}
      <div
        className="pointer-events-none absolute inset-0 overflow-hidden select-none"
        aria-hidden="true"
      >
        {BG_LETTERS.map((item) => (
          <span
            key={`${item.ch}-${item.cls}`}
            className={`splash-bg-letter absolute font-mono font-black text-accent opacity-[0.045] dark:opacity-[0.055] ${item.cls}`}
            style={
              {
                '--drift-dur': item.dur,
                '--drift-delay': item.delay,
                '--drift-x': item.x,
                '--drift-y': item.y,
                '--drift-rot': item.rot,
              } as Record<string, string>
            }
          >
            {item.ch}
          </span>
        ))}
      </div>

      <div
        className="relative z-10 mx-auto flex w-full max-w-md min-[520px]:max-w-[540px] flex-col gap-[clamp(5px,1.3dvh,10px)]"
        data-testid="splash-card-inner"
      >
        {/* 1. Header: Logo + AtoZ 1v1 + small Resets chip */}
        <header
          className="flex shrink-0 items-center justify-between gap-2"
          data-testid="splash-header"
        >
          <Logo compact />
          <span
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-line bg-white/85 px-2 py-0.5 text-[11px] font-semibold text-ink-2 dark:bg-[#22201D]"
            data-testid="splash-reset-chip"
          >
            <ClockIcon className="h-3 w-3 shrink-0 text-accent" />
            {isPastPost ? (init?.postDaily.formattedDate ?? postDayKey) : resetCountdown}
          </span>
        </header>

        {/* 2. Hero block: TODAY'S CHALLENGE + rule + CSS-only letter strip + 3 chips */}
        <section
          className="shrink-0 space-y-[clamp(4px,1dvh,7px)] rounded-2xl border border-line bg-white/90 px-3 py-[clamp(6px,1.5dvh,10px)] shadow-2xs dark:bg-[#1E1D1B]"
          data-testid="splash-hero-challenge"
        >
          <div className="space-y-0.5">
            <div className="font-mono text-[9.5px] font-extrabold uppercase leading-none tracking-widest text-accent">
              TODAY&apos;S CHALLENGE
            </div>
            <h1
              className="truncate text-[clamp(16px,3.6dvh,21px)] font-black leading-[1.12] tracking-tight text-ink"
              data-testid="splash-challenge-name"
            >
              {challengeHero.title}
            </h1>
            <p
              className="truncate text-[clamp(10.5px,2.1dvh,12.5px)] font-medium leading-[1.25] text-ink-2"
              data-testid="splash-challenge-rule"
            >
              {challengeHero.ruleLine}
            </p>
          </div>

          {/* CSS-only slow-looping animated letter pattern strip */}
          <div
            className="flex items-center justify-between gap-1 overflow-hidden"
            aria-label="Challenge typing pattern"
            data-testid="splash-letter-strip"
          >
            {challengeHero.patternTiles.map((ch, idx) => (
              <span
                key={`${idx}-${ch}`}
                className="splash-letter-tile flex h-[clamp(20px,4.2dvh,24px)] min-w-0 flex-1 items-center justify-center rounded-md border border-transparent font-mono text-[10px] font-extrabold"
                style={
                  {
                    '--strip-dur': `${stripDurationSec.toFixed(2)}s`,
                    '--strip-delay': `${(idx * 0.24).toFixed(2)}s`,
                  } as Record<string, string>
                }
              >
                {ch}
              </span>
            ))}
          </div>

          {/* 3 small chips: letter count, penalty/effect, rounds in 1v1 */}
          <div
            className="flex flex-nowrap items-center gap-1 overflow-hidden"
            data-testid="splash-challenge-chips"
          >
            <span className="shrink-0 whitespace-nowrap rounded-full bg-black/[0.05] px-2 py-[2px] font-mono text-[10px] font-bold leading-tight text-ink-2 dark:bg-white/[0.08]">
              {challengeHero.letterCountChip}
            </span>
            <span className="min-w-0 truncate whitespace-nowrap rounded-full bg-accent/12 px-2 py-[2px] font-mono text-[10px] font-bold leading-tight text-accent">
              {challengeHero.effectChip}
            </span>
            <span
              className="shrink-0 whitespace-nowrap rounded-full bg-black/[0.05] px-2 py-[2px] font-mono text-[10px] font-bold leading-tight text-ink-2 dark:bg-white/[0.08]"
              data-testid="splash-rounds-chip"
            >
              {challengeHero.roundsChip}
            </span>
          </div>
        </section>

        {/* 3. One stats line (single line, truncated on long usernames) */}
        <p
          className="shrink-0 truncate px-1 text-center font-mono text-[clamp(10px,2dvh,11px)] font-bold leading-tight text-ink-2"
          data-testid="splash-stats-line"
        >
          {todayStats.playedCount > 0 && todayStats.bestTimeDisplay && todayStats.bestUsername
            ? `${todayStats.playedCount} played today · Best ${todayStats.bestTimeDisplay} by u/${todayStats.bestUsername}`
            : SPLASH_STATS_EMPTY_TEXT}
        </p>

        {/* 4. TODAY'S TOP 3 (fixed 3-row height for 0/1/2/3 players, real players only) */}
        <section
          className="shrink-0 rounded-2xl border border-line bg-white/90 px-3 py-[clamp(6px,1.4dvh,9px)] shadow-2xs dark:bg-[#1E1D1B]"
          data-testid="splash-top3"
        >
          <h2 className="font-mono text-[9.5px] font-extrabold uppercase leading-none tracking-wider text-ink-3">
            TODAY&apos;S TOP 3
          </h2>

          <div
            className="mt-[clamp(4px,1dvh,6px)] h-[clamp(80px,17dvh,96px)]"
            data-testid="splash-top3-slots"
          >
            {topChallengeRows.length === 0 ? (
              <p
                className="flex h-full items-center justify-center text-center text-xs font-semibold text-ink-2"
                data-testid="splash-top3-empty"
              >
                {SPLASH_TODAY_EMPTY_TEXT}
              </p>
            ) : (
              <ol
                className="grid h-full grid-rows-3 gap-1"
                data-testid="splash-top3-list"
              >
                {topChallengeRows.map((entry) => {
                  const medalCls =
                    entry.rank === 1
                      ? 'bg-amber-400/20 text-amber-700 dark:text-amber-300'
                      : entry.rank === 2
                        ? 'bg-slate-400/20 text-slate-600 dark:text-slate-300'
                        : 'bg-orange-400/20 text-orange-700 dark:text-orange-300';
                  const rowCls = entry.isCurrentUser
                    ? 'border border-accent/40 bg-accent/10 dark:bg-accent/12'
                    : 'border border-transparent bg-black/[0.03] dark:bg-white/[0.04]';
                  return (
                    <li
                      key={`${entry.rank}-${entry.userId}`}
                      className={`flex h-full min-h-0 items-center justify-between gap-2 rounded-lg px-2 ${rowCls}`}
                      data-testid={`splash-top3-row-${entry.rank}`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-1.5">
                        <span
                          className={`inline-flex h-4 w-5 shrink-0 items-center justify-center rounded font-mono text-[10px] font-black ${medalCls}`}
                        >
                          #{entry.rank}
                        </span>
                        <SplashAvatar
                          username={entry.username}
                          snoovatarUrl={entry.snoovatarUrl}
                        />
                        <span className="min-w-0 flex-1 truncate text-xs font-bold leading-none text-ink">
                          u/{entry.username}
                        </span>
                      </div>
                      <span className="shrink-0 font-mono text-xs font-extrabold leading-none tabular-nums text-ink">
                        {entry.displayValue}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>

          <div
            className={`mt-[clamp(4px,1dvh,6px)] flex h-[clamp(18px,3.6dvh,22px)] items-center justify-center border-t border-line pt-1 font-mono text-[clamp(10px,2dvh,11px)] leading-none ${
              viewerBest ? 'font-extrabold text-accent' : 'font-semibold text-ink-3'
            }`}
            data-testid="splash-viewer-best"
          >
            <span className="truncate">
              {viewerBest
                ? `Your best today: ${viewerBest.timeDisplay}${
                    viewerBest.rank !== null ? ` · #${viewerBest.rank}` : ''
                  }`
                : 'Your best today: —'}
            </span>
          </div>
        </section>

        {/* 5. Buttons: stacked on phone (<520px), side-by-side on desktop (>=520px) */}
        <section
          className="grid shrink-0 grid-cols-1 gap-1.5 pb-[4px] min-[520px]:grid-cols-2 min-[520px]:gap-2.5"
          data-testid="splash-actions"
        >
          {isPastPost && pastShortDate ? (
            <>
              <button
                type="button"
                onClick={(e) => handleSplashPlayToday(e.nativeEvent)}
                className="btn btn-primary splash-cta-btn w-full font-bold"
                data-testid="splash-play-today-btn"
              >
                <PlayIcon className="h-3.5 w-3.5 shrink-0" />
                Play Today&apos;s Challenge
              </button>
              <button
                type="button"
                onClick={(e) => {
                  setLaunchIntent({ tab: 'rankings', viewFinalBoards: true });
                  safeExpandGame(e.nativeEvent);
                }}
                className="btn btn-secondary splash-cta-btn w-full font-bold"
                data-testid="splash-final-boards-btn"
              >
                <TrophyIcon className="h-3.5 w-3.5 shrink-0" />
                See {pastShortDate} final boards
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={(e) => {
                  setLaunchIntent({ tab: 'today', autoStartSolo: true });
                  safeExpandGame(e.nativeEvent);
                }}
                className="btn btn-primary splash-cta-btn w-full font-bold"
                data-testid="splash-play-challenge-btn"
              >
                <PlayIcon className="h-3.5 w-3.5 shrink-0" />
                Play Today&apos;s Challenge
              </button>
              <button
                type="button"
                onClick={(e) => {
                  setLaunchIntent({
                    tab: '1v1',
                    ...(activeInviteCode
                      ? { inviteRoomCode: activeInviteCode }
                      : { inviteFriendAutoCreate: true }),
                  });
                  safeExpandGame(e.nativeEvent);
                }}
                className="btn btn-secondary splash-cta-btn w-full font-bold"
                data-testid="splash-invite-friend-btn"
              >
                <SwordsIcon className="h-3.5 w-3.5 shrink-0" />
                1v1 a Friend
              </button>
            </>
          )}

          {mobileBrowserOutsideApp && (
            <div className="min-[520px]:col-span-2">
              <Suspense fallback={null}>
                <OpenInRedditAppCard
                  postUrl={init?.todayPostUrl}
                  subredditName={resolvedSubreddit}
                  compact={!expandFailed && !initFailed}
                />
              </Suspense>
            </div>
          )}
          {!mobileBrowserOutsideApp && (expandFailed || initFailed) && (
            <p
              className="text-center text-[11px] font-medium text-ink-3 min-[520px]:col-span-2"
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
