import './index.css';

import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  getShareData,
  navigateTo,
  navigateToPost,
  showLoginPrompt,
  showToast,
} from '@devvit/web/client';
import { isT3 } from '@devvit/shared-types/tid.js';
import { Loader2, MessageSquareQuote, RefreshCw } from 'lucide-react';
import type {
  BotPreset,
  CupFinishMatchResponse,
  CupMatch,
  CupTournamentView,
  InitPayload,
  KeyLogEntry,
  MatchState,
  PlayerProfile,
  QueueType,
  RaceStartResponse,
  SequenceMode,
  SeriesFormat,
  SoloFinishResponse,
  TwistFinishResponse,
  TwistStartResponse,
} from '../shared/types';
import { AmbientAlphabetBg } from './components/AmbientAlphabetBg';
import { BoardsView } from './components/BoardsView';
import { CountryPickerModal } from './components/CountryPickerModal';
import { FriendDuelModal, QueueOverlay } from './components/QueueAndFriendModal';
import { SettingsModal } from './components/SettingsModal';
import { apiClient, syncServerClock } from './engine/apiClient';
import { soundEngine, type ActiveVoiceCaption } from './engine/soundEngine';
import { useUiPrefs } from './hooks/useUiPrefs';
import { ArenaView, type ArenaSession } from './views/ArenaView';
import { HomeView, type ShellNavTab } from './views/HomeView';
import { ResultView, type AnyResultPayload } from './views/ResultView';

type ScreenState =
  | { kind: 'home' }
  | { kind: 'arena'; session: ArenaSession }
  | { kind: 'result'; payload: AnyResultPayload };

type LaunchIntent = {
  tab?: 'today' | '1v1' | 'cup';
  autoStartSolo?: boolean;
  startTwist?: boolean;
  cupAction?: 'join' | 'watch-final';
};

function consumeLaunchIntent(): LaunchIntent | null {
  try {
    const raw = window.localStorage.getItem('atoz:ui:launchIntent');
    if (!raw) return null;
    window.localStorage.removeItem('atoz:ui:launchIntent');
    return JSON.parse(raw) as LaunchIntent;
  } catch {
    return null;
  }
}

function createGuestProfile(): PlayerProfile {
  return {
    userId: 'guest',
    username: 'Player',
    snoovatarUrl: null,
    countryCode: 'US',
    countryUpdatedAt: 0,
    countryChosen: false,
    rating: 1000,
    rankedWins: 0,
    rankedLosses: 0,
    rankedWinStreak: 0,
    lastRankedAt: 0,
    sprintPbMs: null,
    pbOffsetsMs: null,
    recentTimes: [],
    streak: 0,
    bestStreak: 0,
    lastStreakDay: null,
    letterStats: {},
    createdAt: 0,
  };
}

export function App() {
  const {
    theme,
    toggleTheme,
    audioProfile,
    setAudioProfile,
    settings,
    updateSetting,
    firstRaceHintSeen,
    dismissFirstRaceHint,
  } = useUiPrefs();

  const [initialLaunchIntent] = useState<LaunchIntent | null>(() => consumeLaunchIntent());
  const [homeTab, setHomeTab] = useState<ShellNavTab>(() =>
    initialLaunchIntent?.tab === '1v1'
      ? '1v1'
      : initialLaunchIntent?.tab === 'cup'
        ? 'cup'
        : 'today'
  );
  const [init, setInit] = useState<InitPayload | null>(null);
  const [cup, setCup] = useState<CupTournamentView | null>(null);
  const [cupLoading, setCupLoading] = useState(false);
  const [cupJoining, setCupJoining] = useState(false);
  const [cupStartingMatch, setCupStartingMatch] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [screen, setScreen] = useState<ScreenState>({ kind: 'home' });

  useEffect(() => {
    if (screen.kind === 'home') {
      soundEngine.cancelResultSequence();
      soundEngine.setLobbyMusicWanted(true, 450);
    }
  }, [screen.kind]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [countryPickerOpen, setCountryPickerOpen] = useState(false);
  const [pendingRankedQueue, setPendingRankedQueue] = useState(false);
  const [activeQueue, setActiveQueue] = useState<QueueType | null>(null);
  const [voiceCaption, setVoiceCaption] = useState<ActiveVoiceCaption | null>(null);
  const [friendOpen, setFriendOpen] = useState(() => {
    try {
      const data = getShareData()?.trim().toUpperCase();
      return Boolean(data && data.length === 5);
    } catch {
      return false;
    }
  });
  const [refreshingBoards, setRefreshingBoards] = useState(false);
  const [lastDojo, setLastDojo] = useState<{
    bot: BotPreset;
    sequenceMode: SequenceMode;
    seriesFormat: SeriesFormat;
  } | null>(null);
  const [sharedRoomCode, setSharedRoomCode] = useState<string | undefined>(() => {
    try {
      const data = getShareData()?.trim().toUpperCase();
      return data && data.length === 5 ? data : undefined;
    } catch {
      return undefined;
    }
  });
  const [resultSeq, setResultSeq] = useState(0);

  const autoLaunchRanRef = useRef(false);

  const refreshCup = useCallback(async (dayKey?: string) => {
    setCupLoading(true);
    try {
      const view = await apiClient.getCupState(dayKey);
      setCup(view);
      return view;
    } catch {
      return null;
    } finally {
      setCupLoading(false);
    }
  }, []);

  const refreshInit = useCallback(async () => {
    try {
      await syncServerClock();
      const data = await apiClient.getInit();
      setLoadError(null);
      setInit(data);
      void refreshCup(data.postDayKey);
      return data;
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to connect to game server.');
      return null;
    } finally {
      setLoading(false);
    }
  }, [refreshCup]);

  const handleRequireLogin = useCallback(() => {
    try {
      showLoginPrompt();
    } catch {
      showToast('Please log in to Reddit to play!');
    }
  }, []);

  useEffect(() => {
    const unlock = () => soundEngine.unlockFromGesture();
    window.addEventListener('pointerdown', unlock, { capture: true, once: true, passive: true });
    window.addEventListener('keydown', unlock, { capture: true, once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock, { capture: true });
      window.removeEventListener('keydown', unlock, { capture: true });
    };
  }, []);

  useEffect(() => {
    return soundEngine.subscribeCaptions(setVoiceCaption);
  }, []);

  useEffect(() => {
    let active = true;
    void syncServerClock()
      .then(() => apiClient.getInit())
      .then((data) => {
        if (!active) return;
        setLoadError(null);
        setInit(data);
        void refreshCup(data.postDayKey).then((cupView) => {
          if (
            active &&
            initialLaunchIntent?.cupAction === 'join' &&
            data.profile &&
            cupView?.canJoin &&
            !cupView.joined &&
            !autoLaunchRanRef.current
          ) {
            autoLaunchRanRef.current = true;
            void apiClient.joinCup(data.postDayKey).then((joinedView) => {
              if (active) {
                setCup(joinedView);
                showToast({ appearance: 'success', text: "Joined today's Daily Cup!" });
              }
            }).catch(() => undefined);
          }
        });
        if (
          initialLaunchIntent?.autoStartSolo &&
          !data.isPastDayPost &&
          !autoLaunchRanRef.current
        ) {
          autoLaunchRanRef.current = true;
          if (data.profile) {
            void apiClient
              .startRace({ mode: 'solo-daily' })
              .then((race) => {
                if (!active) return;
                setScreen({
                  kind: 'arena',
                  session: { kind: 'solo', race, viewer: data.profile ?? null },
                });
              })
              .catch((err) => {
                showToast(err instanceof Error ? err.message : 'Unable to start race');
              });
          } else {
            handleRequireLogin();
          }
        } else if (
          initialLaunchIntent?.startTwist &&
          !data.isPastDayPost &&
          !autoLaunchRanRef.current
        ) {
          autoLaunchRanRef.current = true;
          if (data.profile) {
            void apiClient
              .startTwist(data.postDayKey)
              .then((twistSession) => {
                if (!active) return;
                setScreen({
                  kind: 'arena',
                  session: { kind: 'twist', twistSession, viewer: data.profile ?? null },
                });
              })
              .catch((err) => {
                showToast(err instanceof Error ? err.message : 'Unable to start Twist');
              });
          } else {
            handleRequireLogin();
          }
        }
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to connect to game server.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [
    handleRequireLogin,
    initialLaunchIntent?.autoStartSolo,
    initialLaunchIntent?.cupAction,
    initialLaunchIntent?.startTwist,
    refreshCup,
  ]);

  useEffect(() => {
    const onFocus = () => {
      if (screen.kind !== 'arena') {
        void refreshInit();
      }
    };
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
    };
  }, [refreshInit, screen.kind]);

  const launchSoloRace = useCallback(
    async (mode: 'solo-daily' | 'sprint') => {
      try {
        await syncServerClock();
        const race = await apiClient.startRace({ mode });
        setScreen({
          kind: 'arena',
          session: { kind: 'solo', race, viewer: init?.profile ?? null },
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Unable to start race');
      }
    },
    [init]
  );

  const launchTwistRace = useCallback(async () => {
    try {
      await syncServerClock();
      const twistSession = await apiClient.startTwist(init?.postDayKey);
      setScreen({
        kind: 'arena',
        session: { kind: 'twist', twistSession, viewer: init?.profile ?? null },
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to start Daily Twist');
    }
  }, [init]);

  const handleTwistComplete = useCallback(
    (data: TwistFinishResponse, twistSession: TwistStartResponse, keyLog: KeyLogEntry[]) => {
      setResultSeq((s) => s + 1);
      setScreen({
        kind: 'result',
        payload: {
          kind: 'twist',
          data,
          twistSession,
          dayKey: twistSession.dayKey,
          postNumber: twistSession.postNumber ?? init?.postNumber ?? 1,
          subredditName: init?.subredditName ?? null,
          sequence: twistSession.sequence,
          keyLog,
          viewer: data.profile ?? init?.profile ?? null,
        },
      });
      void refreshInit();
    },
    [init?.postNumber, init?.profile, init?.subredditName, refreshInit]
  );

  const handleSoloComplete = useCallback(
    (data: SoloFinishResponse, race: RaceStartResponse, keyLog: KeyLogEntry[]) => {
      setResultSeq((s) => s + 1);
      setScreen({
        kind: 'result',
        payload: {
          kind: 'solo',
          mode: race.mode,
          challengeName: race.challengeName,
          data,
          dayKey: race.dayKey,
          postNumber: race.postNumber ?? init?.postNumber ?? 1,
          subredditName: init?.subredditName ?? null,
          sequence: race.sequence,
          keyLog,
          viewer: data.profile ?? init?.profile ?? null,
        },
      });
      void refreshInit();
    },
    [init?.postNumber, init?.profile, init?.subredditName, refreshInit]
  );

  const handleLiveMatchFound = useCallback(
    async (match: MatchState) => {
      setActiveQueue(null);
      setFriendOpen(false);
      setSharedRoomCode(undefined);
      await syncServerClock();
      const existingProfile = init?.profile ?? null;
      if (!existingProfile) {
        const refreshed = await refreshInit();
        if (!refreshed?.profile) return;
        setScreen({
          kind: 'arena',
          session: { kind: 'live-match', match, viewer: refreshed.profile },
        });
        return;
      }
      setScreen({
        kind: 'arena',
        session: { kind: 'live-match', match, viewer: existingProfile },
      });
    },
    [init, refreshInit]
  );

  const handleLiveMatchComplete = useCallback(
    (
      finalMatch: MatchState,
      reason?: 'cancelled' | 'finished',
      lastRoundKeyLog?: KeyLogEntry[],
      lastRoundSequence?: string[]
    ) => {
      if (reason === 'cancelled' || finalMatch.status === 'cancelled') {
        setScreen({ kind: 'home' });
        setHomeTab('1v1');
        showToast({ appearance: 'neutral', text: "Opponent didn't show up" });
        if (finalMatch.queueOrigin === 'ranked' || finalMatch.queueOrigin === 'duel-daily') {
          setActiveQueue(finalMatch.queueOrigin);
        }
        return;
      }

      const viewerId = init?.profile?.userId ?? finalMatch.playerIds[0];
      const streakAfter = finalMatch.streakUpdate?.streak ?? init?.profile?.streak ?? 0;
      setResultSeq((s) => s + 1);
      setScreen({
        kind: 'result',
        payload: {
          kind: 'match',
          match: finalMatch,
          viewerUserId: viewerId,
          streakAfter,
          postNumber: finalMatch.postNumber ?? init?.postNumber ?? 1,
          subredditName: init?.subredditName ?? null,
          lastRoundSequence,
          lastRoundKeyLog,
        },
      });
      void refreshInit();
    },
    [init?.postNumber, init?.profile?.streak, init?.profile?.userId, init?.subredditName, refreshInit]
  );

  const handleStartRanked = useCallback(() => {
    if (!init?.profile) {
      handleRequireLogin();
      return;
    }
    if (!init.profile.countryChosen) {
      setPendingRankedQueue(true);
      setCountryPickerOpen(true);
      return;
    }
    setActiveQueue('ranked');
  }, [handleRequireLogin, init]);

  const handleStartBotDojo = useCallback(
    (bot: BotPreset, sequenceMode: SequenceMode, seriesFormat: SeriesFormat) => {
      setLastDojo({ bot, sequenceMode, seriesFormat });
      const fallbackViewer = init?.profile ?? createGuestProfile();
      setScreen({
        kind: 'arena',
        session: {
          kind: 'bot-dojo',
          bot,
          sequenceMode,
          seriesFormat,
          viewer: fallbackViewer,
        },
      });
    },
    [init?.profile]
  );

  const handleJoinCup = useCallback(async () => {
    if (!init?.profile) {
      handleRequireLogin();
      return;
    }
    setCupJoining(true);
    try {
      const view = await apiClient.joinCup(init.postDayKey);
      setCup(view);
      showToast({ appearance: 'success', text: "Joined today's Daily Cup!" });
      void refreshInit();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to join Daily Cup.');
    } finally {
      setCupJoining(false);
    }
  }, [handleRequireLogin, init, refreshInit]);

  const handlePlayCupMatch = useCallback(
    async (match: CupMatch) => {
      if (!init?.profile) {
        handleRequireLogin();
        return;
      }
      setCupStartingMatch(true);
      try {
        await syncServerClock();
        const cupSession = await apiClient.startCupMatch(match.matchId, init.postDayKey);
        setScreen({
          kind: 'arena',
          session: { kind: 'cup-match', cupSession, viewer: init.profile },
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Unable to start Cup match.');
      } finally {
        setCupStartingMatch(false);
      }
    },
    [handleRequireLogin, init]
  );

  const handleCupComplete = useCallback(
    (
      res: CupFinishMatchResponse,
      summary: {
        bestSplitMs: number;
        avgAccuracyPct: number;
        lastRoundSequence: string[];
        lastRoundKeyLog: KeyLogEntry[];
      }
    ) => {
      setCup(res.cup);
      setResultSeq((s) => s + 1);
      setScreen({
        kind: 'result',
        payload: {
          kind: 'cup',
          response: res,
          viewer: init?.profile ?? createGuestProfile(),
          postNumber: init?.postNumber ?? 1,
          subredditName: init?.subredditName ?? null,
          bestSplitMs: summary.bestSplitMs,
          avgAccuracyPct: summary.avgAccuracyPct,
          lastRoundSequence: summary.lastRoundSequence,
          lastRoundKeyLog: summary.lastRoundKeyLog,
        },
      });
      void refreshInit();
    },
    [init?.postNumber, init?.profile, init?.subredditName, refreshInit]
  );

  const handleRefreshBoards = useCallback(async () => {
    if (!init) return;
    setRefreshingBoards(true);
    try {
      const freshBoards = await apiClient.getBoards(init.postDayKey);
      setInit((prev) => (prev ? { ...prev, boards: freshBoards } : prev));
    } catch {
      showToast('Failed to refresh boards.');
    } finally {
      setRefreshingBoards(false);
    }
  }, [init]);

  const handlePlayTodayNavigation = useCallback(() => {
    if (!init) return;
    if (init.todayPostId) {
      const t3Id = init.todayPostId.startsWith('t3_') ? init.todayPostId : `t3_${init.todayPostId}`;
      if (isT3(t3Id)) {
        try {
          navigateToPost(t3Id, { presentation: 'expanded' });
          return;
        } catch {
          // fallback to URL navigation below
        }
      }
    }
    if (init.todayPostUrl) {
      navigateTo(init.todayPostUrl);
      return;
    }
    showToast("Today's daily post hasn't been posted yet — check the subreddit feed!");
  }, [init]);

  if (loading && !init) {
    return (
      <div className="dot-matrix flex min-h-dvh flex-col items-center justify-center gap-3 bg-[var(--color-bg)] text-ink">
        <Loader2 className="h-7 w-7 animate-spin text-accent" />
        <p className="text-xs font-bold uppercase tracking-wider text-ink-3">Loading AtoZ 1v1...</p>
      </div>
    );
  }

  if (loadError && !init) {
    return (
      <div className="dot-matrix flex min-h-dvh flex-col items-center justify-center gap-3 bg-[var(--color-bg)] p-4 text-center text-ink">
        <p className="text-sm font-bold text-danger">{loadError}</p>
        <button type="button" onClick={() => void refreshInit()} className="btn btn-primary">
          <RefreshCw className="h-4 w-4" />
          Retry
        </button>
      </div>
    );
  }

  if (!init) return null;

  if (init.isPastDayPost) {
    return (
      <div className="dot-matrix min-h-dvh bg-[var(--color-bg)] text-ink">
        <AmbientAlphabetBg theme={theme} hidden={!settings.showAmbientBg} />
        <div className="relative z-10">
          <BoardsView
            boards={init.boards}
            dayKey={init.postDayKey}
            profile={init.profile}
            rankedStanding={init.rankedStanding}
            initialTab="daily"
            archiveDateLabel={init.postDaily.formattedDate}
            onPlayToday={handlePlayTodayNavigation}
            onRefresh={() => void handleRefreshBoards()}
            refreshing={refreshingBoards}
          />
          {init.todayPostUrl && (
            <div className="mx-auto max-w-3xl px-4 pb-6 text-center text-xs text-ink-3">
              Today&apos;s post link:{' '}
              <button
                type="button"
                onClick={handlePlayTodayNavigation}
                className="cursor-pointer font-semibold text-accent underline"
              >
                {init.todayPostUrl}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const showFriendDialog =
    Boolean(init.profile) && (friendOpen || Boolean(sharedRoomCode && screen.kind === 'home'));

  return (
    <div className="dot-matrix relative min-h-dvh bg-[var(--color-bg)] text-ink">
      {screen.kind === 'arena' && (
        <AmbientAlphabetBg theme={theme} hidden={!settings.showAmbientBg} dimmed />
      )}

      {/* 2s Voice / Roast / Hype Caption Speech Bubble */}
      {voiceCaption && settings.captionsEnabled && (
        <div
          className={`pointer-events-none fixed left-1/2 z-50 w-full max-w-sm -translate-x-1/2 px-3 ${
            screen.kind === 'arena' ? 'bottom-56 sm:bottom-auto sm:top-3' : 'top-3'
          }`}
        >
          <div className="flex items-center gap-2 rounded-2xl border border-accent/35 bg-[var(--color-surface)]/95 px-3.5 py-2 text-xs font-bold text-ink shadow-xl backdrop-blur-md">
            <MessageSquareQuote className="h-4 w-4 shrink-0 text-accent" />
            <span>{voiceCaption.caption}</span>
          </div>
        </div>
      )}

      <div className="relative z-10">
        {screen.kind === 'home' && (
          <HomeView
            init={init}
            cup={cup}
            cupLoading={cupLoading}
            cupJoining={cupJoining}
            cupStartingMatch={cupStartingMatch}
            activeTab={homeTab}
            onSelectTab={(t) => {
              setHomeTab(t);
              if (t === 'cup') void refreshCup(init.postDayKey);
            }}
            theme={theme}
            onToggleTheme={toggleTheme}
            onOpenSettings={() => setSettingsOpen(true)}
            onOpenCountryPicker={() => setCountryPickerOpen(true)}
            onRefreshBoards={() => void handleRefreshBoards()}
            refreshingBoards={refreshingBoards}
            onRefreshCup={() => void refreshCup(init.postDayKey)}
            onJoinCup={() => void handleJoinCup()}
            onPlayCupMatch={(m) => void handlePlayCupMatch(m)}
            onStartSoloDaily={() => void launchSoloRace('solo-daily')}
            onStartDuelDaily={() => setActiveQueue('duel-daily')}
            onStartTwistDaily={() => void launchTwistRace()}
            onStartRanked={handleStartRanked}
            onOpenFriendDuel={() => setFriendOpen(true)}
            onStartSprint={() => void launchSoloRace('sprint')}
            onStartBotDojo={handleStartBotDojo}
            onRequireLogin={handleRequireLogin}
          />
        )}

        {screen.kind === 'arena' && (
          <ArenaView
            session={screen.session}
            settings={settings}
            theme={theme}
            onToggleTheme={toggleTheme}
            audioProfile={audioProfile}
            onChangeAudio={setAudioProfile}
            showFirstRaceHint={!firstRaceHintSeen}
            onDismissHint={dismissFirstRaceHint}
            onSoloComplete={handleSoloComplete}
            onLiveMatchComplete={handleLiveMatchComplete}
            onDojoComplete={(summary) => {
              if (screen.session.kind !== 'bot-dojo') return;
              setResultSeq((s) => s + 1);
              setScreen({
                kind: 'result',
                payload: {
                  kind: 'dojo',
                  botName: screen.session.bot.name,
                  botElo: screen.session.bot.elo,
                  ...summary,
                },
              });
            }}
            onCupComplete={handleCupComplete}
            onTwistComplete={handleTwistComplete}
            onExitArena={() => {
              setScreen({ kind: 'home' });
              void refreshInit();
            }}
          />
        )}

        {screen.kind === 'result' && (
          <ResultView
            key={resultSeq}
            result={screen.payload}
            theme={theme}
            audioProfile={audioProfile}
            postedResultToday={Boolean(init.postedResultToday)}
            onResultPostedToday={() =>
              setInit((prev) => (prev ? { ...prev, postedResultToday: true } : prev))
            }
            onRematchReady={(newMatch) => void handleLiveMatchFound(newMatch)}
            onPlayAgain={() => {
              if (screen.payload.kind === 'solo') {
                void launchSoloRace(screen.payload.mode);
              } else if (screen.payload.kind === 'dojo') {
                if (lastDojo) {
                  handleStartBotDojo(lastDojo.bot, lastDojo.sequenceMode, lastDojo.seriesFormat);
                } else {
                  setScreen({ kind: 'home' });
                }
              } else if (screen.payload.kind === 'cup') {
                setHomeTab('cup');
                setScreen({ kind: 'home' });
              } else if (screen.payload.kind === 'twist') {
                void launchTwistRace();
              } else {
                const mode = screen.payload.match.mode;
                if (mode === 'duel-daily') setActiveQueue('duel-daily');
                else if (mode === 'ranked') setActiveQueue('ranked');
                else setFriendOpen(true);
              }
            }}
            onNextOpponent={
              screen.payload.kind === 'match' &&
              (screen.payload.match.mode === 'duel-daily' ||
                screen.payload.match.mode === 'ranked')
                ? () => {
                    const q: QueueType =
                      screen.payload.kind === 'match' && screen.payload.match.mode === 'ranked'
                        ? 'ranked'
                        : 'duel-daily';
                    setScreen({ kind: 'home' });
                    setHomeTab('1v1');
                    setActiveQueue(q);
                  }
                : undefined
            }
            onOpenBoards={() => {
              setScreen({ kind: 'home' });
              setHomeTab('rankings');
              void handleRefreshBoards();
            }}
            onBackHome={() => {
              if (screen.payload.kind === 'cup') {
                setHomeTab('cup');
              }
              setScreen({ kind: 'home' });
              void refreshInit();
            }}
          />
        )}
      </div>

      {init.profile && (
        <>
          <QueueOverlay
            queue={activeQueue}
            userId={init.profile.userId}
            challengeName={activeQueue === 'ranked' ? 'Ranked Best of 3' : init.daily.duel.name}
            onMatched={(m) => void handleLiveMatchFound(m)}
            onCancel={() => setActiveQueue(null)}
          />

          <FriendDuelModal
            open={showFriendDialog}
            userId={init.profile.userId}
            initialJoinCode={sharedRoomCode}
            onMatched={(m) => void handleLiveMatchFound(m)}
            onClose={() => {
              setFriendOpen(false);
              setSharedRoomCode(undefined);
            }}
          />

          <CountryPickerModal
            open={countryPickerOpen}
            profile={init.profile}
            onSaved={(updatedProfile, updatedStanding) => {
              setInit((prev) =>
                prev ? { ...prev, profile: updatedProfile, rankedStanding: updatedStanding } : prev
              );
              setCountryPickerOpen(false);
              if (pendingRankedQueue) {
                setPendingRankedQueue(false);
                setActiveQueue('ranked');
              }
            }}
            onClose={() => {
              setCountryPickerOpen(false);
              setPendingRankedQueue(false);
            }}
          />
        </>
      )}

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        theme={theme}
        onToggleTheme={toggleTheme}
        audioProfile={audioProfile}
        onChangeAudio={setAudioProfile}
        settings={settings}
        onUpdateSetting={updateSetting}
        profile={init.profile}
        onOpenCountryPicker={() => setCountryPickerOpen(true)}
        onToggleShowRankFlair={(next) => {
          setInit((prev) =>
            prev?.profile
              ? { ...prev, profile: { ...prev.profile, showRankFlair: next } }
              : prev
          );
          void apiClient
            .updatePreferences(next)
            .then((res) => {
              if (res.profile) {
                setInit((prev) => (prev ? { ...prev, profile: res.profile } : prev));
              }
            })
            .catch(() => showToast('Failed to update flair preference.'));
        }}
      />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
