import './index.css';

import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  getShareData,
  navigateTo,
  navigateToPost,
  showLoginPrompt,
  showToast,
} from '@devvit/web/client';
import { isT3 } from '@devvit/shared-types/tid.js';
import { Loader2, RefreshCw } from 'lucide-react';
import type {
  BoardTabId,
  BotPreset,
  InitPayload,
  MatchState,
  QueueType,
  RaceStartResponse,
  SequenceMode,
  SeriesFormat,
  SoloFinishResponse,
} from '../shared/types';
import { BoardsView } from './components/BoardsView';
import { FriendDuelModal, QueueOverlay } from './components/QueueAndFriendModal';
import { SettingsModal } from './components/SettingsModal';
import { apiClient, syncServerClock } from './engine/apiClient';
import { useUiPrefs } from './hooks/useUiPrefs';
import { ArenaView, type ArenaSession } from './views/ArenaView';
import { HomeView } from './views/HomeView';
import { ResultView, type AnyResultPayload } from './views/ResultView';

type ScreenState =
  | { kind: 'home' }
  | { kind: 'boards'; tab: BoardTabId }
  | { kind: 'arena'; session: ArenaSession }
  | { kind: 'result'; payload: AnyResultPayload };

export function App() {
  const {
    theme,
    toggleTheme,
    audioProfile,
    setAudioProfile,
    keyLayout,
    setKeyLayout,
    settings,
    updateSetting,
    firstRaceHintSeen,
    dismissFirstRaceHint,
  } = useUiPrefs();

  const [init, setInit] = useState<InitPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [screen, setScreen] = useState<ScreenState>({ kind: 'home' });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [activeQueue, setActiveQueue] = useState<QueueType | null>(null);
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

  const refreshInit = useCallback(async () => {
    try {
      await syncServerClock();
      const data = await apiClient.getInit();
      setLoadError(null);
      setInit(data);
      return data;
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to connect to game server.');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void syncServerClock()
      .then(() => apiClient.getInit())
      .then((data) => {
        if (!active) return;
        setLoadError(null);
        setInit(data);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to connect to game server.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    const onFocus = () => {
      if (screen.kind !== 'arena') {
        void refreshInit();
      }
    };
    window.addEventListener('focus', onFocus);
    return () => {
      active = false;
      window.removeEventListener('focus', onFocus);
    };
  }, [refreshInit, screen.kind]);

  const handleRequireLogin = useCallback(() => {
    try {
      showLoginPrompt();
    } catch {
      showToast('Please log in to Reddit to play!');
    }
  }, []);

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

  const handleSoloComplete = useCallback(
    (data: SoloFinishResponse, race: RaceStartResponse) => {
      setScreen({
        kind: 'result',
        payload: {
          kind: 'solo',
          mode: race.mode,
          challengeName: race.challengeName,
          data,
          dayKey: race.dayKey,
        },
      });
      void refreshInit();
    },
    [refreshInit]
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
    (finalMatch: MatchState) => {
      const viewerId = init?.profile?.userId ?? finalMatch.playerIds[0];
      const streakAfter = finalMatch.streakUpdate?.streak ?? init?.profile?.streak ?? 0;
      setScreen({
        kind: 'result',
        payload: {
          kind: 'match',
          match: finalMatch,
          viewerUserId: viewerId,
          streakAfter,
        },
      });
      void refreshInit();
    },
    [init?.profile?.streak, init?.profile?.userId, refreshInit]
  );

  const handleStartBotDojo = useCallback(
    (bot: BotPreset, sequenceMode: SequenceMode, seriesFormat: SeriesFormat) => {
      setLastDojo({ bot, sequenceMode, seriesFormat });
      const fallbackViewer = init?.profile ?? {
        userId: 'guest',
        username: 'Player',
        snoovatarUrl: null,
        rating: 1000,
        rankedWins: 0,
        rankedLosses: 0,
        sprintPbMs: null,
        recentTimes: [],
        streak: 0,
        bestStreak: 0,
        lastStreakDay: null,
        createdAt: Date.now(),
      };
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
    [init]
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
        <BoardsView
          boards={init.boards}
          activeTab={screen.kind === 'boards' ? screen.tab : 'today-solo'}
          onSelectTab={(tab) => setScreen({ kind: 'boards', tab })}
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
    );
  }

  const showFriendDialog =
    Boolean(init.profile) && (friendOpen || Boolean(sharedRoomCode && screen.kind === 'home'));

  return (
    <div className="dot-matrix min-h-dvh bg-[var(--color-bg)] text-ink">
      {screen.kind === 'home' && (
        <HomeView
          init={init}
          theme={theme}
          onToggleTheme={toggleTheme}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenBoards={() => setScreen({ kind: 'boards', tab: 'today-solo' })}
          onStartSoloDaily={() => void launchSoloRace('solo-daily')}
          onStartDuelDaily={() => setActiveQueue('duel-daily')}
          onStartRanked={() => setActiveQueue('ranked')}
          onOpenFriendDuel={() => setFriendOpen(true)}
          onStartSprint={() => void launchSoloRace('sprint')}
          onStartBotDojo={handleStartBotDojo}
          onRequireLogin={handleRequireLogin}
        />
      )}

      {screen.kind === 'boards' && (
        <BoardsView
          boards={init.boards}
          activeTab={screen.tab}
          onSelectTab={(tab) => setScreen({ kind: 'boards', tab })}
          onRefresh={() => void handleRefreshBoards()}
          refreshing={refreshingBoards}
          onBack={() => setScreen({ kind: 'home' })}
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
          keyLayout={keyLayout}
          onChangeLayout={setKeyLayout}
          showFirstRaceHint={!firstRaceHintSeen}
          onDismissHint={dismissFirstRaceHint}
          onSoloComplete={handleSoloComplete}
          onLiveMatchComplete={handleLiveMatchComplete}
          onDojoComplete={(summary) => {
            if (screen.session.kind !== 'bot-dojo') return;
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
          onExitArena={() => {
            setScreen({ kind: 'home' });
            void refreshInit();
          }}
        />
      )}

      {screen.kind === 'result' && (
        <ResultView
          result={screen.payload}
          onPlayAgain={() => {
            if (screen.payload.kind === 'solo') {
              void launchSoloRace(screen.payload.mode);
            } else if (screen.payload.kind === 'dojo') {
              if (lastDojo) {
                handleStartBotDojo(lastDojo.bot, lastDojo.sequenceMode, lastDojo.seriesFormat);
              } else {
                setScreen({ kind: 'home' });
              }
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
                  setActiveQueue(q);
                }
              : undefined
          }
          onOpenBoards={() => {
            const targetTab: BoardTabId =
              screen.payload.kind === 'solo'
                ? screen.payload.mode === 'sprint'
                  ? 'sprint'
                  : 'today-solo'
                : screen.payload.kind === 'match' && screen.payload.match.mode === 'ranked'
                  ? 'ranked'
                  : 'today-1v1';
            setScreen({ kind: 'boards', tab: targetTab });
            void handleRefreshBoards();
          }}
          onBackHome={() => {
            setScreen({ kind: 'home' });
            void refreshInit();
          }}
        />
      )}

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
        </>
      )}

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        theme={theme}
        onToggleTheme={toggleTheme}
        audioProfile={audioProfile}
        onChangeAudio={setAudioProfile}
        keyLayout={keyLayout}
        onChangeLayout={setKeyLayout}
        settings={settings}
        onUpdateSetting={updateSetting}
      />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
