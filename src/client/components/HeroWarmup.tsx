import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Bot, Flame, RotateCcw, Trophy, Zap } from 'lucide-react';
import { BOT_PRESETS, generateBotSchedule } from '@/shared/bots';
import { ALPHABET } from '@/shared/sequences';
import type { AudioProfile, BotPreset } from '@/shared/types';
import { soundEngine } from '@/client/engine/soundEngine';
import { extractLetter, formatMs, MISTAKE_STUN_MS } from '@/client/engine/typingEngine';
import { dispatchKeyPulse } from './AmbientAlphabetBg';
import { MechanicalKeyboard3D } from './MechanicalKeyboard3D';

interface HeroWarmupProps {
  disabled: boolean;
  audioProfile: AudioProfile;
  soloBestMs: number | null;
  onRecordSolo: (timeMs: number) => boolean;
  onPlayRanked: () => void;
  onActiveChange?: (isTyping: boolean) => void;
  onRaceStart?: () => void;
}

const HERO_ROBOTS: Array<{ id: string; label: string; badge: string; preset: BotPreset }> = [
  {
    id: 'rookie',
    label: 'Rookie Bot',
    badge: '6.3s',
    preset: BOT_PRESETS[1], // Pulse_SLV (~6.3s)
  },
  {
    id: 'pro',
    label: 'Pro Bot',
    badge: '4.5s',
    preset: BOT_PRESETS[3], // Volt_US (~4.5s)
  },
  {
    id: 'titan',
    label: 'Titan Bot',
    badge: '3.3s',
    preset: BOT_PRESETS[6], // Apex_Zero (~3.3s)
  },
];

export function HeroWarmup({
  disabled,
  audioProfile,
  soloBestMs,
  onRecordSolo,
  onPlayRanked,
  onActiveChange,
  onRaceStart,
}: HeroWarmupProps) {
  const [botIdx, setBotIdx] = useState(0);
  const selectedBot = HERO_ROBOTS[botIdx] ?? HERO_ROBOTS[0];

  const [cursor, setCursor] = useState(0);
  const [botCursor, setBotCursor] = useState(0);
  const [botStunned, setBotStunned] = useState(false);
  const [combo, setCombo] = useState(0);
  const [status, setStatus] = useState<'idle' | 'running' | 'done'>('idle');
  const [winner, setWinner] = useState<'player' | 'bot' | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [finishMs, setFinishMs] = useState<number | null>(null);
  const [botFinishMs, setBotFinishMs] = useState<number | null>(null);
  const [isNewBest, setIsNewBest] = useState(false);
  const [stunned, setStunned] = useState(false);
  const [shakeKey, setShakeKey] = useState(0);

  const startRef = useRef(0);
  const stunnedUntilRef = useRef(0);
  const doneAtRef = useRef(0);
  const statusRef = useRef<'idle' | 'running' | 'done'>('idle');
  statusRef.current = status;
  const cursorRef = useRef(0);
  cursorRef.current = cursor;
  const rafRef = useRef<number | null>(null);
  const botTimersRef = useRef<number[]>([]);

  useEffect(() => {
    onActiveChange?.(status === 'running');
  }, [status, onActiveChange]);

  const clearAllTimers = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    botTimersRef.current.forEach((id) => window.clearTimeout(id));
    botTimersRef.current = [];
  }, []);

  useEffect(() => clearAllTimers, [clearAllTimers]);

  const reset = useCallback(() => {
    clearAllTimers();
    setCursor(0);
    cursorRef.current = 0;
    setBotCursor(0);
    setBotStunned(false);
    setCombo(0);
    setStatus('idle');
    statusRef.current = 'idle';
    setWinner(null);
    setElapsedMs(0);
    setFinishMs(null);
    setBotFinishMs(null);
    setStunned(false);
    setIsNewBest(false);
    stunnedUntilRef.current = 0;
  }, [clearAllTimers]);

  const startBotRace = useCallback(
    (botPreset: BotPreset) => {
      const schedule = generateBotSchedule(botPreset, 'classic');
      schedule.events.forEach((ev) => {
        const id = window.setTimeout(() => {
          if (statusRef.current !== 'running') return;
          if (ev.type === 'stun') {
            setBotStunned(true);
            const unfreezeId = window.setTimeout(() => setBotStunned(false), 250);
            botTimersRef.current.push(unfreezeId);
            return;
          }
          setBotCursor(ev.index);
          if (ev.index >= ALPHABET.length && statusRef.current === 'running') {
            const total = performance.now() - startRef.current;
            clearAllTimers();
            statusRef.current = 'done';
            doneAtRef.current = performance.now();
            setStatus('done');
            setWinner('bot');
            setElapsedMs(total);
            setBotFinishMs(total);
            soundEngine.playRoundEnd(false, audioProfile);
          }
        }, ev.atMs);
        botTimersRef.current.push(id);
      });
    },
    [audioProfile, clearAllTimers]
  );

  useEffect(() => {
    if (status !== 'running') return;
    const tick = () => {
      const now = performance.now();
      setElapsedMs(now - startRef.current);
      if (stunnedUntilRef.current > 0 && now >= stunnedUntilRef.current) {
        stunnedUntilRef.current = 0;
        setStunned(false);
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [status]);

  const handleLetterInput = useCallback(
    (letter: string, fromClick = false) => {
      const now = performance.now();

      if (statusRef.current !== 'running') {
        if (letter === 'A') {
          // Small cooldown right after a sudden finish so rapid typing doesn't skip the result banner
          if (statusRef.current === 'done' && now - doneAtRef.current < 360) {
            return;
          }
          clearAllTimers();
          startRef.current = now;
          stunnedUntilRef.current = 0;
          setStunned(false);
          setBotStunned(false);
          setIsNewBest(false);
          setWinner(null);
          setFinishMs(null);
          setBotFinishMs(null);
          setBotCursor(0);
          setCursor(1);
          cursorRef.current = 1;
          setCombo(1);
          setElapsedMs(0);
          statusRef.current = 'running';
          setStatus('running');
          soundEngine.playKeyHit(0, audioProfile);
          if (fromClick) {
            window.setTimeout(() => soundEngine.playKeyUp(audioProfile), 38);
          }
          dispatchKeyPulse('A');
          onRaceStart?.();
          startBotRace(selectedBot.preset);
        } else if (fromClick) {
          // Let clicking any idle keycap still preview the realistic mechanical switch sound!
          soundEngine.playKeyHit(letter.charCodeAt(0) - 65, audioProfile);
          window.setTimeout(() => soundEngine.playKeyUp(audioProfile), 38);
        }
        return;
      }

      if (now < stunnedUntilRef.current) return;

      const curIdx = cursorRef.current;
      if (letter === ALPHABET[curIdx]) {
        soundEngine.playKeyHit(curIdx, audioProfile);
        if (fromClick) {
          window.setTimeout(() => soundEngine.playKeyUp(audioProfile), 38);
        }
        dispatchKeyPulse(letter);
        const next = curIdx + 1;
        cursorRef.current = next;
        setCursor(next);
        setCombo((c) => c + 1);
        if (next >= ALPHABET.length) {
          const total = now - startRef.current;
          clearAllTimers();
          statusRef.current = 'done';
          doneAtRef.current = now;
          setElapsedMs(total);
          setFinishMs(total);
          setWinner('player');
          setStatus('done');
          soundEngine.playRoundEnd(true, audioProfile);
          setIsNewBest(onRecordSolo(total));
        }
      } else {
        stunnedUntilRef.current = now + MISTAKE_STUN_MS;
        setCombo(0);
        setStunned(true);
        setShakeKey((k) => k + 1);
        soundEngine.playStun(audioProfile);
      }
    },
    [audioProfile, clearAllTimers, onRaceStart, onRecordSolo, selectedBot.preset, startBotRace]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (disabled || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === 'Escape' && statusRef.current !== 'idle') {
        e.preventDefault();
        reset();
        return;
      }

      const letter = extractLetter(e.key);
      if (!letter) return;

      if (statusRef.current === 'running' || letter === 'A') {
        e.preventDefault();
      }
      handleLetterInput(letter, false);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (disabled || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const letter = extractLetter(e.key);
      if (letter && statusRef.current === 'running') {
        soundEngine.playKeyUp(audioProfile);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [audioProfile, disabled, handleLetterInput, reset]);

  const shownMs =
    status === 'done'
      ? (winner === 'player' ? finishMs : botFinishMs) ?? elapsedMs
      : elapsedMs;
  const kps =
    shownMs > 60 && cursor > 0 ? (cursor / (shownMs / 1000)).toFixed(1) : '0.0';
  const lead = cursor - botCursor;

  const spaceText =
    status === 'idle'
      ? `PRESS [A] TO DUEL ${selectedBot.label.toUpperCase()} LIVE`
      : status === 'running'
        ? stunned
          ? 'FROZEN 0.25s — STAY ACCURATE!'
          : `NEXT KEY: [ ${ALPHABET[cursor] ?? 'Z'} ]  ·  YOU ${cursor}/26 vs BOT ${botCursor}/26`
        : winner === 'player'
          ? 'YOU BEAT THE ROBOT! PRESS [A] FOR REMATCH'
          : `${selectedBot.label.toUpperCase()} WON! PRESS [A] FOR REVENGE`;

  return (
    <MechanicalKeyboard3D
      sequence={ALPHABET}
      cursor={cursor}
      rivalCursor={status !== 'idle' ? botCursor : undefined}
      active={status !== 'done'}
      running={status === 'running'}
      stunned={stunned}
      shakeKey={shakeKey}
      spaceLabel={spaceText}
      onLetterPress={(letter) => handleLetterInput(letter, true)}
      onReset={reset}
      onSpaceClick={status === 'done' ? onPlayRanked : () => handleLetterInput('A', true)}
      topSlot={
        <div className="space-y-3">
          {/* Top Status + Bot Speed Switcher + Millisecond Clock */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {status === 'idle' && (
                <span className="inline-flex items-center gap-2 font-bold text-ink">
                  <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-accent text-[var(--color-accent-ink)] shadow-2xs">
                    <Bot className="h-3.5 w-3.5" />
                  </span>
                  <span>
                    1v1 vs Robot — hit{' '}
                    <kbd className="rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-mono text-xs font-extrabold text-accent dark:border-[#EBA87B]/35 dark:bg-[#EBA87B]/15 dark:text-[#F5DFC9]">
                      A
                    </kbd>{' '}
                    to race!
                  </span>
                </span>
              )}

              {status === 'running' && (
                <span
                  className={
                    stunned
                      ? 'inline-flex items-center gap-1.5 font-bold text-danger'
                      : 'inline-flex items-center gap-2 font-bold text-ink'
                  }
                >
                  {stunned ? (
                    <>
                      <Zap className="h-4 w-4" />
                      Wrong key! Frozen 0.25s
                    </>
                  ) : (
                    <>
                      <span className="h-2.5 w-2.5 animate-ping rounded-full bg-emerald-500" />
                      Live 1v1 vs {selectedBot.label}
                    </>
                  )}
                </span>
              )}

              {status === 'done' && (
                <span className="inline-flex items-center gap-2 font-extrabold text-ink">
                  {winner === 'player' ? (
                    <>
                      <Trophy className="h-4 w-4 text-[#F59E0B]" />
                      <span className="text-win">
                        Victory! Beat {selectedBot.label}
                        {isNewBest ? ' · New PB!' : ''}
                      </span>
                    </>
                  ) : (
                    <>
                      <Bot className="h-4 w-4 text-danger" />
                      <span className="text-danger">
                        {selectedBot.label} reached Z first!
                      </span>
                    </>
                  )}
                </span>
              )}

              <AnimatePresence>
                {status === 'running' && combo >= 4 && !stunned && (
                  <motion.span
                    key={combo}
                    initial={{ scale: 0.75, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ type: 'spring', stiffness: 450, damping: 20 }}
                    className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 font-mono text-xs font-bold text-accent dark:border-[#EBA87B]/30 dark:bg-[#EBA87B]/15 dark:text-[#F5DFC9]"
                  >
                    <Flame className="h-3 w-3 text-[#F59E0B]" />
                    {combo}x
                  </motion.span>
                )}
              </AnimatePresence>
            </div>

            <div className="flex items-center gap-2">
              {/* Bot Difficulty Selector Pills */}
              <div className="hidden items-center gap-1 rounded-xl border border-slate-200/90 bg-white/90 p-1 dark:border-white/8 dark:bg-[#161513] md:flex">
                {HERO_ROBOTS.map((r, idx) => {
                  const active = idx === botIdx;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      disabled={status === 'running'}
                      onClick={() => {
                        setBotIdx(idx);
                        reset();
                        soundEngine.playKeyHit(idx * 3, audioProfile);
                      }}
                      className={`cursor-pointer rounded-lg px-2.5 py-1 font-mono text-[11px] font-bold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                        active
                          ? 'bg-accent text-[var(--color-accent-ink)] shadow-2xs'
                          : 'text-ink-2 hover:text-ink'
                      }`}
                    >
                      {r.label.replace(' Bot', '')} · {r.badge}
                    </button>
                  );
                })}
              </div>

              {status !== 'idle' && (
                <span className="hidden rounded-lg bg-indigo-50/90 px-2.5 py-1 font-mono text-xs font-bold text-accent dark:bg-[#EBA87B]/15 dark:text-[#F5DFC9] sm:inline">
                  {kps} k/s
                </span>
              )}
              {soloBestMs !== null && status === 'idle' && (
                <span className="hidden font-mono text-xs font-semibold text-ink-3 lg:inline">
                  PB {formatMs(soloBestMs)}
                </span>
              )}

              <div
                className={`rounded-xl border border-slate-200/90 bg-white px-3 py-1 font-mono text-lg font-extrabold tabular-nums shadow-2xs dark:border-white/10 dark:bg-[#161513] sm:text-xl ${
                  stunned
                    ? 'text-danger'
                    : status === 'done'
                      ? winner === 'player'
                        ? 'text-win'
                        : 'text-danger'
                      : 'text-ink'
                }`}
              >
                {formatMs(shownMs)}
              </div>

              {status !== 'idle' && (
                <button
                  type="button"
                  onClick={reset}
                  aria-label="Reset"
                  className="cursor-pointer rounded-xl border border-slate-200 bg-white p-2 text-ink-2 shadow-2xs transition hover:text-ink dark:border-white/10 dark:bg-[#161513]"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          {/* Live Head-to-Head Dual Race Bars (You vs Robot Rival) */}
          <div className="grid grid-cols-1 gap-2 rounded-2xl border border-indigo-100/90 bg-white/85 px-3.5 py-2.5 shadow-2xs dark:border-white/8 dark:bg-[#161513] sm:grid-cols-12 sm:items-center sm:gap-3">
            {/* You */}
            <div className="space-y-1 sm:col-span-5">
              <div className="flex items-center justify-between font-mono text-[11px] font-extrabold">
                <span className="text-ink">
                  YOU · <span className="text-accent">{ALPHABET[Math.min(25, cursor)]}</span>
                </span>
                <span className="text-accent">{cursor}/26</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-indigo-100/90 dark:bg-white/8">
                <div
                  className="h-full rounded-full bg-accent transition-[width] duration-75"
                  style={{ width: `${(cursor / 26) * 100}%` }}
                />
              </div>
            </div>

            {/* Center VS Pill */}
            <div className="hidden items-center justify-center sm:col-span-2 sm:flex">
              <span
                className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-extrabold ${
                  status === 'idle'
                    ? 'bg-indigo-50 text-accent dark:bg-[#EBA87B]/15 dark:text-[#F5DFC9]'
                    : lead > 0
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                      : lead < 0
                        ? 'bg-rose-100 text-danger dark:bg-rose-500/20 dark:text-rose-300'
                        : 'bg-slate-100 text-ink-2 dark:bg-white/10'
                }`}
              >
                {status === 'idle'
                  ? 'VS BOT'
                  : lead > 0
                    ? `+${lead} LEAD`
                    : lead < 0
                      ? `${lead} BEHIND`
                      : 'TIED'}
              </span>
            </div>

            {/* Robot Rival */}
            <div className="space-y-1 sm:col-span-5">
              <div className="flex items-center justify-between font-mono text-[11px] font-extrabold">
                <span className="inline-flex items-center gap-1.5 text-ink-2">
                  <Bot className="h-3.5 w-3.5 text-danger" />
                  {selectedBot.label}
                  {botStunned && (
                    <span className="rounded bg-rose-100 px-1.5 text-[10px] text-danger dark:bg-rose-500/25 dark:text-rose-300">
                      FROZEN
                    </span>
                  )}
                </span>
                <span className="text-danger">{botCursor}/26</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-rose-100/80 dark:bg-white/8">
                <div
                  className="h-full rounded-full bg-danger transition-[width] duration-75"
                  style={{ width: `${(botCursor / 26) * 100}%` }}
                />
              </div>
            </div>
          </div>
        </div>
      }
      bottomSlot={
        <AnimatePresence>
          {status === 'done' && (
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-100 bg-white/95 px-4 py-3 shadow-xs dark:border-white/10 dark:bg-[#161513]"
            >
              <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                {winner === 'player'
                  ? `You smoked ${selectedBot.label} (${formatMs(finishMs ?? shownMs)})! Ready for a real Best-of-3 match?`
                  : `${selectedBot.label} finished in ${formatMs(botFinishMs ?? shownMs)} (you hit ${cursor}/26). Hit [A] for instant revenge!`}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={reset} className="btn btn-ghost btn-sm">
                  {winner === 'player' ? 'Rematch (A)' : 'Revenge (A)'}
                </button>
                {winner === 'player' && botIdx < HERO_ROBOTS.length - 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      setBotIdx((i) => Math.min(HERO_ROBOTS.length - 1, i + 1));
                      reset();
                    }}
                    className="btn btn-secondary btn-sm"
                  >
                    Next Bot ⚡
                  </button>
                )}
                <button type="button" onClick={onPlayRanked} className="btn btn-primary btn-sm">
                  Play 1v1 match
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      }
    />
  );
}
