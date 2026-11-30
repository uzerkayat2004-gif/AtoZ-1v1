import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { connectRealtime } from '@devvit/web/client';
import {
  AlertCircle,
  ArrowLeft,
  Columns2,
  Keyboard,
  Moon,
  RotateCcw,
  Rows2,
  Sun,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { generatePresetBotSchedule } from '../../shared/bots';
import { LIVE_MATCH_CONFIG, getMatchRealtimeChannel } from '../../shared/config';
import { generateSequence } from '../../shared/sequences';
import type {
  AudioProfile,
  BotPreset,
  GameSettings,
  KeyLayoutMode,
  MatchState,
  PlayerProfile,
  RaceStartResponse,
  RealtimeMatchEvent,
  SequenceMode,
  SeriesFormat,
  SoloFinishResponse,
  ThemeMode,
} from '../../shared/types';
import { AvatarBadge, AvatarCircle } from '../components/AvatarBadge';
import { KeyRibbon } from '../components/KeyRibbon';
import { apiClient, getServerNowMs } from '../engine/apiClient';
import { soundEngine } from '../engine/soundEngine';
import {
  beginRace,
  computeAccuracy,
  createTypingState,
  extractLetter,
  FALSE_START_STUN_MS,
  formatLimitSeconds,
  formatMs,
  MISTAKE_STUN_MS,
  processTypingKey,
  type TypingState,
} from '../engine/typingEngine';

export type ArenaSession =
  | {
      kind: 'solo';
      race: RaceStartResponse;
      viewer?: PlayerProfile | null | undefined;
    }
  | {
      kind: 'live-match';
      match: MatchState;
      viewer: PlayerProfile;
    }
  | {
      kind: 'bot-dojo';
      bot: BotPreset;
      sequenceMode: SequenceMode;
      seriesFormat: SeriesFormat;
      viewer: PlayerProfile;
    };

type ArenaViewProps = {
  session: ArenaSession;
  settings: GameSettings;
  theme: ThemeMode;
  onToggleTheme: () => void;
  audioProfile: AudioProfile;
  onChangeAudio: (audio: AudioProfile) => void;
  keyLayout: KeyLayoutMode;
  onChangeLayout: (layout: KeyLayoutMode) => void;
  showFirstRaceHint: boolean;
  onDismissHint: () => void;
  onSoloComplete: (res: SoloFinishResponse, race: RaceStartResponse) => void;
  onLiveMatchComplete: (finalMatch: MatchState) => void;
  onDojoComplete: (summary: {
    won: boolean;
    playerScore: number;
    opponentScore: number;
    bestSplitMs: number;
    avgAccuracyPct: number;
  }) => void;
  onExitArena: () => void;
};

type RoundRunnerProps = ArenaViewProps & {
  liveMatch: MatchState | null;
  setLiveMatch: (m: MatchState) => void;
  dojoRound: number;
  dojoPlayerScore: number;
  dojoBotScore: number;
  dojoBanner: string | null;
  onAdvanceDojoRound: (wonRound: boolean, splitMs: number, accPct: number, botMs: number) => void;
};

function ArenaRoundRunner({
  session,
  liveMatch,
  setLiveMatch,
  dojoRound,
  dojoPlayerScore,
  dojoBotScore,
  dojoBanner,
  onAdvanceDojoRound,
  settings,
  theme,
  onToggleTheme,
  audioProfile,
  onChangeAudio,
  keyLayout,
  onChangeLayout,
  showFirstRaceHint,
  onDismissHint,
  onSoloComplete,
  onLiveMatchComplete,
  onExitArena,
}: RoundRunnerProps) {
  const initialSeq = useMemo(() => {
    if (session.kind === 'solo') return session.race.sequence;
    if (session.kind === 'live-match') return liveMatch?.sequence ?? session.match.sequence;
    return generateSequence(session.sequenceMode);
  }, [liveMatch?.sequence, session]);

  const [typingState, setTypingState] = useState<TypingState>(() =>
    createTypingState(initialSeq, 'countdown')
  );
  const [countdownNum, setCountdownNum] = useState<number>(3);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [realtimeRivalCursor, setRealtimeRivalCursor] = useState(0);
  const [botGhostCursor, setBotGhostCursor] = useState(0);
  const [shakeKey, setShakeKey] = useState(0);
  const [stunRatio, setStunRatio] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [waitingOpponentBanner, setWaitingOpponentBanner] = useState<string | null>(null);

  const [dojoStartAtMs] = useState(() => Date.now() + 3000);
  const dojoBotSchedule = useMemo(() => {
    if (session.kind !== 'bot-dojo') return null;
    return generatePresetBotSchedule(session.bot, session.sequenceMode, 26);
  }, [session]);

  const typingRef = useRef(typingState);
  const submittedRef = useRef(false);
  const lastProgressSentAtRef = useRef(0);
  const lastProgressIdxRef = useRef(0);
  const countdownBeepRef = useRef<number | null>(null);
  const pendingRetryRef = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    typingRef.current = typingState;
  }, [typingState]);

  const viewerUserId =
    session.kind === 'live-match'
      ? session.viewer.userId
      : session.kind === 'bot-dojo'
        ? session.viewer.userId
        : 'solo';

  const limitMs =
    session.kind === 'solo'
      ? session.race.limitMs
      : session.kind === 'live-match'
        ? (liveMatch?.roundLimitMs ?? session.match.roundLimitMs)
        : null;

  const submitSoloAttempt = useCallback(
    async (stateSnapshot: TypingState, timedOut: boolean) => {
      if (session.kind !== 'solo' || submittedRef.current) return;
      submittedRef.current = true;

      const exec = async () => {
        setSubmitting(true);
        setSubmitError(null);
        try {
          const res = await apiClient.finishSoloRace({
            raceId: session.race.raceId,
            mode: session.race.mode,
            keyLog: stateSnapshot.keyLog,
            mistakes: stateSnapshot.mistakes,
            falseStarted: stateSnapshot.falseStarted,
            timedOut,
          });
          soundEngine.playMatchEnd(res.passed, audioProfile);
          onDismissHint();
          onSoloComplete(res, session.race);
        } catch (err) {
          setSubmitError(
            err instanceof Error
              ? err.message
              : 'Network error while saving official score. Tap Retry.'
          );
        } finally {
          setSubmitting(false);
        }
      };

      pendingRetryRef.current = exec;
      await exec();
    },
    [audioProfile, onDismissHint, onSoloComplete, session]
  );

  const submitLiveMatchRound = useCallback(
    async (stateSnapshot: TypingState, timedOut: boolean) => {
      if (session.kind !== 'live-match' || !liveMatch || submittedRef.current) return;
      submittedRef.current = true;

      const exec = async () => {
        setSubmitting(true);
        setSubmitError(null);
        try {
          const res = await apiClient.finishMatchRound({
            matchId: liveMatch.matchId,
            round: liveMatch.currentRound,
            keyLog: stateSnapshot.keyLog,
            falseStarted: stateSnapshot.falseStarted,
            timedOut,
          });
          setLiveMatch(res.match);
          if (res.match.status === 'finished') {
            soundEngine.playMatchEnd(res.match.winnerUserId === viewerUserId, audioProfile);
            onDismissHint();
            onLiveMatchComplete(res.match);
          } else if (res.match.status !== 'round-over') {
            setWaitingOpponentBanner('Submitted! Waiting for opponent...');
          }
        } catch (err) {
          setSubmitError(
            err instanceof Error ? err.message : 'Network error submitting round. Tap Retry.'
          );
        } finally {
          setSubmitting(false);
        }
      };

      pendingRetryRef.current = exec;
      await exec();
    },
    [audioProfile, liveMatch, onDismissHint, onLiveMatchComplete, session.kind, setLiveMatch, viewerUserId]
  );

  // Realtime + heartbeat + state polling for live-match
  useEffect(() => {
    if (session.kind !== 'live-match') return;
    const matchId = session.match.matchId;
    let active = true;

    const conn = connectRealtime({
      channel: getMatchRealtimeChannel(matchId),
      onMessage: (raw) => {
        if (!active) return;
        const msg = raw as RealtimeMatchEvent;
        if (!msg) return;

        if (msg.type === 'progress' && msg.userId !== viewerUserId) {
          setRealtimeRivalCursor((prev) => Math.max(prev, msg.index));
        } else if (msg.type === 'round_result') {
          setLiveMatch(msg.match);
          const wonR = msg.summary.winnerUserId === viewerUserId;
          soundEngine.playRoundEnd(wonR, audioProfile);
          setWaitingOpponentBanner(
            msg.summary.replayed
              ? 'Exact tie — replaying round!'
              : wonR
                ? 'Round Won! Next round starting...'
                : 'Round Lost — next round starting...'
          );
        } else if (msg.type === 'round_ready') {
          setWaitingOpponentBanner(null);
          void apiClient.getMatchState(matchId).then((res) => {
            if (active) setLiveMatch(res.match);
          });
        } else if (msg.type === 'match_result' || msg.type === 'opponent_left') {
          setLiveMatch(msg.match);
          if (msg.match.status === 'finished') {
            soundEngine.playMatchEnd(msg.match.winnerUserId === viewerUserId, audioProfile);
            onDismissHint();
            onLiveMatchComplete(msg.match);
          }
        }
      },
    });

    const hbTimer = window.setInterval(() => {
      if (!active) return;
      void apiClient
        .sendHeartbeat(matchId)
        .then((res) => {
          if (!active) return;
          setLiveMatch(res.match);
          if (res.match.status === 'finished') {
            onDismissHint();
            onLiveMatchComplete(res.match);
          }
        })
        .catch(() => undefined);
    }, LIVE_MATCH_CONFIG.heartbeatIntervalMs);

    return () => {
      active = false;
      window.clearInterval(hbTimer);
      void conn.disconnect();
    };
  }, [audioProfile, onDismissHint, onLiveMatchComplete, session, setLiveMatch, viewerUserId]);

  useEffect(() => {
    if (session.kind !== 'live-match' || !liveMatch || liveMatch.status === 'finished') return;
    if (!waitingOpponentBanner && liveMatch.status !== 'round-over') return;

    const timer = window.setInterval(() => {
      void apiClient
        .getMatchState(liveMatch.matchId)
        .then((res) => {
          setLiveMatch(res.match);
          if (res.match.status === 'finished') {
            onDismissHint();
            onLiveMatchComplete(res.match);
          }
        })
        .catch(() => undefined);
    }, 800);

    return () => window.clearInterval(timer);
  }, [liveMatch, onDismissHint, onLiveMatchComplete, session.kind, setLiveMatch, waitingOpponentBanner]);

  useEffect(() => {
    let raf = 0;

    const tick = () => {
      const st = typingRef.current;
      const nowServer = getServerNowMs();
      const targetStartMs =
        session.kind === 'solo'
          ? session.race.serverStartAt
          : session.kind === 'live-match'
            ? (liveMatch?.roundStartAt ?? session.match.roundStartAt)
            : dojoStartAtMs;

      const refNow = session.kind === 'bot-dojo' ? Date.now() : nowServer;

      if (st.phase === 'countdown') {
        const remaining = targetStartMs - refNow;
        if (remaining > 0) {
          const ceilSec = Math.min(3, Math.max(1, Math.ceil(remaining / 1000)));
          setCountdownNum(ceilSec);
          if (countdownBeepRef.current !== ceilSec) {
            countdownBeepRef.current = ceilSec;
            soundEngine.playCountdownTick(ceilSec, audioProfile);
          }
        } else {
          setCountdownNum(0);
          if (countdownBeepRef.current !== 0) {
            countdownBeepRef.current = 0;
            soundEngine.playCountdownTick(0, audioProfile);
          }
          const started = beginRace(st, performance.now());
          typingRef.current = started;
          setTypingState(started);
        }
      } else if (st.phase === 'racing') {
        const perfNow = performance.now();
        const raceElapsed =
          st.startTimeMs !== null ? Math.max(0, perfNow - st.startTimeMs) : 0;
        setElapsedMs(raceElapsed);

        if (perfNow < st.stunnedUntilMs) {
          const denom =
            st.falseStarted && st.keyLog.length === 0 ? FALSE_START_STUN_MS : MISTAKE_STUN_MS;
          setStunRatio((st.stunnedUntilMs - perfNow) / denom);
        } else {
          setStunRatio(0);
        }

        if (session.kind === 'live-match' && liveMatch) {
          const opp = liveMatch.players.find((p) => p.userId !== viewerUserId);
          if (opp?.isBot) {
            const botSched = liveMatch.botSchedules?.[liveMatch.currentRound];
            if (botSched) {
              let bIdx = 0;
              for (const ev of botSched.events) {
                if (ev.atMs > raceElapsed) break;
                if (ev.type === 'key') bIdx = ev.index;
              }
              setBotGhostCursor(bIdx);
            }
          }
        } else if (session.kind === 'bot-dojo' && dojoBotSchedule) {
          let bIdx = 0;
          for (const ev of dojoBotSchedule.events) {
            if (ev.atMs > raceElapsed) break;
            if (ev.type === 'key') bIdx = ev.index;
          }
          setBotGhostCursor(bIdx);
        }

        if (limitMs !== null && raceElapsed >= limitMs) {
          const timedOutState: TypingState = {
            ...st,
            phase: 'finished',
            finishTimeMs: perfNow,
          };
          typingRef.current = timedOutState;
          setTypingState(timedOutState);
          setStunRatio(0);
          if (session.kind === 'solo') {
            void submitSoloAttempt(timedOutState, true);
          } else if (session.kind === 'live-match') {
            void submitLiveMatchRound(timedOutState, true);
          }
        }
      } else {
        setStunRatio(0);
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [
    audioProfile,
    dojoBotSchedule,
    dojoStartAtMs,
    limitMs,
    liveMatch,
    session,
    submitLiveMatchRound,
    submitSoloAttempt,
    viewerUserId,
  ]);

  const handleLetterInput = useCallback(
    (rawKey: string) => {
      soundEngine.unlockFromGesture();
      const current = typingRef.current;
      const nowPerf = performance.now();
      const outcome = processTypingKey(current, rawKey, nowPerf);

      if (outcome.type === 'ignored' || outcome.type === 'stunned-locked') {
        return;
      }

      if (outcome.type === 'false-start') {
        typingRef.current = outcome.state;
        setTypingState(outcome.state);
        soundEngine.playFalseStart(audioProfile);
        setShakeKey((k) => k + 1);
        return;
      }

      if (outcome.type === 'miss') {
        typingRef.current = outcome.state;
        setTypingState(outcome.state);
        soundEngine.playStun(audioProfile);
        setStunRatio(1);
        setShakeKey((k) => k + 1);
        return;
      }

      typingRef.current = outcome.state;
      setTypingState(outcome.state);
      setStunRatio(0);
      soundEngine.playKeyHit(outcome.state.cursor - 1, audioProfile);

      if (session.kind === 'live-match' && liveMatch) {
        const nowMs = Date.now();
        if (
          outcome.completed ||
          (outcome.state.cursor > lastProgressIdxRef.current &&
            nowMs - lastProgressSentAtRef.current >= LIVE_MATCH_CONFIG.progressThrottleMs)
        ) {
          lastProgressSentAtRef.current = nowMs;
          lastProgressIdxRef.current = outcome.state.cursor;
          void apiClient.sendProgress(liveMatch.matchId, outcome.state.cursor).catch(() => undefined);
        }
      }

      if (outcome.completed) {
        if (session.kind === 'solo') {
          void submitSoloAttempt(outcome.state, false);
        } else if (session.kind === 'live-match') {
          void submitLiveMatchRound(outcome.state, false);
        } else if (session.kind === 'bot-dojo' && dojoBotSchedule) {
          const playerTime = outcome.elapsedMs;
          const wonRound = playerTime <= dojoBotSchedule.totalMs;
          const acc = computeAccuracy(outcome.state.sequence.length, outcome.state.mistakes);
          soundEngine.playRoundEnd(wonRound, audioProfile);
          onAdvanceDojoRound(wonRound, playerTime, acc, dojoBotSchedule.totalMs);
        }
      }
    },
    [
      audioProfile,
      dojoBotSchedule,
      liveMatch,
      onAdvanceDojoRound,
      session.kind,
      submitLiveMatchRound,
      submitSoloAttempt,
    ]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.isTrusted || e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }
      if (e.key === ' ') {
        e.preventDefault();
        return;
      }
      const letter = extractLetter(e.key);
      if (!letter) return;
      e.preventDefault();
      handleLetterInput(letter);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (!e.isTrusted || e.isComposing || !settings.keyUpSound) return;
      if (typingRef.current.phase === 'racing' && extractLetter(e.key)) {
        soundEngine.playKeyUp(audioProfile);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [audioProfile, handleLetterInput, settings.keyUpSound]);

  const handleLeaveClick = async () => {
    if (session.kind === 'live-match' && liveMatch && liveMatch.status !== 'finished') {
      try {
        await apiClient.forfeitMatch(liveMatch.matchId);
      } catch {
        // Ignore network errors while exiting
      }
    }
    onExitArena();
  };

  const selfPlayer =
    session.kind === 'live-match' && liveMatch
      ? (liveMatch.players.find((p) => p.userId === viewerUserId) ?? session.viewer)
      : session.viewer ?? null;

  const oppPlayer =
    session.kind === 'live-match' && liveMatch
      ? liveMatch.players.find((p) => p.userId !== viewerUserId)
      : session.kind === 'bot-dojo'
        ? {
            username: session.bot.name,
            snoovatarUrl: null,
            isBot: true,
          }
        : null;

  const isBotOpp = Boolean(oppPlayer?.isBot);
  const rivalCursor = isBotOpp ? botGhostCursor : realtimeRivalCursor;
  const stunned = typingState.phase === 'racing' && stunRatio > 0;

  const selfScore =
    session.kind === 'live-match' && liveMatch
      ? (liveMatch.scores[viewerUserId] ?? 0)
      : dojoPlayerScore;
  const oppScore =
    session.kind === 'live-match' && liveMatch && oppPlayer
      ? (liveMatch.scores[
          liveMatch.players.find((p) => p.userId !== viewerUserId)?.userId ?? ''
        ] ?? 0)
      : dojoBotScore;

  const totalLetters = typingState.sequence.length;
  const playerPct = Math.round((typingState.cursor / Math.max(1, totalLetters)) * 100);
  const rivalPct = Math.round((rivalCursor / Math.max(1, totalLetters)) * 100);
  const accuracy = computeAccuracy(typingState.cursor, typingState.mistakes);

  const headerTitle =
    session.kind === 'solo'
      ? session.race.challengeName
      : session.kind === 'live-match'
        ? liveMatch?.unrankedBotFallback
          ? 'Unranked: practice vs bot'
          : liveMatch?.mode === 'duel-daily'
            ? `1v1 Daily · Round ${liveMatch.currentRound}`
            : liveMatch?.mode === 'friend'
              ? `Friend Duel · Round ${liveMatch.currentRound}`
              : `Ranked 1v1 · Round ${liveMatch?.currentRound ?? 1}`
        : `Dojo vs ${session.bot.name} · Round ${dojoRound}`;

  return (
    <div className="dot-matrix flex h-dvh w-full flex-col justify-between overflow-hidden bg-[var(--color-bg)] px-2.5 py-2 sm:px-5 sm:py-4">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => void handleLeaveClick()}
          className="btn btn-ghost btn-sm px-2 text-xs"
        >
          <ArrowLeft className="h-4 w-4" />
          Leave
        </button>

        <div className="min-w-0 text-center">
          <div className="truncate font-mono text-xs font-extrabold uppercase tracking-wider text-accent">
            {headerTitle}
          </div>
          {session.kind === 'solo' && session.race.isPractice && (
            <div className="text-[10px] font-bold text-ink-3">Practice Attempt</div>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() =>
              onChangeLayout(
                keyLayout === 'two-row'
                  ? 'qwerty-3d'
                  : keyLayout === 'qwerty-3d'
                    ? 'single-ribbon'
                    : 'two-row'
              )
            }
            className="btn btn-ghost btn-sm px-2"
            title="Switch keyboard layout"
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
            onClick={() => onChangeAudio(audioProfile === 'mute' ? 'thock' : 'mute')}
            className="btn btn-ghost btn-sm px-2"
            title={audioProfile === 'mute' ? 'Unmute audio' : 'Mute audio'}
          >
            {audioProfile === 'mute' ? (
              <VolumeX className="h-4 w-4" />
            ) : (
              <Volume2 className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            className="btn btn-ghost btn-sm px-2"
            title="Toggle theme"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </header>

      <div className="mx-auto w-full max-w-4xl space-y-2">
        <div className="flex items-center justify-between gap-3 px-1">
          <div className="flex items-baseline gap-2">
            <span
              className={`font-mono text-3xl font-extrabold tracking-tight sm:text-4xl ${
                typingState.phase === 'countdown'
                  ? 'text-accent'
                  : limitMs !== null && limitMs - elapsedMs < 2500
                    ? 'text-danger'
                    : 'text-ink'
              }`}
            >
              {typingState.phase === 'countdown'
                ? countdownNum > 0
                  ? `${countdownNum}...`
                  : 'GO!'
                : formatMs(elapsedMs)}
            </span>
            {limitMs !== null && (
              <span className="font-mono text-xs font-bold text-ink-3">
                / {formatLimitSeconds(limitMs)} limit
              </span>
            )}
          </div>

          {settings.showLiveStats && (
            <div className="flex items-center gap-2 font-mono text-xs font-bold text-ink-2">
              <span>{accuracy}% acc</span>
              {typingState.mistakes > 0 && (
                <span className="text-danger">{typingState.mistakes} err</span>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          <div className="subtile flex items-center gap-2.5 rounded-xl px-3 py-1.5">
            {selfPlayer ? (
              <AvatarCircle
                username={selfPlayer.username}
                snoovatarUrl={selfPlayer.snoovatarUrl}
                size="xs"
              />
            ) : null}
            <span className="font-mono text-xs font-extrabold text-accent">YOU</span>
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-black/8 dark:bg-white/10">
              <div
                className="h-full rounded-full bg-accent transition-all duration-75"
                style={{ width: `${playerPct}%` }}
              />
            </div>
            <span className="font-mono text-xs font-bold text-ink">
              {oppPlayer ? `${selfScore} · ` : ''}
              {typingState.cursor}/{totalLetters}
            </span>
          </div>

          {oppPlayer && settings.showRivalGhost && (
            <div className="subtile flex items-center gap-2.5 rounded-xl px-3 py-1.5">
              <AvatarBadge
                username={oppPlayer.username}
                snoovatarUrl={oppPlayer.snoovatarUrl}
                isBot={oppPlayer.isBot}
                size="xs"
              />
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-black/8 dark:bg-white/10">
                <div
                  className="h-full rounded-full bg-[#FF4D6D] transition-all duration-75"
                  style={{ width: `${rivalPct}%` }}
                />
              </div>
              <span className="font-mono text-xs font-bold text-ink-2">
                {oppScore} · {rivalCursor}/{totalLetters}
              </span>
            </div>
          )}
        </div>

        {showFirstRaceHint && typingState.cursor < 4 && (
          <div className="rounded-xl border border-accent/25 bg-accent/10 px-3 py-1.5 text-center text-xs font-semibold text-accent">
            Tap highlighted letter tiles or use your keyboard as soon as GO! appears.
          </div>
        )}

        {(waitingOpponentBanner || dojoBanner) && (
          <div className="rounded-xl bg-accent/15 px-3 py-2 text-center text-xs font-bold text-accent">
            {waitingOpponentBanner ?? dojoBanner}
          </div>
        )}

        {submitError && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger/40 bg-rose-500/12 px-3 py-2 text-xs font-semibold text-danger">
            <span className="inline-flex items-center gap-1.5">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {submitError}
            </span>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void pendingRetryRef.current?.()}
              className="btn btn-primary btn-sm"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {submitting ? 'Retrying...' : 'Retry Submit'}
            </button>
          </div>
        )}
      </div>

      <div className="mx-auto w-full max-w-5xl pb-1">
        <KeyRibbon
          sequence={typingState.sequence}
          cursor={typingState.cursor}
          rivalCursor={oppPlayer ? rivalCursor : undefined}
          stunned={stunned}
          falseStarted={typingState.falseStarted}
          shakeKey={shakeKey}
          layoutMode={keyLayout}
          phase={typingState.phase}
          stunRemainingRatio={stunRatio}
          onLetterPress={handleLetterInput}
        />
      </div>
    </div>
  );
}

export function ArenaView(props: ArenaViewProps) {
  const { session, audioProfile, onDojoComplete } = props;
  const [liveMatch, setLiveMatch] = useState<MatchState | null>(
    session.kind === 'live-match' ? session.match : null
  );
  const [dojoRound, setDojoRound] = useState(1);
  const [dojoPlayerScore, setDojoPlayerScore] = useState(0);
  const [dojoBotScore, setDojoBotScore] = useState(0);
  const [dojoSplits, setDojoSplits] = useState<number[]>([]);
  const [dojoAccuracies, setDojoAccuracies] = useState<number[]>([]);
  const [dojoBanner, setDojoBanner] = useState<string | null>(null);

  const handleAdvanceDojoRound = useCallback(
    (wonRound: boolean, splitMs: number, accPct: number, botMs: number) => {
      if (session.kind !== 'bot-dojo') return;
      const nextPS = dojoPlayerScore + (wonRound ? 1 : 0);
      const nextBS = dojoBotScore + (wonRound ? 0 : 1);
      const nextSplits = [...dojoSplits, splitMs];
      const nextAccs = [...dojoAccuracies, accPct];
      const winsNeeded = Math.ceil(session.seriesFormat / 2);

      if (nextPS >= winsNeeded || nextBS >= winsNeeded) {
        soundEngine.playMatchEnd(nextPS >= winsNeeded, audioProfile);
        onDojoComplete({
          won: nextPS >= winsNeeded,
          playerScore: nextPS,
          opponentScore: nextBS,
          bestSplitMs: Math.min(...nextSplits),
          avgAccuracyPct:
            Math.round((nextAccs.reduce((a, b) => a + b, 0) / nextAccs.length) * 10) / 10,
        });
      } else {
        setDojoPlayerScore(nextPS);
        setDojoBotScore(nextBS);
        setDojoSplits(nextSplits);
        setDojoAccuracies(nextAccs);
        setDojoBanner(
          `${wonRound ? 'Round Won' : 'Bot Won Round'} (${formatMs(splitMs)} vs ${formatMs(botMs)})`
        );
        window.setTimeout(() => {
          setDojoBanner(null);
          setDojoRound((r) => r + 1);
        }, 1800);
      }
    },
    [
      audioProfile,
      dojoAccuracies,
      dojoBotScore,
      dojoPlayerScore,
      dojoSplits,
      onDojoComplete,
      session,
    ]
  );

  const roundKey =
    session.kind === 'solo'
      ? session.race.raceId
      : session.kind === 'live-match'
        ? `${liveMatch?.matchId ?? session.match.matchId}_r${liveMatch?.currentRound ?? 1}_${liveMatch?.roundSeed ?? ''}`
        : `dojo_r${dojoRound}`;

  return (
    <ArenaRoundRunner
      key={roundKey}
      {...props}
      liveMatch={liveMatch}
      setLiveMatch={setLiveMatch}
      dojoRound={dojoRound}
      dojoPlayerScore={dojoPlayerScore}
      dojoBotScore={dojoBotScore}
      dojoBanner={dojoBanner}
      onAdvanceDojoRound={handleAdvanceDojoRound}
    />
  );
}
