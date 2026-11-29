import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Trophy, Zap } from 'lucide-react';
import { ALPHABET } from '@/shared/sequences';

/** Playful Arcade VS Broadcast Cabinet with live keystroke trails & Tug-of-War clash bar. */
export function LiveDuelPreview() {
  const [p1, setP1] = useState(0);
  const [p2, setP2] = useState(0);
  const [p2Stunned, setP2Stunned] = useState(false);
  const [ms, setMs] = useState(0);
  const [finished, setFinished] = useState(false);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    const clear = () => {
      timers.current.forEach((id) => window.clearTimeout(id));
      timers.current = [];
    };
    const at = (fn: () => void, t: number) => timers.current.push(window.setTimeout(fn, t));

    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setP1(26);
      setP2(24);
      setMs(3312);
      setFinished(true);
      return;
    }

    const run = () => {
      clear();
      setP1(0);
      setP2(0);
      setP2Stunned(false);
      setMs(0);
      setFinished(false);

      let t1 = 500;
      let t2 = 490;
      for (let i = 1; i <= 26; i++) {
        t1 += 118 + ((i * 17) % 24);
        const k1 = i;
        const time1 = t1;
        at(() => {
          setP1(k1);
          setMs(time1 - 500);
          if (k1 === 26) {
            setMs(3312);
            setFinished(true);
          }
        }, t1);

        if (i === 17) {
          const s = t2 + 65;
          at(() => setP2Stunned(true), s);
          at(() => setP2Stunned(false), s + 260);
          t2 += 265;
        }
        t2 += 115 + ((i * 13) % 22);
        const k2 = i;
        at(() => setP2(k2), t2);
      }
      at(run, Math.max(t1, t2) + 2700);
    };

    run();
    return clear;
  }, []);

  const lead = p1 - p2;
  const tugPct = Math.max(15, Math.min(85, 50 + lead * 7));

  const getTrail = (idx: number) => {
    const start = Math.max(0, idx - 2);
    return ALPHABET.slice(start, Math.min(26, idx + 1));
  };

  return (
    <div className="glass-bezel">
      <div className="glass-chamber dot-matrix p-5 sm:p-6">
        {/* Top Broadcast Scoreboard Strip */}
        <div className="mb-5 flex items-center justify-between">
          <div className="subtile inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-bold text-ink shadow-2xs">
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-70" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-accent" />
            </span>
            LIVE 1v1 · DECIDER ROUND
          </div>
          <div className="subtile rounded-xl px-3.5 py-1 font-mono text-base font-extrabold tabular-nums text-ink shadow-2xs">
            {(ms / 1000).toFixed(3)}s
          </div>
        </div>

        {/* Player 1 Card */}
        <div className="subtile rounded-2xl p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="text-xl leading-none">🇮🇳</span>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-extrabold text-ink">Aarav</span>
                  <span className="rounded-md bg-indigo-50 px-1.5 py-0.5 font-mono text-[11px] font-bold text-accent dark:bg-[#EBA87B]/18 dark:text-[#F5DFC9]">
                    1876
                  </span>
                </div>
                <div className="mt-1 flex items-center gap-1">
                  <span className="h-1.5 w-4 rounded-full bg-accent" />
                  <span className="h-1.5 w-4 rounded-full bg-slate-200 dark:bg-white/12" />
                </div>
              </div>
            </div>

            {/* Live Mini 3D Keystroke Trail */}
            <div className="flex items-center gap-1">
              {getTrail(p1).map((ch, idx, arr) => {
                const isCur = idx === arr.length - 1 && p1 < 26;
                return (
                  <motion.span
                    key={`p1-${ch}`}
                    initial={{ scale: 0.85, opacity: 0.6 }}
                    animate={{ scale: 1, opacity: 1 }}
                    className={`flex h-8 w-8 items-center justify-center font-mono text-xs font-extrabold ${
                      p1 >= 26 && idx === arr.length - 1
                        ? 'mech-cap-done'
                        : isCur
                          ? 'mech-cap-active'
                          : 'mech-cap-done opacity-70'
                    }`}
                  >
                    {ch}
                  </motion.span>
                );
              })}
            </div>
          </div>

          <div className="h-2.5 overflow-hidden rounded-full bg-indigo-100/80 p-0.5 dark:bg-white/8">
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-100"
              style={{ width: `${(p1 / 26) * 100}%` }}
            />
          </div>
        </div>

        {/* Center VS Tug-of-War Clash Meter */}
        <div className="my-3.5 flex items-center gap-3 px-1">
          <span className="subtile flex h-7 w-7 shrink-0 items-center justify-center rounded-xl font-mono text-[11px] font-extrabold text-accent shadow-2xs">
            VS
          </span>
          <div className="relative h-3 flex-1 overflow-hidden rounded-full border border-white bg-rose-200/80 p-0.5 shadow-inner dark:border-white/8 dark:bg-white/10">
            <div
              className="h-full rounded-full bg-accent transition-all duration-150"
              style={{ width: `${tugPct}%` }}
            />
          </div>
          <span className="w-22 text-right font-mono text-xs font-bold text-ink-2">
            {lead > 0 ? `+${lead} ahead` : lead < 0 ? `${lead} behind` : 'Tied!'}
          </span>
        </div>

        {/* Player 2 Card */}
        <div
          className={`rounded-2xl border p-4 shadow-sm transition-colors ${
            p2Stunned
              ? 'animate-key-shake border-rose-300 bg-rose-50/95 dark:border-danger/50 dark:bg-danger/10'
              : 'subtile'
          }`}
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="text-xl leading-none">🇰🇷</span>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-extrabold text-ink">Viper</span>
                  <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-ink-2 dark:bg-white/8">
                    2045
                  </span>
                  {p2Stunned && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 font-mono text-[10px] font-extrabold text-danger dark:bg-rose-500/20">
                      <Zap className="h-3 w-3" />
                      FROZEN 0.25s
                    </span>
                  )}
                </div>
                <div className="mt-1 flex items-center gap-1">
                  <span className="h-1.5 w-4 rounded-full bg-danger" />
                  <span className="h-1.5 w-4 rounded-full bg-slate-200 dark:bg-white/12" />
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1">
              {getTrail(p2).map((ch, idx, arr) => {
                const isCur = idx === arr.length - 1;
                return (
                  <span
                    key={`p2-${ch}`}
                    className={`flex h-8 w-8 items-center justify-center font-mono text-xs font-extrabold ${
                      p2Stunned && isCur
                        ? 'mech-cap-stun'
                        : isCur
                          ? 'mech-cap'
                          : 'mech-cap-done opacity-65'
                    }`}
                  >
                    {ch}
                  </span>
                );
              })}
            </div>
          </div>

          <div className="h-2.5 overflow-hidden rounded-full bg-rose-100/75 p-0.5 dark:bg-white/8">
            <div
              className="h-full rounded-full bg-danger transition-[width] duration-100"
              style={{ width: `${(p2 / 26) * 100}%` }}
            />
          </div>
        </div>

        {/* Bottom Winner Ribbon */}
        <div className="subtile mt-4 flex min-h-9 items-center justify-between rounded-xl px-3.5 py-2 text-xs">
          {finished ? (
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              className="flex w-full items-center justify-between gap-2"
            >
              <span className="inline-flex items-center gap-1.5 font-bold text-emerald-600 dark:text-emerald-400">
                <Trophy className="h-4 w-4 text-[#F59E0B]" />
                Aarav wins 2–1 (3.312s vs 3.384s)
              </span>
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-700 dark:bg-emerald-500/25 dark:text-emerald-300">
                +19 PTS
              </span>
            </motion.div>
          ) : (
            <span className="font-semibold text-ink-2">
              Watch how Viper's 0.25s mistake flips the whole match…
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
