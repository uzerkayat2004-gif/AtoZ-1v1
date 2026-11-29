import './index.css';

import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { context, requestExpandedMode } from '@devvit/web/client';
import { Flame, Play, Swords, Timer, Trophy } from 'lucide-react';
import { getDailyMetadata, getUtcDayKey } from '../shared/calendar';
import type { InitPayload } from '../shared/types';
import { Logo } from './components/Logo';
import { apiClient } from './engine/apiClient';
import { formatMs } from './engine/typingEngine';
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

  useEffect(() => {
    let active = true;
    void apiClient
      .getInit()
      .then((res) => {
        if (active) setInit(res);
      })
      .catch(() => {
        // Fallback metadata already renders immediately
      });
    return () => {
      active = false;
    };
  }, []);

  const fallbackDaily = getDailyMetadata(getUtcDayKey());
  const daily = init ? init.postDaily : fallbackDaily;
  const isPastPost = init?.isPastDayPost ?? false;
  const streak = init?.profile?.streak ?? 0;
  const username = init?.profile?.username ?? context.username ?? null;

  return (
    <div className="dot-matrix flex h-full min-h-[320px] w-full flex-col justify-between bg-[var(--color-bg)] px-4 py-4 text-ink">
      <div className="mx-auto flex w-full max-w-md items-center justify-between gap-2">
        <Logo compact />
        <div className="flex items-center gap-1.5">
          {streak > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-500/12 px-2.5 py-1 font-mono text-xs font-extrabold text-amber-700 dark:text-[#F5DFC9]">
              <Flame className="h-3.5 w-3.5 text-amber-500" />
              {streak}
            </span>
          )}
          <span className="rounded-full border border-line bg-white/80 px-2.5 py-1 font-mono text-[11px] font-bold text-ink-2 dark:bg-[#22201D]">
            {isPastPost ? `Archive · ${daily.formattedDate}` : `${daily.formattedDate} · UTC`}
          </span>
        </div>
      </div>

      <div className="mx-auto my-2 grid w-full max-w-md grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="card rounded-2xl p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 font-mono text-[10px] font-extrabold uppercase tracking-wider text-accent">
              <Timer className="h-3 w-3" />
              Today&apos;s Solo
            </span>
            <span className="font-mono text-[11px] font-bold text-ink-3">
              {formatMs(daily.solo.limitMs)}
            </span>
          </div>
          <div className="mt-1 text-base font-extrabold text-ink">{daily.solo.name}</div>
          <div className="mt-1 text-xs font-medium text-ink-2">
            {init?.soloStatus.completed && init.soloStatus.officialTimeMs !== null
              ? `Done: ${formatMs(init.soloStatus.officialTimeMs)}${
                  init.soloStatus.rank !== null ? ` · #${init.soloStatus.rank}` : ''
                }`
              : 'First finish locks your daily rank'}
          </div>
        </div>

        <div className="card rounded-2xl p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 font-mono text-[10px] font-extrabold uppercase tracking-wider text-accent">
              <Swords className="h-3 w-3" />
              Today&apos;s 1v1
            </span>
            <span className="font-mono text-[11px] font-bold text-ink-3">
              {daily.duel.kind === 'win-streak' ? '3 Wins' : 'Bo3'}
            </span>
          </div>
          <div className="mt-1 text-base font-extrabold text-ink">{daily.duel.name}</div>
          <div className="mt-1 text-xs font-medium text-ink-2">
            {init?.duelStatus.completed && init.duelStatus.officialTimeMs !== null
              ? `Done: ${formatMs(init.duelStatus.officialTimeMs)}${
                  init.duelStatus.rank !== null ? ` · #${init.duelStatus.rank}` : ''
                }`
              : 'Live head-to-head sprint battle'}
          </div>
        </div>
      </div>

      <div className="mx-auto flex w-full max-w-md items-center justify-between gap-3">
        <span className="truncate text-xs font-semibold text-ink-2">
          {username ? `Playing as u/${username}` : 'Type the letters in order. Fastest wins.'}
        </span>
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
