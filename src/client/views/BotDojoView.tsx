import { useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowRight } from 'lucide-react';
import { BOT_PRESETS } from '@/shared/bots';
import { getCountryByCode } from '@/shared/countries';
import { SEQUENCE_LABELS } from '@/shared/sequences';
import type { BotPreset, SequenceMode, SeriesFormat } from '@/shared/types';
import { formatMs } from '@/client/engine/typingEngine';
import { TierBadge } from '@/client/components/TierBadge';
import { TiltGlassCard } from '@/client/components/TiltGlassCard';

interface BotDojoViewProps {
  soloBestMs: number | null;
  onStartBotDuel: (bot: BotPreset, sequenceMode: SequenceMode, seriesFormat: SeriesFormat) => void;
  onStartSoloSprint: (sequenceMode: SequenceMode) => void;
}

export function BotDojoView({
  soloBestMs,
  onStartBotDuel,
  onStartSoloSprint,
}: BotDojoViewProps) {
  const [sequenceMode, setSequenceMode] = useState<SequenceMode>('classic');
  const [seriesFormat, setSeriesFormat] = useState<SeriesFormat>(3);

  return (
    <div className="relative z-10 mx-auto max-w-5xl space-y-8 px-6 py-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="eyebrow">Practice</div>
          <h1 className="text-3xl font-extrabold tracking-tight text-ink sm:text-4xl">
            Solo &amp; Bots
          </h1>
          <p className="text-sm font-medium text-ink-2">
            Warm up solo or challenge 7 bots matched to real player speeds.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="grid grid-flow-col gap-1 rounded-xl border border-slate-200/90 bg-white/80 p-1 backdrop-blur-md dark:border-white/8 dark:bg-[#161513]">
            {(['classic', 'reverse', 'shuffled'] as SequenceMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setSequenceMode(mode)}
                className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  sequenceMode === mode
                    ? 'bg-indigo-50 text-accent shadow-2xs dark:bg-[#2C2A27] dark:text-[#F5F2EB]'
                    : 'text-ink-2 hover:text-ink'
                }`}
              >
                {SEQUENCE_LABELS[mode]}
              </button>
            ))}
          </div>

          <div className="grid grid-flow-col gap-1 rounded-xl border border-slate-200/90 bg-white/80 p-1 backdrop-blur-md dark:border-white/8 dark:bg-[#161513]">
            {([3, 5] as SeriesFormat[]).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => setSeriesFormat(fmt)}
                className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  seriesFormat === fmt
                    ? 'bg-indigo-50 text-accent shadow-2xs dark:bg-[#2C2A27] dark:text-[#F5F2EB]'
                    : 'text-ink-2 hover:text-ink'
                }`}
              >
                Bo{fmt}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Solo Card */}
      <TiltGlassCard featured tiltMax={3} className="p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-3">
              <h2 className="text-base font-bold text-ink">Solo Sprint</h2>
              {soloBestMs !== null && (
                <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 font-mono text-xs font-bold text-accent dark:bg-indigo-500/25 dark:text-indigo-200">
                  Best {formatMs(soloBestMs)}
                </span>
              )}
            </div>
            <p className="mt-1 text-sm font-medium text-ink-2">
              Single-round {SEQUENCE_LABELS[sequenceMode]} time trial.
            </p>
          </div>

          <button
            type="button"
            onClick={() => onStartSoloSprint(sequenceMode)}
            className="btn btn-primary"
          >
            Start solo
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </TiltGlassCard>

      {/* Bots List */}
      <div className="card overflow-hidden rounded-3xl">
        <div className="border-b border-slate-200/80 px-6 py-4 text-xs font-bold text-ink-2 dark:border-white/10">
          Practice bots · Best of {seriesFormat} · {SEQUENCE_LABELS[sequenceMode]}
        </div>

        <ul className="divide-y divide-slate-200/70 dark:divide-white/8">
          {BOT_PRESETS.map((bot, idx) => {
            const c = getCountryByCode(bot.countryCode);
            return (
              <motion.li
                key={bot.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: idx * 0.04, duration: 0.25 }}
                className="flex items-center justify-between gap-4 px-6 py-4 transition hover:bg-indigo-50/50 dark:hover:bg-white/[0.035]"
              >
                <div className="flex min-w-0 items-center gap-4">
                  <div className="w-28 shrink-0">
                    <TierBadge tier={bot.tier} />
                  </div>
                  <span className="text-base leading-none" title={c.name}>
                    {c.flag}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-ink">{bot.name}</div>
                    <div className="font-mono text-xs font-medium text-ink-2">
                      ~{(bot.targetMs / 1000).toFixed(1)}s · {bot.elo} rating
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onStartBotDuel(bot, sequenceMode, seriesFormat)}
                  className="btn btn-secondary btn-sm"
                >
                  Challenge
                </button>
              </motion.li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
