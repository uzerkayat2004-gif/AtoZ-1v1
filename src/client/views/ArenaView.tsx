import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  Columns2,
  Keyboard,
  Moon,
  RotateCcw,
  Rows2,
  Sun,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { generateBotSchedule, pickRivalForElo } from '@/shared/bots';
import { getCountryByCode } from '@/shared/countries';
import { calculateEloDelta } from '@/shared/elo';
import { generateSequence } from '@/shared/sequences';
import type {
  ArenaConfig,
  AudioProfile,
  BotPreset,
  KeyLayoutMode,
  MatchSummary,
  PlayerProfile,
  RoundResult,
  ThemeMode,
} from '@/shared/types';
import { soundEngine } from '@/client/engine/soundEngine';
import {
  beginRace,
  computeAccuracy,
  createTypingState,
  extractLetter,
  FALSE_START_STUN_MS,
  formatMs,
  MISTAKE_STUN_MS,
  processTypingKey,
  type TypingState,
} from '@/client/engine/typingEngine';
import { dispatchKeyPulse } from '@/client/components/AmbientAlphabetBg';
import { KeyRibbon } from '@/client/components/KeyRibbon';

type ArenaStage = 'matching' | 'vs' | 'countdown' | 'racing' | 'intermission' | 'solo-done';

interface SoloDoneSummary {
  timeMs: number;
  accuracyPct: number;
  isNewBest: boolean;
}

interface ArenaViewProps {
  config: ArenaConfig;
  profile: PlayerProfile;
  settings: {
    showAmbientBg: boolean;
    showRivalGhost: boolean;
    keyUpSound: boolean;
    showLiveStats: boolean;
  };
  theme: ThemeMode;
  onToggleTheme: () => void;
  audioProfile: AudioProfile;
  keyLayout: KeyLayoutMode;
  onChangeAudio: (audio: AudioProfile) => void;
  onChangeLayout: (layout: KeyLayoutMode) => void;
  onCompleteMatch: (summary: MatchSummary) => void;
  onRecordSolo: (timeMs: number, sequenceMode: ArenaConfig['sequenceMode']) => boolean;
  onPlayRankedFromSolo: () => void;
  onExitArena: () => void;
}

export function ArenaView({
  config,
  profile,
  settings,
  theme,
  onToggleTheme,
  audioProfile,
  keyLayout,
  onChangeAudio,
  onChangeLayout,
  onCompleteMatch,
  onRecordSolo,
  onPlayRankedFromSolo,
  onExitArena,
}: ArenaViewProps) {
  const isSolo = config.mode === 'solo';
  const winsNeeded = isSolo ? 1 : Math.ceil(config.seriesFormat / 2);

  const rival: BotPreset = useMemo(() => {
    if (config.bot) return config.bot;
    return pickRivalForElo(profile.elo);
  }, [config.bot, profile.elo]);

  const playerCountry = getCountryByCode(profile.countryCode);
  const rivalCountry = getCountryByCode(rival.countryCode);

  const [stage, setStage] = useState<ArenaStage>(() => {
    if (isSolo) return 'countdown';
    if (config.skipMatching || config.mode === 'bot') return 'vs';
    return 'matching';
  });
  const [countdownNum, setCountdownNum] = useState(3);
  const [roundNumber, setRoundNumber] = useState(1);
  const [playerScore, setPlayerScore] = useState(0);
  const [opponentScore, setOpponentScore] = useState(0);
  const [roundsHistory, setRoundsHistory] = useState<RoundResult[]>([]);
  const [lastRoundResult, setLastRoundResult] = useState<RoundResult | null>(null);
  const [soloSummary, setSoloSummary] = useState<SoloDoneSummary | null>(null);

  const [typingState, setTypingState] = useState<TypingState>(() =>
    createTypingState(generateSequence(config.sequenceMode), 'countdown')
  );
  const [elapsedMs, setElapsedMs] = useState(0);
  const [stunnedNow, setStunnedNow] = useState(false);
  const [stunRatio, setStunRatio] = useState(1);
  const [shakeKey, setShakeKey] = useState(0);

  const [rivalCursor, setRivalCursor] = useState(0);
  const [confirmExit, setConfirmExit] = useState(false);

  const typingRef = useRef<TypingState>(typingState);
  typingRef.current = typingState;
  const stageRef = useRef<ArenaStage>(stage);
  stageRef.current = stage;
  const roundResolvedRef = useRef(false);
  const rivalTotalExpectedRef = useRef<number>(rival.targetMs);
  const rivalCursorRef = useRef(0);
  rivalCursorRef.current = rivalCursor;
  const scoreRef = useRef({ player: 0, opponent: 0 });
  scoreRef.current = { player: playerScore, opponent: opponentScore };
  const roundsRef = useRef<RoundResult[]>([]);
  roundsRef.current = roundsHistory;

  const timersRef = useRef<number[]>([]);
  const rafRef = useRef<number | null>(null);

  const clearAllAsync = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const addTimer = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    timersRef.current.push(id);
    return id;
  }, []);

  const restartSoloRun = useCallback(() => {
    clearAllAsync();
    const freshSeq = generateSequence(config.sequenceMode);
    const freshState = createTypingState(freshSeq, 'countdown');
    typingRef.current = freshState;
    roundResolvedRef.current = false;
    setTypingState(freshState);
    setSoloSummary(null);
    setElapsedMs(0);
    setStunnedNow(false);
    setStunRatio(1);
    setRoundNumber((n) => n + 1);
    setStage('countdown');
  }, [clearAllAsync, config.sequenceMode]);

  const finalizeRound = useCallback(
    (playerTimeMs: number, opponentTimeMs: number | null, playerWon: boolean) => {
      if (roundResolvedRef.current) return;
      roundResolvedRef.current = true;
      clearAllAsync();

      const curTyping = typingRef.current;
      const accuracy = computeAccuracy(curTyping.cursor, curTyping.mistakes);
      const roundedPlayerMs = Math.round(playerTimeMs);

      if (isSolo) {
        soundEngine.playMatchEnd(true, audioProfile);
        const isNewBest = onRecordSolo(roundedPlayerMs, config.sequenceMode);
        setElapsedMs(roundedPlayerMs);
        setSoloSummary({
          timeMs: roundedPlayerMs,
          accuracyPct: accuracy,
          isNewBest,
        });
        setStage('solo-done');
        return;
      }

      const result: RoundResult = {
        roundNumber,
        playerTimeMs: roundedPlayerMs,
        opponentTimeMs: opponentTimeMs !== null ? Math.round(opponentTimeMs) : null,
        won: playerWon,
        playerMistakes: curTyping.mistakes,
        playerFalseStart: curTyping.falseStarted,
        accuracyPct: accuracy,
      };

      const nextPlayerScore = scoreRef.current.player + (playerWon ? 1 : 0);
      const nextOppScore = scoreRef.current.opponent + (playerWon ? 0 : 1);
      const updatedRounds = [...roundsRef.current, result];

      setPlayerScore(nextPlayerScore);
      setOpponentScore(nextOppScore);
      setRoundsHistory(updatedRounds);
      setLastRoundResult(result);
      setStage('intermission');

      const matchFinished =
        nextPlayerScore >= winsNeeded || nextOppScore >= winsNeeded;

      if (matchFinished) {
        soundEngine.playMatchEnd(nextPlayerScore > nextOppScore, audioProfile);
      } else {
        soundEngine.playRoundEnd(playerWon, audioProfile);
      }

      addTimer(() => {
        if (matchFinished) {
          const matchWon = nextPlayerScore > nextOppScore;
          const eloDelta =
            config.mode === 'ranked'
              ? calculateEloDelta(profile.elo, rival.elo, matchWon, profile.matchesPlayed)
              : 0;
          const eloAfter = Math.max(100, profile.elo + eloDelta);
          const bestSplit = Math.min(...updatedRounds.map((r) => r.playerTimeMs));
          const avgAcc =
            Math.round(
              (updatedRounds.reduce((acc, r) => acc + r.accuracyPct, 0) /
                updatedRounds.length) *
                10
            ) / 10;

          onCompleteMatch({
            id: `match-${Date.now().toString(36)}`,
            mode: config.mode,
            sequenceMode: config.sequenceMode,
            seriesFormat: config.seriesFormat,
            botId: rival.id,
            opponentName: rival.name,
            opponentCountryCode: rival.countryCode,
            opponentElo: rival.elo,
            opponentTier: rival.tier,
            playerScore: nextPlayerScore,
            opponentScore: nextOppScore,
            won: matchWon,
            eloBefore: profile.elo,
            eloAfter,
            eloDelta,
            bestSplitMs: bestSplit,
            avgAccuracyPct: avgAcc,
            rounds: updatedRounds,
            timestamp: Date.now(),
          });
        } else {
          const nextSeq = generateSequence(config.sequenceMode);
          const freshState = createTypingState(nextSeq, 'countdown');
          typingRef.current = freshState;
          setTypingState(freshState);
          setRoundNumber((n) => n + 1);
          setElapsedMs(0);
          setStunnedNow(false);
          setStunRatio(1);
          setRivalCursor(0);
          roundResolvedRef.current = false;
          setStage('countdown');
        }
      }, 1900);
    },
    [
      addTimer,
      audioProfile,
      clearAllAsync,
      config.mode,
      config.sequenceMode,
      config.seriesFormat,
      isSolo,
      onCompleteMatch,
      onRecordSolo,
      profile.elo,
      profile.matchesPlayed,
      rival.countryCode,
      rival.elo,
      rival.id,
      rival.name,
      rival.tier,
      roundNumber,
      winsNeeded,
    ]
  );

  useEffect(() => {
    clearAllAsync();

    if (stage === 'matching') {
      addTimer(() => {
        soundEngine.playMatchFound(audioProfile);
        setStage('vs');
      }, 800);
      return clearAllAsync;
    }

    if (stage === 'vs') {
      addTimer(() => setStage('countdown'), 1000);
      return clearAllAsync;
    }

    if (stage === 'countdown') {
      roundResolvedRef.current = false;
      setRivalCursor(0);
      setElapsedMs(0);
      setCountdownNum(3);
      soundEngine.playCountdownTick(3, audioProfile);

      addTimer(() => {
        setCountdownNum(2);
        soundEngine.playCountdownTick(2, audioProfile);
      }, 550);

      addTimer(() => {
        setCountdownNum(1);
        soundEngine.playCountdownTick(1, audioProfile);
      }, 1100);

      addTimer(() => {
        const goNow = performance.now();
        soundEngine.playCountdownTick(0, audioProfile);
        dispatchKeyPulse();
        const started = beginRace(typingRef.current, goNow);
        typingRef.current = started;
        setTypingState(started);
        setStunnedNow(started.falseStarted);
        setStunRatio(started.falseStarted ? 1 : 0);
        setStage('racing');
      }, 1650);

      return clearAllAsync;
    }

    if (stage === 'racing') {
      if (!isSolo) {
        const schedule = generateBotSchedule(rival, config.sequenceMode);
        rivalTotalExpectedRef.current = schedule.totalMs;

        schedule.events.forEach((ev) => {
          addTimer(() => {
            if (stageRef.current !== 'racing' || roundResolvedRef.current) return;
            if (ev.type === 'stun') return;
            setRivalCursor(ev.index);
            if (ev.index >= 26) {
              const myLiveElapsed =
                typingRef.current.startTimeMs !== null
                  ? performance.now() - typingRef.current.startTimeMs
                  : schedule.totalMs + 50;
              finalizeRound(myLiveElapsed, schedule.totalMs, false);
            }
          }, ev.atMs);
        });
      }

      const tick = () => {
        if (stageRef.current !== 'racing') return;
        const now = performance.now();
        const start = typingRef.current.startTimeMs;
        if (start !== null) {
          setElapsedMs(now - start);
        }
        const until = typingRef.current.stunnedUntilMs;
        const activeStun = now < until;
        setStunnedNow(activeStun);
        if (activeStun) {
          const totalLockout =
            typingRef.current.falseStarted && typingRef.current.cursor === 0
              ? FALSE_START_STUN_MS
              : MISTAKE_STUN_MS;
          setStunRatio(Math.max(0, Math.min(1, (until - now) / totalLockout)));
        } else {
          setStunRatio(0);
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
      return clearAllAsync;
    }

    return clearAllAsync;
  }, [
    stage,
    roundNumber,
    addTimer,
    audioProfile,
    clearAllAsync,
    config.sequenceMode,
    finalizeRound,
    isSolo,
    rival,
  ]);

  const handleKeyInput = useCallback(
    (rawKey: string, fromClick = false): boolean => {
      if (confirmExit) return false;
      if (stageRef.current !== 'countdown' && stageRef.current !== 'racing') return false;

      const now = performance.now();
      const outcome = processTypingKey(typingRef.current, rawKey, now);
      if (outcome.type === 'ignored') return false;

      if (outcome.type === 'false-start') {
        typingRef.current = outcome.state;
        setTypingState(outcome.state);
        setShakeKey((k) => k + 1);
        soundEngine.playFalseStart(audioProfile);
        return true;
      }

      if (outcome.type === 'stunned-locked') {
        return true;
      }

      if (outcome.type === 'miss') {
        typingRef.current = outcome.state;
        setTypingState(outcome.state);
        setStunnedNow(true);
        setStunRatio(1);
        setShakeKey((k) => k + 1);
        soundEngine.playStun(audioProfile);
        return true;
      }

      typingRef.current = outcome.state;
      setTypingState(outcome.state);
      const hitLetter = outcome.state.sequence[outcome.state.cursor - 1];
      soundEngine.playKeyHit(outcome.state.cursor - 1, audioProfile);
      if (fromClick && settings.keyUpSound) {
        window.setTimeout(() => soundEngine.playKeyUp(audioProfile), 38);
      }
      dispatchKeyPulse(hitLetter);

      if (outcome.completed) {
        const curRival = rivalCursorRef.current;
        const estimatedOppMs = isSolo
          ? null
          : Math.max(
              outcome.elapsedMs + 25,
              Math.round(
                rivalTotalExpectedRef.current *
                  (26 / Math.max(1, curRival || 1)) *
                  0.15 +
                  rivalTotalExpectedRef.current * 0.85
              )
            );
        finalizeRound(outcome.elapsedMs, estimatedOppMs, true);
      }
      return true;
    },
    [audioProfile, confirmExit, finalizeRound, isSolo]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        if (stageRef.current === 'solo-done') {
          clearAllAsync();
          onExitArena();
          return;
        }
        setConfirmExit((prev) => !prev);
        return;
      }

      if (stageRef.current === 'solo-done' && e.code === 'Space') {
        const activeTag = document.activeElement?.tagName;
        if (activeTag === 'BUTTON' || activeTag === 'A' || activeTag === 'INPUT') {
          return;
        }
        e.preventDefault();
        restartSoloRun();
        return;
      }

      if (handleKeyInput(e.key, false)) {
        e.preventDefault();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (!settings.keyUpSound || e.ctrlKey || e.metaKey || e.altKey || confirmExit) return;
      if (stageRef.current !== 'racing') return;
      if (extractLetter(e.key)) {
        soundEngine.playKeyUp(audioProfile);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [audioProfile, clearAllAsync, confirmExit, handleKeyInput, onExitArena, restartSoloRun, settings.keyUpSound]);

  const liveKps =
    stage === 'racing' && elapsedMs > 60 && typingState.cursor > 0
      ? (typingState.cursor / (elapsedMs / 1000)).toFixed(1)
      : '0.0';
  const liveAccuracy = computeAccuracy(typingState.cursor, typingState.mistakes);
  const litLightsCount = stage === 'countdown' ? 4 - countdownNum : 3;
  const isDark = theme === 'dark';

  return (
    <div className="relative z-10 flex min-h-screen flex-col px-4 py-4 sm:px-8">
      {/* Minimal Top Bar */}
      <div className="glass-dock mx-auto flex h-14 w-full max-w-4xl items-center justify-between gap-3 rounded-full px-3 sm:px-4">
        <button
          type="button"
          onClick={() => {
            if (stage === 'solo-done') {
              clearAllAsync();
              onExitArena();
            } else {
              setConfirmExit(true);
            }
          }}
          className="flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-bold text-ink-2 transition hover:bg-indigo-500/10 hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Lobby</span>
        </button>

        <div className="font-mono text-xs font-bold text-ink-2">
          {isSolo ? 'Solo' : `Round ${roundNumber} / ${config.seriesFormat}`}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() =>
              onChangeLayout(
                keyLayout === 'qwerty-3d'
                  ? 'two-row'
                  : keyLayout === 'two-row'
                    ? 'single-ribbon'
                    : 'qwerty-3d'
              )
            }
            title="Switch board layout"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-ink-2 transition hover:bg-indigo-500/10 hover:text-accent"
          >
            {keyLayout === 'qwerty-3d' ? (
              <Keyboard className="h-4 w-4" />
            ) : keyLayout === 'two-row' ? (
              <Rows2 className="h-4 w-4" />
            ) : (
              <Columns2 className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Toggle theme"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-ink-2 transition hover:bg-indigo-500/10 hover:text-accent dark:text-amber-300"
          >
            {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={() => {
              const next = audioProfile === 'mute' ? 'thock' : 'mute';
              onChangeAudio(next);
              if (next !== 'mute') soundEngine.playKeyHit(4, next);
            }}
            aria-label="Toggle sound"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-ink-2 transition hover:bg-indigo-500/10 hover:text-ink"
          >
            {audioProfile === 'mute' ? (
              <VolumeX className="h-4 w-4" />
            ) : (
              <Volume2 className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>

      {/* Main Centered Stage */}
      <div className="mx-auto my-auto w-full max-w-5xl py-6">
        {stage === 'matching' && (
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            className="card mx-auto max-w-xs rounded-3xl p-8 text-center"
          >
            <span className="mx-auto block h-3 w-3 animate-ping rounded-full bg-accent" />
            <p className="mt-4 text-sm font-bold text-ink">Finding opponent…</p>
          </motion.div>
        )}

        {stage === 'vs' && (
          <motion.div
            initial={{ opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ type: 'spring', stiffness: 300, damping: 24 }}
            className="glass-bezel mx-auto max-w-md"
          >
            <div className="glass-chamber dot-matrix grid grid-cols-3 items-center gap-3 p-8 text-center">
              <div>
                <div className="text-3xl">{playerCountry.flag}</div>
                <div className="mt-2 truncate text-sm font-extrabold text-ink">
                  {profile.username}
                </div>
              </div>

              <div className="playful-gradient-text font-mono text-2xl font-extrabold">
                VS
              </div>

              <div>
                <div className="text-3xl">{rivalCountry.flag}</div>
                <div className="mt-2 truncate text-sm font-extrabold text-ink">
                  {rival.name}
                </div>
              </div>
            </div>
          </motion.div>
        )}

        {stage === 'solo-done' && soloSummary && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            className="glass-bezel mx-auto max-w-md"
          >
            <div className="glass-chamber dot-matrix space-y-6 p-8 text-center">
              <div>
                <div className="eyebrow">
                  {soloSummary.isNewBest ? 'New Personal Best' : 'Finished'}
                </div>
                <div className="mt-2 font-mono text-5xl font-extrabold tabular-nums text-ink">
                  {formatMs(soloSummary.timeMs)}
                </div>
                <div className="mt-1 font-mono text-xs font-semibold text-ink-2">
                  {soloSummary.accuracyPct}% accuracy
                </div>
              </div>

              <div className="flex items-center justify-center gap-2.5">
                <button type="button" onClick={onExitArena} className="btn btn-ghost">
                  Lobby
                </button>
                <button type="button" onClick={restartSoloRun} className="btn btn-secondary">
                  <RotateCcw className="h-4 w-4" />
                  Again
                </button>
                <button type="button" onClick={onPlayRankedFromSolo} className="btn btn-primary">
                  Play 1v1
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </motion.div>
        )}

        {(stage === 'countdown' || stage === 'racing' || stage === 'intermission') && (
          <div className="space-y-5">
            {/* Single Clean Score & Progress Header */}
            {!isSolo ? (
              <div className="card mx-auto max-w-4xl space-y-3 rounded-3xl px-5 py-4">
                <div className="grid grid-cols-3 items-center gap-4">
                  {/* Player */}
                  <div className="flex items-center gap-2.5">
                    <span className="text-xl">{playerCountry.flag}</span>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-extrabold text-ink">
                        {profile.username}
                      </div>
                      <div className="mt-1 flex items-center gap-1.5">
                        {Array.from({ length: winsNeeded }).map((_, i) => (
                          <span
                            key={i}
                            className={`h-2 w-5 rounded-full ${
                              i < playerScore ? 'bg-accent' : 'bg-slate-200 dark:bg-white/12'
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Center Clock / Countdown */}
                  <div className="text-center">
                    {stage === 'countdown' ? (
                      <div className="flex flex-col items-center gap-1.5">
                        <div className="flex items-center gap-1.5">
                          {[1, 2, 3].map((light) => (
                            <span
                              key={light}
                              className={`h-2.5 w-2.5 rounded-full transition-colors ${
                                typingState.falseStarted
                                  ? 'bg-danger'
                                  : light <= litLightsCount
                                    ? 'bg-accent'
                                    : 'bg-slate-200 dark:bg-white/15'
                              }`}
                            />
                          ))}
                        </div>
                        <motion.div
                          key={countdownNum}
                          initial={{ scale: 1.4, opacity: 0 }}
                          animate={{ scale: 1, opacity: 1 }}
                          className="font-mono text-3xl font-extrabold text-ink"
                        >
                          {typingState.falseStarted ? (
                            <span className="text-sm text-danger">Too early!</span>
                          ) : (
                            countdownNum
                          )}
                        </motion.div>
                      </div>
                    ) : (
                      <>
                        <div className="font-mono text-3xl font-extrabold tabular-nums text-ink sm:text-4xl">
                          {formatMs(elapsedMs)}
                        </div>
                        {settings.showLiveStats && (
                          <div className="mt-0.5 font-mono text-[11px] font-semibold tabular-nums text-ink-2">
                            {liveKps} k/s · {liveAccuracy}%
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  {/* Rival */}
                  <div className="flex items-center justify-end gap-2.5 text-right">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-extrabold text-ink">
                        {rival.name}
                      </div>
                      <div className="mt-1 flex items-center justify-end gap-1.5">
                        {Array.from({ length: winsNeeded }).map((_, i) => (
                          <span
                            key={i}
                            className={`h-2 w-5 rounded-full ${
                              i < opponentScore ? 'bg-[#FF4D6D]' : 'bg-slate-200 dark:bg-white/12'
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                    <span className="text-xl">{rivalCountry.flag}</span>
                  </div>
                </div>

                {/* Minimal Dual Race Lines */}
                <div className="space-y-1.5">
                  <div className="h-2 overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/8">
                    <div
                      className="h-full rounded-full bg-accent transition-[width] duration-75"
                      style={{ width: `${(typingState.cursor / 26) * 100}%` }}
                    />
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-rose-100/75 dark:bg-white/8">
                    <div
                      className="h-full rounded-full bg-danger transition-[width] duration-75"
                      style={{ width: `${(rivalCursor / 26) * 100}%` }}
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-center">
                {stage === 'countdown' ? (
                  <motion.div
                    key={countdownNum}
                    initial={{ scale: 1.4, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    className="font-mono text-5xl font-extrabold text-ink"
                  >
                    {typingState.falseStarted ? (
                      <span className="text-lg text-danger">Too early!</span>
                    ) : (
                      countdownNum
                    )}
                  </motion.div>
                ) : (
                  <div className="font-mono text-5xl font-extrabold tabular-nums text-ink">
                    {formatMs(elapsedMs)}
                  </div>
                )}
              </div>
            )}

            {/* Round Intermission or Keyboard */}
            <AnimatePresence mode="wait">
              {stage === 'intermission' && lastRoundResult ? (
                <motion.div
                  key="intermission"
                  initial={{ opacity: 0, scale: 0.94 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0 }}
                  className="card mx-auto max-w-sm rounded-3xl p-8 text-center"
                >
                  <div
                    className={`text-xs font-extrabold uppercase tracking-wider ${
                      lastRoundResult.won ? 'text-win' : 'text-danger'
                    }`}
                  >
                    Round {lastRoundResult.roundNumber} {lastRoundResult.won ? 'Won' : 'Lost'}
                  </div>
                  <div className="mt-2 font-mono text-4xl font-extrabold tabular-nums text-ink">
                    {formatMs(lastRoundResult.playerTimeMs)}
                  </div>
                </motion.div>
              ) : (
                <KeyRibbon
                  sequence={typingState.sequence}
                  cursor={typingState.cursor}
                  rivalCursor={!isSolo && settings.showRivalGhost ? rivalCursor : undefined}
                  stunned={stunnedNow}
                  falseStarted={typingState.falseStarted}
                  shakeKey={shakeKey}
                  layoutMode={keyLayout}
                  phase={typingState.phase}
                  stunRemainingRatio={stunRatio}
                  onLetterPress={(letter) => handleKeyInput(letter, true)}
                />
              )}
            </AnimatePresence>
          </div>
        )}
      </div>

      {/* Leave Modal */}
      {confirmExit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="card w-full max-w-xs rounded-3xl p-6 text-center">
            <h3 className="text-base font-bold text-ink">Leave match?</h3>
            <div className="mt-5 flex justify-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmExit(false)}
                className="btn btn-secondary btn-sm"
              >
                Stay
              </button>
              <button
                type="button"
                onClick={() => {
                  clearAllAsync();
                  onExitArena();
                }}
                className="btn btn-primary btn-sm"
              >
                Leave
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
