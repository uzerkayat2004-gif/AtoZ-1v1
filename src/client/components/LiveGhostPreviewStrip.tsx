import { useEffect, useMemo, useState } from 'react';
import { computeGhostCursorAtElapsed } from '../../shared/ghosts';
import type { GhostRun } from '../../shared/types';
import { formatMs } from '../engine/typingEngine';
import { AvatarCircle } from './AvatarBadge';

const PREVIEW_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

export function LiveGhostPreviewStrip({
  ghosts,
  compact = false,
}: {
  ghosts: GhostRun[];
  compact?: boolean | undefined;
}) {
  const [elapsedMs, setElapsedMs] = useState(0);

  const loopDurationMs = useMemo(() => {
    const slowest = ghosts.reduce((mx, g) => Math.max(mx, g.totalMs), 5000);
    return Math.min(9500, Math.max(4500, slowest + 1200));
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

  const hasRealRuns = ghosts.some((g) => !g.isBot);

  return (
    <div className="subtile w-full space-y-1 rounded-2xl px-2.5 py-2">
      <div className="flex items-center justify-between gap-2 px-0.5">
        <span className="whitespace-nowrap font-mono text-[9px] font-extrabold uppercase tracking-wider text-accent">
          Live Race Preview · A→Z
        </span>
        <span className="whitespace-nowrap font-mono text-[9px] font-bold text-ink-3">
          {hasRealRuns ? "Today's top runs" : 'Bots warming up'}
        </span>
      </div>

      <div className="space-y-1">
        {ghosts.slice(0, 3).map((g, idx) => {
          const totalLetters = Math.max(1, g.offsetsMs.length);
          const cursor = computeGhostCursorAtElapsed(g.offsetsMs, elapsedMs);
          const litCount = Math.min(26, Math.round((cursor / totalLetters) * 26));
          return (
            <div key={g.userId} className="flex items-center gap-1.5">
              <div
                className={`flex shrink-0 items-center gap-1.5 ${
                  compact ? 'w-[90px] sm:w-[116px]' : 'w-[126px] sm:w-[152px]'
                }`}
              >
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

              <span className="w-12 shrink-0 text-right font-mono text-[9px] font-bold text-ink-2">
                {formatMs(g.totalMs)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
