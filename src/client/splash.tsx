import './index.css';

import { StrictMode, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { context, requestExpandedMode } from '@devvit/web/client';
import { Clock, Crown, Flame, Play, Swords, Trophy } from 'lucide-react';
import { BOT_PRESETS } from '../shared/bots';
import { formatUtcResetCountdown, getDailyMetadata, getUtcDayKey } from '../shared/calendar';
import { buildBotGhostOffsets, computeGhostCursorAtElapsed } from '../shared/ghosts';
import type { GhostRun, InitPayload } from '../shared/types';
import { AvatarBadge, AvatarCircle } from './components/AvatarBadge';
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

function setLaunchIntent(intent: { tab: 'today' | '1v1'; autoStartSolo?: boolean }) {
  try {
    window.localStorage.setItem('atoz:ui:launchIntent', JSON.stringify(intent));
  } catch {
    // ignore storage errors in restricted webviews
  }
}

function buildFallbackGhosts(letterCount: number): GhostRun[] {
  const sample = [BOT_PRESETS[2]!, BOT_PRESETS[1]!, BOT_PRESETS[0]!];
  return sample.map((b) => {
    const scaledMs = Math.round((b.targetMs / 26) * letterCount);
    return {
      userId: b.id,
      username: b.name,
      snoovatarUrl: null,
      totalMs: scaledMs,
      offsetsMs: buildBotGhostOffsets(scaledMs, letterCount),
      isBot: true,
    };
  });
}

const PREVIEW_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

function LiveGhostPreviewStrip({ ghosts }: { ghosts: GhostRun[] }) {
  const [elapsedMs, setElapsedMs] = useState(0);

  const loopDurationMs = useMemo(() => {
    const slowest = ghosts.reduce((mx, g) => Math.max(mx, g.totalMs), 5000);
    return Math.min(9000, Math.max(4500, slowest + 1200));
  }, [ghosts]);

  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      return;
    }

    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const cycle = (now - start) % loopDurationMs;
      setElapsedMs(cycle);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [loopDurationMs]);

  return (
    <div className="subtile w-full space-y-1 rounded-2xl px-2.5 py-2">
      <div className="flex items-center justify-between gap-2 px-0.5">
        <span className="whitespace-nowrap font-mono text-[9px] font-extrabold uppercase tracking-wider text-accent">
          Live Race Preview · A→Z
        </span>
        <span className="whitespace-nowrap font-mono text-[9px] font-bold text-ink-3">
          {ghosts.some((g) => !g.isBot) ? 'Top runs today' : 'Bot ghosts'}
        </span>
      </div>

      <div className="space-y-1">
        {ghosts.slice(0, 3).map((g, idx) => {
          const totalLetters = Math.max(1, g.offsetsMs.length);
          const cursor = computeGhostCursorAtElapsed(g.offsetsMs, elapsedMs);
          const litCount = Math.min(26, Math.round((cursor / totalLetters) * 26));
          return (
            <div key={g.userId} className="flex items-center gap-1.5">
              <div className="flex w-[90px] shrink-0 items-center gap-1.5 sm:w-[112px]">
                <span className="w-3 font-mono text-[9px] font-extrabold text-ink-3">
                  {idx + 1}
                </span>
                <AvatarCircle
                  username={g.username}
                  snoovatarUrl={g.snoovatarUrl}
                  isBot={Boolean(g.isBot)}
                  size="xs"
                />
                <span className="truncate text-[10px] font-bold text-ink">{g.username}</span>
              </div>

              <div
                className="grid flex-1 gap-[1px] rounded-md bg-black/5 p-0.5 dark:bg-white/5"
                style={{ gridTemplateColumns: 'repeat(26, minmax(0, 1fr))' }}
              >
                {PREVIEW_LETTERS.map((ch, lIdx) => {
                  const active = lIdx === Math.min(25, litCount);
                  const done = lIdx < litCount;
                  return (
                    <span
                      key={ch}
                      className={`flex h-3.5 items-center justify-center rounded-[2px] font-mono text-[7px] font-extrabold transition-colors sm:text-[8px] ${
                        done
                          ? 'bg-win/85 text-white'
                          : active
                            ? 'bg-accent text-[var(--color-accent-ink)]'
                            : 'text-ink-3/60'
                      }`}
                    >
                      {ch}
                    </span>
                  );
                })}
              </div>

              <span className="w-11 shrink-0 text-right font-mono text-[9px] font-bold text-ink-2">
                {formatMs(g.totalMs)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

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
        // Fallback metadata renders immediately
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
  const soloBoardRows = init?.boards['today-solo'].rows ?? [];
  const king = soloBoardRows[0] ?? null;
  const second = soloBoardRows[1] ?? null;
  const third = soloBoardRows[2] ?? null;
  const ghosts =
    init && init.topGhosts.length > 0
      ? init.topGhosts
      : buildFallbackGhosts(daily.solo.letterCount);
  const resetCountdown = formatUtcResetCountdown(nowMs);

  const soloDone = Boolean(init?.soloStatus.completed && init.soloStatus.officialTimeMs !== null);
  const soloMs = init?.soloStatus.officialTimeMs ?? null;
  const soloRank = init?.soloStatus.rank ?? null;

  let bottomTease = 'Claim today’s crown.';
  if (soloDone && soloRank === 1) {
    bottomTease = "You're the king. Defend it.";
  } else if (soloDone && soloMs !== null && king) {
    const gapSec = Math.max(0.01, (soloMs - king.score) / 1000).toFixed(2);
    bottomTease = `You're ${gapSec}s off the crown`;
  } else if (king) {
    bottomTease = `Dethrone u/${king.username} (${king.displayValue})`;
  }

  return (
    <div className="dot-matrix flex h-full min-h-[340px] w-full flex-col justify-between gap-2 bg-[var(--color-bg)] px-3 py-2.5 text-ink sm:px-4 sm:py-3">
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
        <p className="text-[11px] font-bold text-ink-2">
          Type A to Z. Faster than everyone.
        </p>
      </div>

      {/* Looping Live Race Preview Strip */}
      <div className="mx-auto w-full max-w-lg">
        <LiveGhostPreviewStrip ghosts={ghosts} />
      </div>

      {/* Challenge Headline + Troll Line + 1v1 Non-Wrapping Pill */}
      <div className="mx-auto w-full max-w-lg rounded-2xl border border-line bg-white/85 px-3 py-2 shadow-2xs dark:bg-[#1E1D1B]">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="font-mono text-[10px] font-extrabold uppercase tracking-wider text-accent">
            Day {daily.postNumber} · {daily.formattedDate}
          </span>
          <span className="shrink-0 whitespace-nowrap rounded-full bg-black/5 px-2 py-0.5 font-mono text-[10px] font-bold text-ink-2 dark:bg-white/8">
            1v1: {daily.duel.kind === 'win-streak' ? '3 Wins' : 'Bo3'} ·{' '}
            {formatLimitSeconds(daily.duel.roundLimitMs)} limit
          </span>
        </div>

        <div className="mt-0.5 truncate text-base font-extrabold tracking-tight text-ink sm:text-lg">
          {daily.solo.name.toUpperCase()} · {daily.solo.letterCount} letters ·{' '}
          {formatLimitSeconds(daily.solo.limitMs)}
        </div>
        <div className="truncate text-[11px] font-semibold italic text-ink-2">
          &ldquo;{daily.trollLine}&rdquo;
        </div>
        <div className="mt-0.5 truncate text-[10px] font-bold text-ink-3">
          1v1 Hook ({daily.duel.name}): {daily.duelHook}
        </div>
      </div>

      {/* King of the Post + #2/#3 + Live Stats Strip */}
      <div className="mx-auto grid w-full max-w-lg grid-cols-1 gap-1.5 sm:grid-cols-[1.25fr_0.75fr]">
        <div className="subtile flex items-center justify-between gap-2 rounded-2xl px-3 py-2">
          {king ? (
            <>
              <div className="flex min-w-0 items-center gap-2">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-amber-400/25 text-amber-600 dark:text-amber-300">
                  <Crown className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-amber-600 dark:text-amber-300">
                    Dethrone u/{king.username}
                  </div>
                  <AvatarBadge
                    username={king.username}
                    snoovatarUrl={king.snoovatarUrl}
                    size="xs"
                  />
                </div>
              </div>
              <span className="shrink-0 font-mono text-sm font-extrabold text-ink">
                {king.displayValue}
              </span>
            </>
          ) : (
            <div className="flex w-full items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-ink-2">
                <Crown className="h-3.5 w-3.5 text-amber-500" />
                Be the first today
              </span>
              <span className="shrink-0 whitespace-nowrap font-mono text-[10px] font-bold text-ink-3">
                Crown open
              </span>
            </div>
          )}
        </div>

        <div className="subtile flex items-center justify-between gap-2 rounded-2xl px-2.5 py-2 text-[11px]">
          {second || third ? (
            <div className="w-full space-y-0.5">
              {second && (
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate font-semibold text-ink-2">
                    #2 {second.username}
                  </span>
                  <span className="shrink-0 font-mono font-bold text-ink">
                    {second.displayValue}
                  </span>
                </div>
              )}
              {third && (
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate font-semibold text-ink-2">
                    #3 {third.username}
                  </span>
                  <span className="shrink-0 font-mono font-bold text-ink">
                    {third.displayValue}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div className="flex w-full items-center justify-between text-[11px] font-bold text-ink-3">
              <span>#2 · —</span>
              <span>#3 · —</span>
            </div>
          )}
        </div>
      </div>

      {/* Live Stats Strip + 2 Big Buttons */}
      <div className="mx-auto w-full max-w-lg space-y-1.5">
        <div className="flex items-center justify-between gap-2 px-1 font-mono text-[10px] font-bold text-ink-3">
          <span>
            {init?.racedTodayCount ?? 0} raced today · {init?.liveDuelsCount ?? 0} duels live
          </span>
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
              requestExpandedMode(e.nativeEvent, 'game');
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
              setLaunchIntent({ tab: '1v1' });
              requestExpandedMode(e.nativeEvent, 'game');
            }}
            className="btn btn-secondary w-full py-2 text-xs sm:text-sm"
          >
            <Swords className="h-4 w-4" />
            1v1 Me
          </button>
        </div>
      </div>

      {/* Bottom Avatar + Dynamic Tease */}
      <div className="mx-auto flex w-full max-w-lg items-center justify-between gap-2 px-0.5 text-xs">
        <div className="flex min-w-0 items-center gap-1.5">
          {username ? (
            <AvatarCircle
              username={username}
              snoovatarUrl={init?.profile?.snoovatarUrl}
              size="xs"
            />
          ) : null}
          <span className="truncate font-bold text-ink-2">{bottomTease}</span>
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
