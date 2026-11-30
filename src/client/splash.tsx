import './index.css';

import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { context, requestExpandedMode } from '@devvit/web/client';
import { Clock, Crown, Flame, Play, Swords, Timer, Trophy } from 'lucide-react';
import {
  formatUtcResetCountdown,
  getDailyMetadata,
  getUtcDayKey,
} from '../shared/calendar';
import type { InitPayload } from '../shared/types';
import { AvatarBadge } from './components/AvatarBadge';
import { Logo } from './components/Logo';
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

export function Splash() {
  const [init, setInit] = useState<InitPayload | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    let active = true;
    void apiClient
      .getInit()
      .then((res) => {
        if (!active) return;
        const offset = res.serverNow - Date.now();
        setInit(res);
        setClockOffsetMs(offset);
        setNowMs(Date.now() + offset);
      })
      .catch(() => {
        // Fallback metadata already renders immediately
      });
    return () => {
      active = false;
    };
  }, []);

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
  const username = init?.profile?.username ?? context.username ?? null;
  const topThree = init?.boards['today-solo'].rows.slice(0, 3) ?? [];
  const resetCountdown = formatUtcResetCountdown(nowMs);

  return (
    <div className="dot-matrix flex h-full min-h-[320px] w-full flex-col justify-between gap-2 bg-[var(--color-bg)] px-3.5 py-3 text-ink sm:px-4 sm:py-3.5">
      <div className="mx-auto flex w-full max-w-md items-center justify-between gap-2">
        <Logo compact />
        <div className="flex items-center gap-1.5">
          {streak > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-500/12 px-2 py-0.5 font-mono text-[11px] font-extrabold text-amber-700 dark:text-[#F5DFC9]">
              <Flame className="h-3 w-3 text-amber-500" />
              {streak}
            </span>
          )}
          <span className="inline-flex items-center gap-1 rounded-full border border-line bg-white/80 px-2.5 py-0.5 font-mono text-[11px] font-bold text-ink-2 dark:bg-[#22201D]">
            {isPastPost ? (
              `Archive · ${daily.formattedDate}`
            ) : (
              <>
                <Clock className="h-3 w-3 text-accent" />
                {resetCountdown}
              </>
            )}
          </span>
        </div>
      </div>

      {/* Top Half: Today's Top 3 Leaderboard */}
      <div className="subtile mx-auto w-full max-w-md rounded-2xl px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 font-mono text-[10px] font-extrabold uppercase tracking-wider text-accent">
            <Crown className="h-3 w-3 text-amber-500" />
            Today&apos;s Top 3
          </span>
          <span className="font-mono text-[10px] font-bold text-ink-3">
            {daily.formattedDate} · UTC
          </span>
        </div>

        {init === null ? (
          <div className="mt-1.5 flex items-center justify-center rounded-xl bg-white/70 px-3 py-2 text-xs font-medium text-ink-3 dark:bg-[#22201D]">
            Loading today&apos;s leaderboard...
          </div>
        ) : topThree.length === 0 ? (
          <div className="mt-1.5 flex items-center justify-center gap-1.5 rounded-xl bg-white/70 px-3 py-2 text-xs font-bold text-ink-2 dark:bg-[#22201D]">
            <Trophy className="h-3.5 w-3.5 text-accent" />
            <span>Be the first today</span>
          </div>
        ) : (
          <div className="mt-1.5 space-y-1">
            {topThree.map((row) => (
              <div
                key={row.userId}
                className={`flex items-center justify-between gap-2 rounded-xl px-2.5 py-1 text-xs ${
                  row.rank === 1
                    ? 'bg-amber-500/12 font-bold'
                    : 'bg-white/65 dark:bg-[#22201D]'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`w-5 shrink-0 font-mono text-[11px] font-extrabold ${
                      row.rank === 1
                        ? 'text-amber-600 dark:text-amber-300'
                        : row.rank === 2
                          ? 'text-slate-500 dark:text-slate-300'
                          : 'text-orange-600 dark:text-orange-300'
                    }`}
                  >
                    #{row.rank}
                  </span>
                  <AvatarBadge
                    username={row.username}
                    snoovatarUrl={row.snoovatarUrl}
                    size="xs"
                  />
                </div>
                <span className="shrink-0 font-mono text-xs font-extrabold text-ink">
                  {row.displayValue}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Challenge Summary Cards */}
      <div className="mx-auto grid w-full max-w-md grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="card rounded-2xl p-2.5 sm:p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 font-mono text-[10px] font-extrabold uppercase tracking-wider text-accent">
              <Timer className="h-3 w-3" />
              Today&apos;s Solo
            </span>
            <span className="font-mono text-[11px] font-bold text-ink-3">
              {formatLimitSeconds(daily.solo.limitMs)} limit
            </span>
          </div>
          <div className="mt-0.5 text-sm font-extrabold text-ink">{daily.solo.name}</div>
          <div className="mt-0.5 text-[11px] font-medium text-ink-2">
            {init?.soloStatus.completed && init.soloStatus.officialTimeMs !== null
              ? `Done: ${formatMs(init.soloStatus.officialTimeMs)}${
                  init.soloStatus.rank !== null ? ` · #${init.soloStatus.rank}` : ''
                }`
              : 'First finish locks your daily rank'}
          </div>
        </div>

        <div className="card rounded-2xl p-2.5 sm:p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 font-mono text-[10px] font-extrabold uppercase tracking-wider text-accent">
              <Swords className="h-3 w-3" />
              Today&apos;s 1v1
            </span>
            <span className="font-mono text-[11px] font-bold text-ink-3">
              {daily.duel.kind === 'win-streak' ? '3 Wins' : 'Bo3'} ·{' '}
              {formatLimitSeconds(daily.duel.roundLimitMs)} limit
            </span>
          </div>
          <div className="mt-0.5 text-sm font-extrabold text-ink">{daily.duel.name}</div>
          <div className="mt-0.5 text-[11px] font-medium text-ink-2">
            {init?.duelStatus.completed && init.duelStatus.officialTimeMs !== null
              ? `Done: ${formatMs(init.duelStatus.officialTimeMs)}${
                  init.duelStatus.rank !== null ? ` · #${init.duelStatus.rank}` : ''
                }`
              : 'Find an opponent'}
          </div>
        </div>
      </div>

      <div className="mx-auto flex w-full max-w-md items-center justify-between gap-3">
        <div className="min-w-0">
          {username ? (
            <AvatarBadge
              username={username}
              snoovatarUrl={init?.profile?.snoovatarUrl}
              size="xs"
              showPrefix
            />
          ) : (
            <span className="truncate text-xs font-semibold text-ink-2">
              Type the letters in order. Fastest wins.
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={(e) => requestExpandedMode(e.nativeEvent, 'game')}
          className="btn btn-primary shrink-0 px-6"
        >
          {isPastPost ? (
            <>
              <Trophy className="h-4 w-4" />
              View Boards
            </>
          ) : (
            <>
              <Play className="h-4 w-4 fill-current" />
              Play
            </>
          )}
        </button>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);
