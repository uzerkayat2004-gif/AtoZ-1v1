import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { ArenaConfig, ArenaMode, MatchSummary } from '@/shared/types';
import { usePlayerProfile } from '@/client/hooks/usePlayerProfile';
import { AmbientAlphabetBg } from '@/client/components/AmbientAlphabetBg';
import { Navbar, type WebsiteTab } from '@/client/components/Navbar';
import { ProfileModal } from '@/client/components/ProfileModal';
import { LeaderboardCard } from '@/client/components/LeaderboardCard';
import { HubView } from '@/client/views/HubView';
import { BotDojoView } from '@/client/views/BotDojoView';
import { GameLobbyView, type LobbyModeTab } from '@/client/views/GameLobbyView';
import { ArenaView } from '@/client/views/ArenaView';
import { PostMatchView } from '@/client/views/PostMatchView';

type ScreenState =
  | { kind: 'website'; tab: WebsiteTab }
  | { kind: 'game-lobby'; modeTab: LobbyModeTab; initialRoomCode?: string }
  | { kind: 'arena'; config: ArenaConfig; runId: number }
  | { kind: 'post-match'; summary: MatchSummary; config: ArenaConfig };

function arenaModeToLobbyTab(mode: ArenaMode): LobbyModeTab {
  if (mode === 'custom') return 'custom';
  if (mode === 'bot') return 'bots';
  if (mode === 'solo') return 'solo';
  return 'ranked';
}

export function App() {
  const {
    profile,
    history,
    defeatedBots,
    settings,
    updateSetting,
    audioProfile,
    setAudioProfile,
    keyLayout,
    setKeyLayout,
    theme,
    toggleTheme,
    updateIdentity,
    recordSoloRecord,
    recordMatch,
    resetCareerStats,
  } = usePlayerProfile();

  const [screen, setScreen] = useState<ScreenState>({ kind: 'website', tab: 'hub' });
  const [profileModalOpen, setProfileModalOpen] = useState(false);

  useEffect(() => {
    const match = window.location.pathname.match(/^\/duel\/([A-Za-z0-9]{3,10})/);
    if (match?.[1]) {
      setScreen({
        kind: 'game-lobby',
        modeTab: 'custom',
        initialRoomCode: match[1].toUpperCase(),
      });
    }
  }, []);

  const openGameLobby = (modeTab: LobbyModeTab = 'ranked', roomCode?: string) => {
    setProfileModalOpen(false);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    setScreen({ kind: 'game-lobby', modeTab, initialRoomCode: roomCode });
  };

  const launchArena = (config: ArenaConfig) => {
    setProfileModalOpen(false);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    setScreen({ kind: 'arena', config, runId: Date.now() });
  };

  return (
    <div className="relative min-h-screen bg-bg text-ink">
      <AmbientAlphabetBg
        dimmed={screen.kind === 'arena'}
        hidden={!settings.showAmbientBg}
        theme={theme}
      />

      <AnimatePresence mode="wait">
        {screen.kind === 'website' && (
          <motion.div
            key="website"
            className="relative z-10"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
          >
            <Navbar
              activeTab={screen.tab}
              onSelectTab={(tab) => setScreen({ kind: 'website', tab })}
              onOpenProfile={() => setProfileModalOpen(true)}
              onPlay={() => openGameLobby('ranked')}
              profile={profile}
              theme={theme}
              onToggleTheme={toggleTheme}
              audioProfile={audioProfile}
              onChangeAudio={setAudioProfile}
              keyLayout={keyLayout}
              onChangeLayout={setKeyLayout}
            />

            {screen.tab === 'hub' && (
              <HubView
                profile={profile}
                audioProfile={audioProfile}
                modalOpen={profileModalOpen}
                onPlayRanked={() => openGameLobby('ranked')}
                onOpenCustomDuel={() => openGameLobby('custom')}
                onOpenDojo={() => openGameLobby('bots')}
                onStartSoloSprint={() => openGameLobby('solo')}
                onOpenLeaderboards={() =>
                  setScreen({ kind: 'website', tab: 'leaderboards' })
                }
                onRecordSolo={recordSoloRecord}
              />
            )}

            {screen.tab === 'dojo' && (
              <BotDojoView
                soloBestMs={profile.soloBestMs}
                onStartBotDuel={(bot, sequenceMode, seriesFormat) =>
                  launchArena({
                    mode: 'bot',
                    sequenceMode,
                    seriesFormat,
                    bot,
                  })
                }
                onStartSoloSprint={(sequenceMode) =>
                  launchArena({
                    mode: 'solo',
                    sequenceMode,
                    seriesFormat: 3,
                  })
                }
              />
            )}

            {screen.tab === 'leaderboards' && (
              <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
                <div className="space-y-1.5">
                  <div className="eyebrow">Leaderboard</div>
                  <h1 className="hero-heading text-3xl font-extrabold tracking-tight sm:text-4xl">
                    Global &amp; Country Rankings
                  </h1>
                  <p className="text-sm font-medium text-ink-2">
                    Ranked by 1v1 match victories across your Country, Continent, and the World—or
                    switch tabs for Solo fastest sprints.
                  </p>
                </div>
                <LeaderboardCard profile={profile} />
              </div>
            )}
          </motion.div>
        )}

        {screen.kind === 'game-lobby' && (
          <motion.div
            key="game-lobby"
            className="relative z-10"
            initial={{ opacity: 0, scale: 0.99 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
          >
            <GameLobbyView
              initialMode={screen.modeTab}
              initialRoomCode={screen.initialRoomCode}
              profile={profile}
              history={history}
              defeatedBots={defeatedBots}
              settings={settings}
              onUpdateSetting={updateSetting}
              onResetStats={resetCareerStats}
              theme={theme}
              onToggleTheme={toggleTheme}
              audioProfile={audioProfile}
              onChangeAudio={setAudioProfile}
              keyLayout={keyLayout}
              onChangeLayout={setKeyLayout}
              onSaveIdentity={updateIdentity}
              onLaunchArena={launchArena}
              onBackToWebsite={() => setScreen({ kind: 'website', tab: 'hub' })}
            />
          </motion.div>
        )}

        {screen.kind === 'arena' && (
          <motion.div
            key={`arena-${screen.runId}`}
            className="relative z-10"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
          >
            <ArenaView
              config={screen.config}
              profile={profile}
              settings={settings}
              theme={theme}
              onToggleTheme={toggleTheme}
              audioProfile={audioProfile}
              keyLayout={keyLayout}
              onChangeAudio={setAudioProfile}
              onChangeLayout={setKeyLayout}
              onCompleteMatch={(summary) => {
                recordMatch(summary);
                setScreen({ kind: 'post-match', summary, config: screen.config });
              }}
              onRecordSolo={(timeMs, sequenceMode) =>
                sequenceMode === 'classic' ? recordSoloRecord(timeMs) : false
              }
              onPlayRankedFromSolo={() => openGameLobby('ranked')}
              onExitArena={() => openGameLobby(arenaModeToLobbyTab(screen.config.mode))}
            />
          </motion.div>
        )}

        {screen.kind === 'post-match' && (
          <motion.div
            key="post-match"
            className="relative z-10"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
          >
            <PostMatchView
              summary={screen.summary}
              profile={profile}
              onRematch={() =>
                launchArena({
                  ...screen.config,
                  skipMatching: true,
                })
              }
              onQueueNext={() => openGameLobby('ranked')}
              onBackToHub={() => openGameLobby(arenaModeToLobbyTab(screen.config.mode))}
            />
          </motion.div>
        )}
      </AnimatePresence>

      <ProfileModal
        open={profileModalOpen}
        onClose={() => setProfileModalOpen(false)}
        profile={profile}
        history={history}
        onSaveIdentity={updateIdentity}
      />
    </div>
  );
}
