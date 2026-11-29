import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, Crown, RotateCcw } from 'lucide-react';
import { getCountryByCode } from '@/shared/countries';
import { getTierInfo } from '@/shared/elo';
import type { MatchSummary, PlayerProfile } from '@/shared/types';
import { dispatchKeyPulse } from '@/client/components/AmbientAlphabetBg';
import { formatMs } from '@/client/engine/typingEngine';
import { TierBadge } from '@/client/components/TierBadge';

interface PostMatchViewProps {
  summary: MatchSummary;
  profile: PlayerProfile;
  onRematch: () => void;
  onQueueNext: () => void;
  onBackToHub: () => void;
}

export function PostMatchView({
  summary,
  onRematch,
  onQueueNext,
  onBackToHub,
}: PostMatchViewProps) {
  const [displayedElo, setDisplayedElo] = useState(summary.eloBefore);
  const tierAfter = getTierInfo(summary.eloAfter);
  const oppCountry = getCountryByCode(summary.opponentCountryCode);

  useEffect(() => {
    if (summary.won) {
      dispatchKeyPulse();
    }
    const startVal = summary.eloBefore;
    const endVal = summary.eloAfter;
    if (startVal === endVal) {
      setDisplayedElo(endVal);
      return;
    }

    const startTime = performance.now();
    const duration = 650;
    let raf = 0;

    const step = (now: number) => {
      const progress = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayedElo(Math.round(startVal + (endVal - startVal) * eased));
      if (progress < 1) {
        raf = requestAnimationFrame(step);
      }
    };

    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [summary.eloBefore, summary.eloAfter, summary.won]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat) return;
      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'BUTTON' || activeTag === 'A' || activeTag === 'INPUT') {
        return;
      }
      e.preventDefault();
      if (summary.mode === 'ranked') {
        onQueueNext();
      } else {
        onRematch();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onQueueNext, onRematch, summary.mode]);

  return (
    <div className="relative z-10 flex min-h-screen items-center justify-center px-4 py-10">
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 14 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
        className="glass-bezel w-full max-w-md"
      >
        <div className="glass-chamber dot-matrix space-y-6 p-7 text-center">
          {/* Outcome & Score */}
          <div className="space-y-1.5">
            <div
              className={`inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider ${
                summary.won ? 'text-win' : 'text-danger'
              }`}
            >
              {summary.won && <Crown className="h-3.5 w-3.5 text-[#F59E0B]" />}
              {summary.won ? 'Victory' : 'Defeat'} · {summary.playerScore}–{summary.opponentScore}
            </div>
            <h1 className="text-2xl font-extrabold text-ink">
              vs {oppCountry.flag} {summary.opponentName}
            </h1>
          </div>

          {/* Rating Pill */}
          <div className="subtile flex items-center justify-center gap-3 rounded-2xl px-4 py-3.5">
            <TierBadge tier={tierAfter.tier.name} labelOverride={tierAfter.label} />
            <div className="flex items-baseline gap-1.5 font-mono">
              <span className="text-2xl font-extrabold tabular-nums text-ink">
                {displayedElo}
              </span>
              {summary.mode === 'ranked' && (
                <span
                  className={`text-sm font-extrabold ${
                    summary.eloDelta >= 0 ? 'text-win' : 'text-danger'
                  }`}
                >
                  {summary.eloDelta >= 0 ? `+${summary.eloDelta}` : summary.eloDelta}
                </span>
              )}
            </div>
          </div>

          {/* Compact Round Splits */}
          <div className="flex flex-wrap items-center justify-center gap-2">
            {summary.rounds.map((r) => (
              <div
                key={r.roundNumber}
                className={`rounded-xl border px-3 py-2 font-mono text-xs font-bold ${
                  r.won
                    ? 'border-emerald-200 bg-emerald-50/90 text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-500/12 dark:text-emerald-300'
                    : 'border-rose-200 bg-rose-50/90 text-danger dark:border-rose-400/25 dark:bg-rose-500/12 dark:text-rose-300'
                }`}
              >
                R{r.roundNumber} · {formatMs(r.playerTimeMs)}
              </div>
            ))}
          </div>

          {/* Clean Actions */}
          <div className="flex items-center justify-between gap-2 pt-1">
            <button type="button" onClick={onBackToHub} className="btn btn-ghost btn-sm">
              <ArrowLeft className="h-4 w-4" />
              Lobby
            </button>

            <div className="flex items-center gap-2">
              <button type="button" onClick={onRematch} className="btn btn-secondary btn-sm">
                <RotateCcw className="h-3.5 w-3.5" />
                Rematch
              </button>
              <button type="button" onClick={onQueueNext} className="btn btn-primary btn-sm">
                Next Match
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
