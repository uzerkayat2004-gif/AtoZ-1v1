import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  Bot,
  Check,
  Copy,
  Download,
  Flame,
  Gamepad2,
  Globe,
  Link2,
  MapPin,
  Moon,
  RefreshCw,
  RotateCcw,
  Settings,
  Shield,
  Swords,
  Timer,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import { BOT_PRESETS, pickRivalForElo } from '@/shared/bots';
import { COUNTRIES, getCountryByCode } from '@/shared/countries';
import { TIERS, getTierInfo } from '@/shared/elo';
import { getPlayerGeoRanks } from '@/shared/leaderboardData';
import type {
  ArenaConfig,
  AudioProfile,
  BotPreset,
  GameSettings,
  KeyLayoutMode,
  MatchSummary,
  PlayerProfile,
  SequenceMode,
  SeriesFormat,
  ThemeMode,
} from '@/shared/types';
import { soundEngine } from '@/client/engine/soundEngine';
import { formatMs } from '@/client/engine/typingEngine';
import { dispatchKeyPulse } from '@/client/components/AmbientAlphabetBg';
import { LeaderboardCard } from '@/client/components/LeaderboardCard';
import { Logo } from '@/client/components/Navbar';
import { TierBadge } from '@/client/components/TierBadge';

export type LobbyModeTab = 'ranked' | 'custom' | 'bots' | 'solo';
type GameNavTab = 'play' | 'modes' | 'rankings' | 'career' | 'settings';
type ModesSubView = 'grid' | 'friend' | 'bots' | 'solo';

interface GameLobbyViewProps {
  initialMode?: LobbyModeTab;
  initialRoomCode?: string;
  profile: PlayerProfile;
  history: MatchSummary[];
  defeatedBots: string[];
  settings: GameSettings;
  onUpdateSetting: <K extends keyof GameSettings>(key: K, value: GameSettings[K]) => void;
  onResetStats: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  audioProfile: AudioProfile;
  onChangeAudio: (audio: AudioProfile) => void;
  keyLayout: KeyLayoutMode;
  onChangeLayout: (layout: KeyLayoutMode) => void;
  onSaveIdentity: (username: string, countryCode: string) => void;
  onLaunchArena: (config: ArenaConfig) => void;
  onBackToWebsite: () => void;
}

const GAME_TABS: Array<{
  id: GameNavTab;
  label: string;
  icon: typeof Swords;
}> = [
  { id: 'play', label: 'Play', icon: Swords },
  { id: 'modes', label: 'Modes', icon: Gamepad2 },
  { id: 'rankings', label: 'Rankings', icon: Trophy },
  { id: 'career', label: 'Career', icon: Shield },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const SEQ_OPTIONS: Array<{ value: SequenceMode; label: string }> = [
  { value: 'classic', label: 'A → Z' },
  { value: 'reverse', label: 'Z → A' },
  { value: 'shuffled', label: 'Random' },
];

function makeRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

function CreamySwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`creamy-toggle ${checked ? 'creamy-toggle-on' : 'creamy-toggle-off'}`}
    >
      <span className="creamy-toggle-knob" />
    </button>
  );
}

export function GameLobbyView({
  initialMode = 'ranked',
  initialRoomCode,
  profile,
  history,
  defeatedBots,
  settings,
  onUpdateSetting,
  onResetStats,
  theme,
  onToggleTheme,
  audioProfile,
  onChangeAudio,
  keyLayout,
  onChangeLayout,
  onSaveIdentity,
  onLaunchArena,
  onBackToWebsite,
}: GameLobbyViewProps) {
  const [navTab, setNavTab] = useState<GameNavTab>(() => {
    if (initialRoomCode || initialMode !== 'ranked') return 'modes';
    return 'play';
  });
  const [modesView, setModesView] = useState<ModesSubView>(() => {
    if (initialRoomCode || initialMode === 'custom') return 'friend';
    if (initialMode === 'bots') return 'bots';
    if (initialMode === 'solo') return 'solo';
    return 'grid';
  });

  // Play Tab Matchmaking Queue
  const [queueState, setQueueState] = useState<'idle' | 'searching' | 'found'>('idle');
  const [queueSec, setQueueSec] = useState(0);
  const [radarIdx, setRadarIdx] = useState(0);
  const [matchedRival, setMatchedRival] = useState<BotPreset | null>(null);
  const queueTimersRef = useRef<number[]>([]);

  // Friend Room
  const [hostCode, setHostCode] = useState(() => makeRoomCode());
  const [joinCode, setJoinCode] = useState(() => initialRoomCode ?? '');
  const [customFormat, setCustomFormat] = useState<SeriesFormat>(3);
  const [customSeq, setCustomSeq] = useState<SequenceMode>('classic');
  const [copiedLink, setCopiedLink] = useState(false);

  // Bots & Solo
  const [botSeq, setBotSeq] = useState<SequenceMode>('classic');
  const [soloSeq, setSoloSeq] = useState<SequenceMode>('classic');

  // Career Identity Editor
  const [draftName, setDraftName] = useState(profile.username);
  const [draftCountry, setDraftCountry] = useState(profile.countryCode);
  const [savedToast, setSavedToast] = useState(false);

  // Settings Actions
  const [testPressed, setTestPressed] = useState(false);
  const [exportedToast, setExportedToast] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const playerCountry = getCountryByCode(profile.countryCode);
  const tierInfo = getTierInfo(profile.elo);
  const geoRanks = getPlayerGeoRanks(profile);
  const isDark = theme === 'dark';

  // Computed Detailed Career Metrics
  const careerStats = useMemo(() => {
    const winRate =
      profile.matchesPlayed > 0
        ? Math.round((profile.wins / profile.matchesPlayed) * 100)
        : 0;
    const bestMatchSplitMs =
      history.length > 0
        ? Math.min(...history.map((m) => m.bestSplitMs))
        : null;
    const overallFastestMs =
      profile.soloBestMs !== null && bestMatchSplitMs !== null
        ? Math.min(profile.soloBestMs, bestMatchSplitMs)
        : profile.soloBestMs ?? bestMatchSplitMs;
    const peakKps =
      overallFastestMs && overallFastestMs > 0
        ? (26 / (overallFastestMs / 1000)).toFixed(2)
        : '—';
    const avgAccuracy =
      history.length > 0
        ? (
            history.reduce((sum, m) => sum + m.avgAccuracyPct, 0) / history.length
          ).toFixed(1)
        : '—';
    const hasFlawlessRound = history.some((m) =>
      m.rounds.some((r) => r.accuracyPct >= 100)
    );
    const totalRoundsWon = history.reduce((sum, m) => sum + m.playerScore, 0);

    return {
      winRate,
      bestMatchSplitMs,
      overallFastestMs,
      peakKps,
      avgAccuracy,
      hasFlawlessRound,
      totalRoundsWon,
    };
  }, [history, profile.matchesPlayed, profile.soloBestMs, profile.wins]);

  const achievements = useMemo(
    () => [
      {
        id: 'first-win',
        title: 'First Victory',
        desc: 'Win your first 1v1 match',
        unlocked: profile.wins >= 1,
      },
      {
        id: 'sub-5',
        title: 'Sub-5 Sprinter',
        desc: 'Finish A → Z in under 5.000s',
        unlocked:
          careerStats.overallFastestMs !== null &&
          careerStats.overallFastestMs < 5000,
      },
      {
        id: 'sub-4',
        title: 'Sub-4 Lightning',
        desc: 'Finish A → Z in under 4.000s',
        unlocked:
          careerStats.overallFastestMs !== null &&
          careerStats.overallFastestMs < 4000,
      },
      {
        id: 'flawless',
        title: 'Flawless Hands',
        desc: 'Complete a duel round at 100% accuracy',
        unlocked: careerStats.hasFlawlessRound,
      },
      {
        id: 'streak-3',
        title: 'On Fire',
        desc: 'Reach a 3+ match win streak',
        unlocked: profile.bestWinStreak >= 3,
      },
      {
        id: 'bot-slayer',
        title: 'Bot Conqueror',
        desc: 'Defeat all 7 Practice Bots',
        unlocked: defeatedBots.length >= BOT_PRESETS.length,
      },
    ],
    [
      careerStats.hasFlawlessRound,
      careerStats.overallFastestMs,
      defeatedBots.length,
      profile.bestWinStreak,
      profile.wins,
    ]
  );

  const clearQueueTimers = useCallback(() => {
    queueTimersRef.current.forEach((id) => window.clearTimeout(id));
    queueTimersRef.current = [];
  }, []);

  useEffect(() => clearQueueTimers, [clearQueueTimers]);

  const cancelQueue = useCallback(() => {
    clearQueueTimers();
    setQueueState('idle');
    setQueueSec(0);
    setMatchedRival(null);
  }, [clearQueueTimers]);

  const startRankedQueue = useCallback(() => {
    clearQueueTimers();
    setQueueState('searching');
    setQueueSec(0);
    soundEngine.playQueueTick(audioProfile);

    const cycleInterval = window.setInterval(() => {
      setRadarIdx((i) => (i + 1) % COUNTRIES.length);
    }, 140);
    queueTimersRef.current.push(cycleInterval as unknown as number);

    const tick1 = window.setTimeout(() => {
      setQueueSec(1);
      soundEngine.playQueueTick(audioProfile);
    }, 650);

    const tick2 = window.setTimeout(() => {
      setQueueSec(2);
      soundEngine.playQueueTick(audioProfile);
    }, 1300);

    const foundTimer = window.setTimeout(() => {
      window.clearInterval(cycleInterval);
      const rival = pickRivalForElo(profile.elo);
      setMatchedRival(rival);
      setQueueState('found');
      soundEngine.playMatchFound(audioProfile);
      dispatchKeyPulse('A');

      const launchTimer = window.setTimeout(() => {
        onLaunchArena({
          mode: 'ranked',
          sequenceMode: 'classic',
          seriesFormat: 3,
          bot: rival,
          skipMatching: true,
        });
      }, 1100);
      queueTimersRef.current.push(launchTimer);
    }, 1650);

    queueTimersRef.current.push(tick1, tick2, foundTimer);
  }, [audioProfile, clearQueueTimers, onLaunchArena, profile.elo]);

  const switchNav = (tab: GameNavTab) => {
    if (queueState !== 'idle') cancelQueue();
    setNavTab(tab);
    if (tab === 'modes') setModesView('grid');
    soundEngine.playKeyHit(2, audioProfile);
  };

  const shareUrl = `${window.location.origin}/duel/${hostCode}`;
  const radarCountry = COUNTRIES[radarIdx % COUNTRIES.length] ?? COUNTRIES[0];
  const matchedCountry = matchedRival
    ? getCountryByCode(matchedRival.countryCode)
    : radarCountry;
  const memberSince = new Date(profile.createdAt).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  const segWrapCls =
    'rounded-xl border border-slate-200/80 bg-slate-100/90 p-1 dark:border-white/8 dark:bg-[#161513]';
  const segActiveCls =
    'bg-white text-slate-900 shadow-xs dark:bg-[#2C2A27] dark:text-[#F5F2EB]';

  return (
    <div className="relative z-10 flex min-h-screen flex-col md:h-screen md:flex-row md:overflow-hidden">
      {/* LEFT GAME SIDEBAR RAIL */}
      <aside className="p-3 sm:p-4 md:flex md:h-full md:w-62 md:shrink-0 md:flex-col">
        <div className="glass-dock flex h-full flex-row items-center justify-between gap-2 rounded-3xl px-4 py-3 md:flex-col md:items-stretch md:p-4">
          {/* Top Brand */}
          <div className="flex items-center justify-between md:px-1 md:pb-4">
            <button
              type="button"
              onClick={() => switchNav('play')}
              className="cursor-pointer"
            >
              <Logo />
            </button>
          </div>

          {/* Dedicated Game Navigation Tabs */}
          <nav className="flex items-center gap-1 md:flex-1 md:flex-col md:items-stretch md:gap-1.5">
            {GAME_TABS.map((item) => {
              const active = navTab === item.id;
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => switchNav(item.id)}
                  className={`relative flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-xs font-bold transition-colors md:px-3.5 md:py-2.5 md:text-sm ${
                    active ? 'text-ink' : 'text-ink-2 hover:text-ink'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="game-rail-active"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute inset-0 rounded-xl border border-indigo-200/80 bg-indigo-50/90 shadow-2xs dark:border-white/10 dark:bg-[#262522]"
                    />
                  )}
                  <Icon
                    className={`relative z-10 h-4 w-4 shrink-0 ${
                      active ? 'text-accent' : 'opacity-75'
                    }`}
                  />
                  <span className="relative z-10 hidden sm:inline">{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Bottom: Player Card + Creamy Dark Mode Switch (Matches Screenshot!) + Exit */}
          <div className="hidden space-y-3 border-t border-slate-200/80 pt-4 dark:border-white/8 md:block">
            <button
              type="button"
              onClick={() => switchNav('career')}
              className="subtile flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2.5 text-left transition hover:border-accent"
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="text-base">{playerCountry.flag}</span>
                <span className="truncate text-xs font-extrabold text-ink">
                  {profile.username}
                </span>
              </div>
              <span className="font-mono text-xs font-extrabold text-accent">
                {profile.elo}
              </span>
            </button>

            <div className="flex items-center justify-between px-1.5 py-0.5">
              <span className="flex items-center gap-2 text-xs font-semibold text-ink-2">
                <Moon className="h-3.5 w-3.5" />
                Dark Mode
              </span>
              <CreamySwitch
                checked={isDark}
                onChange={onToggleTheme}
                label="Toggle Dark Mode"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                cancelQueue();
                onBackToWebsite();
              }}
              className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl py-1.5 text-xs font-semibold text-ink-3 transition hover:text-ink"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Exit to Website
            </button>
          </div>
        </div>
      </aside>

      {/* RIGHT MAIN GAME VIEWPORT */}
      <main className="flex flex-1 flex-col overflow-y-auto px-4 py-4 sm:px-8 sm:py-6">
        <AnimatePresence mode="wait">
          {/* =========================================================
              TAB 1: PLAY — CLEAN HEROIC MATCH STAGE (UNTOUCHED & CRISP)
             ========================================================= */}
          {navTab === 'play' && (
            <motion.div
              key="view-play"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
              className="m-auto flex w-full max-w-2xl flex-col items-center space-y-7 text-center"
            >
              {/* Mode Indicator Pill */}
              <button
                type="button"
                onClick={() => switchNav('modes')}
                className="subtile inline-flex cursor-pointer items-center gap-2 rounded-full px-4 py-1.5 text-xs font-bold text-ink shadow-2xs transition hover:border-accent"
              >
                <Swords className="h-3.5 w-3.5 text-accent" />
                <span>Ranked 1v1 · Best of 3</span>
                <span className="text-accent">Change →</span>
              </button>

              {/* Fighter VS Opponent Stage */}
              <div className="glass-bezel w-full">
                <div className="glass-chamber dot-matrix grid grid-cols-1 items-center gap-6 p-7 sm:grid-cols-[1fr_auto_1fr] sm:p-10">
                  {/* Your Fighter Pod */}
                  <div className="flex flex-col items-center">
                    <div className="subtile flex h-20 w-20 items-center justify-center rounded-3xl text-4xl shadow-sm">
                      {playerCountry.flag}
                    </div>
                    <div className="mt-3.5 text-lg font-extrabold text-ink">
                      {profile.username}
                    </div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <TierBadge tier={tierInfo.tier.name} size="xs" />
                      <span className="font-mono text-xs font-bold text-accent">
                        {profile.elo}
                      </span>
                    </div>
                  </div>

                  {/* Center VS */}
                  <div className="playful-gradient-text font-mono text-2xl font-extrabold tracking-widest sm:text-3xl">
                    VS
                  </div>

                  {/* Opponent Pod */}
                  <div className="flex flex-col items-center">
                    {queueState === 'idle' && (
                      <>
                        <div className="flex h-20 w-20 items-center justify-center rounded-3xl border-2 border-dashed border-slate-300 bg-white/50 font-mono text-2xl font-extrabold text-ink-3 dark:border-white/12 dark:bg-white/[0.03]">
                          ?
                        </div>
                        <div className="mt-3.5 text-lg font-bold text-ink-3">
                          Opponent
                        </div>
                        <div className="mt-1.5 font-mono text-xs font-semibold text-ink-3">
                          Skill Matched
                        </div>
                      </>
                    )}

                    {queueState === 'searching' && (
                      <>
                        <div className="subtile flex h-20 w-20 items-center justify-center rounded-3xl border-accent text-4xl">
                          {radarCountry.flag}
                        </div>
                        <div className="mt-3.5 text-lg font-extrabold text-accent">
                          Searching…
                        </div>
                        <div className="mt-1.5 font-mono text-xs font-semibold text-ink-2">
                          0:0{queueSec}
                        </div>
                      </>
                    )}

                    {queueState === 'found' && matchedRival && (
                      <motion.div
                        initial={{ scale: 0.86, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        className="flex flex-col items-center"
                      >
                        <div className="subtile flex h-20 w-20 items-center justify-center rounded-3xl text-4xl shadow-md">
                          {matchedCountry.flag}
                        </div>
                        <div className="mt-3.5 text-lg font-extrabold text-ink">
                          {matchedRival.name}
                        </div>
                        <div className="mt-1.5 flex items-center gap-2">
                          <TierBadge tier={matchedRival.tier} size="xs" />
                          <span className="font-mono text-xs font-bold text-danger">
                            {matchedRival.elo}
                          </span>
                        </div>
                      </motion.div>
                    )}
                  </div>
                </div>
              </div>

              {/* Launch Actions */}
              <div className="flex w-full max-w-sm items-center justify-center gap-3">
                {queueState === 'idle' && (
                  <>
                    <button
                      type="button"
                      onClick={startRankedQueue}
                      className="btn btn-primary btn-lg flex-1"
                    >
                      <Swords className="h-4 w-4" />
                      Play Match
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNavTab('modes');
                        setModesView('friend');
                      }}
                      className="btn btn-secondary btn-lg"
                    >
                      Friend Duel
                    </button>
                  </>
                )}

                {queueState === 'searching' && (
                  <button
                    type="button"
                    onClick={cancelQueue}
                    className="btn btn-secondary btn-lg w-full"
                  >
                    <X className="h-4 w-4 text-danger" />
                    Cancel Queue
                  </button>
                )}

                {queueState === 'found' && (
                  <div className="btn btn-primary btn-lg pointer-events-none w-full">
                    <Zap className="h-4 w-4" />
                    Entering Arena…
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {/* =========================================================
              TAB 2: MODES — CLEAN 4-CARD PICKER & SUB-VIEWS
             ========================================================= */}
          {navTab === 'modes' && (
            <motion.div
              key={`view-modes-${modesView}`}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
              className="m-auto w-full max-w-3xl space-y-6"
            >
              {modesView === 'grid' && (
                <>
                  <div>
                    <h1 className="text-2xl font-extrabold tracking-tight text-ink">
                      Game Modes
                    </h1>
                    <p className="mt-1 text-sm text-ink-2">
                      Choose how you want to race from A to Z.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setNavTab('play')}
                      className="card group flex cursor-pointer flex-col items-start justify-between gap-6 rounded-2xl p-6 text-left transition hover:-translate-y-0.5 hover:border-accent"
                    >
                      <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent text-[var(--color-accent-ink)] shadow-2xs">
                        <Swords className="h-5 w-5" />
                      </span>
                      <div className="w-full">
                        <div className="flex items-center justify-between">
                          <span className="text-base font-extrabold text-ink">Ranked 1v1</span>
                          <ArrowRight className="h-4 w-4 text-accent transition group-hover:translate-x-1" />
                        </div>
                        <p className="mt-1 text-xs font-medium text-ink-2">
                          Best of 3 · Climb Country, Continent &amp; World ranks
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setModesView('friend')}
                      className="card group flex cursor-pointer flex-col items-start justify-between gap-6 rounded-2xl p-6 text-left transition hover:-translate-y-0.5 hover:border-accent"
                    >
                      <span className="subtile flex h-11 w-11 items-center justify-center rounded-xl text-accent">
                        <Link2 className="h-5 w-5" />
                      </span>
                      <div className="w-full">
                        <div className="flex items-center justify-between">
                          <span className="text-base font-extrabold text-ink">Friend Duel</span>
                          <ArrowRight className="h-4 w-4 text-ink-2 transition group-hover:translate-x-1" />
                        </div>
                        <p className="mt-1 text-xs font-medium text-ink-2">
                          Private 4-letter room code · Bo3 or Bo5
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setModesView('bots')}
                      className="card group flex cursor-pointer flex-col items-start justify-between gap-6 rounded-2xl p-6 text-left transition hover:-translate-y-0.5 hover:border-accent"
                    >
                      <span className="subtile flex h-11 w-11 items-center justify-center rounded-xl text-win">
                        <Bot className="h-5 w-5" />
                      </span>
                      <div className="w-full">
                        <div className="flex items-center justify-between">
                          <span className="text-base font-extrabold text-ink">Practice Bots</span>
                          <ArrowRight className="h-4 w-4 text-ink-2 transition group-hover:translate-x-1" />
                        </div>
                        <p className="mt-1 text-xs font-medium text-ink-2">
                          7 calibrated rivals ({defeatedBots.length}/{BOT_PRESETS.length} defeated)
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setModesView('solo')}
                      className="card group flex cursor-pointer flex-col items-start justify-between gap-6 rounded-2xl p-6 text-left transition hover:-translate-y-0.5 hover:border-accent"
                    >
                      <span className="subtile flex h-11 w-11 items-center justify-center rounded-xl text-gold">
                        <Timer className="h-5 w-5" />
                      </span>
                      <div className="w-full">
                        <div className="flex items-center justify-between">
                          <span className="text-base font-extrabold text-ink">Solo Sprint</span>
                          <ArrowRight className="h-4 w-4 text-ink-2 transition group-hover:translate-x-1" />
                        </div>
                        <p className="mt-1 text-xs font-medium text-ink-2">
                          Beat your base time ({profile.soloBestMs ? formatMs(profile.soloBestMs) : 'No PB yet'})
                        </p>
                      </div>
                    </button>
                  </div>
                </>
              )}

              {/* Sub-View: Friend Duel */}
              {modesView === 'friend' && (
                <div className="mx-auto max-w-lg space-y-4">
                  <button
                    type="button"
                    onClick={() => setModesView('grid')}
                    className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-bold text-ink-2 hover:text-ink"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    All Modes
                  </button>

                  <div className="glass-bezel">
                    <div className="glass-chamber dot-matrix space-y-6 p-6 sm:p-8">
                      <h2 className="text-center text-xl font-extrabold text-ink">
                        Friend Duel
                      </h2>

                      <div className="subtile flex flex-col items-center gap-3 rounded-2xl p-5">
                        <div className="flex items-center gap-2">
                          {hostCode.split('').map((ch, idx) => (
                            <span
                              key={`${ch}-${idx}`}
                              className="mech-cap flex h-12 w-12 items-center justify-center font-mono text-lg font-extrabold text-accent"
                            >
                              {ch}
                            </span>
                          ))}
                          <button
                            type="button"
                            onClick={() => setHostCode(makeRoomCode())}
                            aria-label="Refresh code"
                            className="ml-1 flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl text-ink-3 hover:bg-white/10 hover:text-ink"
                          >
                            <RefreshCw className="h-4 w-4" />
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(shareUrl);
                              setCopiedLink(true);
                              setTimeout(() => setCopiedLink(false), 1600);
                            } catch {
                              /* ignore */
                            }
                          }}
                          className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-bold text-accent"
                        >
                          {copiedLink ? <Check className="h-3.5 w-3.5 text-win" /> : <Copy className="h-3.5 w-3.5" />}
                          {copiedLink ? 'Invite link copied' : 'Copy invite link'}
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        <div className={`grid flex-1 grid-cols-2 gap-1 ${segWrapCls}`}>
                          {([3, 5] as SeriesFormat[]).map((fmt) => (
                            <button
                              key={fmt}
                              type="button"
                              onClick={() => setCustomFormat(fmt)}
                              className={`cursor-pointer rounded-lg py-1.5 text-xs font-bold transition ${
                                customFormat === fmt ? segActiveCls : 'text-ink-2'
                              }`}
                            >
                              Bo{fmt}
                            </button>
                          ))}
                        </div>

                        <div className={`grid flex-[1.5] grid-cols-3 gap-1 ${segWrapCls}`}>
                          {SEQ_OPTIONS.map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => setCustomSeq(opt.value)}
                              className={`cursor-pointer rounded-lg py-1.5 text-xs font-bold transition ${
                                customSeq === opt.value ? segActiveCls : 'text-ink-2'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          onLaunchArena({
                            mode: 'custom',
                            seriesFormat: customFormat,
                            sequenceMode: customSeq,
                            roomCode: hostCode,
                          })
                        }
                        className="btn btn-primary btn-lg w-full"
                      >
                        Start Room
                        <ArrowRight className="h-4 w-4" />
                      </button>

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const clean = joinCode.trim().toUpperCase();
                          if (clean.length < 3) return;
                          onLaunchArena({
                            mode: 'custom',
                            seriesFormat: customFormat,
                            sequenceMode: customSeq,
                            roomCode: clean,
                          });
                        }}
                        className="flex items-center gap-2 border-t border-slate-200/80 pt-5 dark:border-white/8"
                      >
                        <input
                          type="text"
                          maxLength={8}
                          value={joinCode}
                          onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                          placeholder="Enter friend's code…"
                          className="subtile h-11 flex-1 rounded-xl px-3.5 font-mono text-sm font-bold uppercase text-ink outline-none focus:border-accent"
                        />
                        <button
                          type="submit"
                          disabled={joinCode.trim().length < 3}
                          className="btn btn-secondary disabled:opacity-45"
                        >
                          Join
                        </button>
                      </form>
                    </div>
                  </div>
                </div>
              )}

              {/* Sub-View: Practice Bots */}
              {modesView === 'bots' && (
                <div className="mx-auto max-w-xl space-y-4">
                  <button
                    type="button"
                    onClick={() => setModesView('grid')}
                    className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-bold text-ink-2 hover:text-ink"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    All Modes
                  </button>

                  <div className="glass-bezel">
                    <div className="glass-chamber dot-matrix space-y-4 p-6">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="text-xl font-extrabold text-ink">Practice Bots</h2>
                        <div className={`grid grid-cols-3 gap-1 ${segWrapCls}`}>
                          {SEQ_OPTIONS.map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => setBotSeq(opt.value)}
                              className={`cursor-pointer rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                                botSeq === opt.value ? segActiveCls : 'text-ink-2'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="subtile divide-y divide-slate-200/75 overflow-hidden rounded-2xl dark:divide-white/8">
                        {BOT_PRESETS.map((bot) => {
                          const c = getCountryByCode(bot.countryCode);
                          const beaten = defeatedBots.includes(bot.id);
                          return (
                            <div
                              key={bot.id}
                              className="flex items-center justify-between gap-3 px-4 py-3 transition hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
                            >
                              <div className="flex min-w-0 items-center gap-3">
                                <TierBadge tier={bot.tier} size="xs" />
                                <span className="text-base">{c.flag}</span>
                                <span className="truncate text-sm font-bold text-ink">
                                  {bot.name}
                                </span>
                                {beaten && <Check className="h-4 w-4 shrink-0 text-win" />}
                              </div>

                              <div className="flex items-center gap-3">
                                <span className="font-mono text-xs font-semibold text-ink-2">
                                  ~{(bot.targetMs / 1000).toFixed(1)}s
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onLaunchArena({
                                      mode: 'bot',
                                      sequenceMode: botSeq,
                                      seriesFormat: 3,
                                      bot,
                                    })
                                  }
                                  className="btn btn-primary btn-sm"
                                >
                                  Play
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Sub-View: Solo Sprint */}
              {modesView === 'solo' && (
                <div className="mx-auto max-w-md space-y-4">
                  <button
                    type="button"
                    onClick={() => setModesView('grid')}
                    className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-bold text-ink-2 hover:text-ink"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    All Modes
                  </button>

                  <div className="glass-bezel">
                    <div className="glass-chamber dot-matrix space-y-6 p-7 text-center">
                      <div className="space-y-1">
                        <h2 className="text-2xl font-extrabold text-ink">Solo Sprint</h2>
                        <p className="font-mono text-xs font-semibold text-ink-2">
                          {profile.soloBestMs
                            ? `Personal Best · ${formatMs(profile.soloBestMs)}`
                            : 'Single-round speed trial'}
                        </p>
                      </div>

                      <div className={`grid grid-cols-3 gap-1.5 p-1.5 ${segWrapCls}`}>
                        {SEQ_OPTIONS.map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setSoloSeq(opt.value)}
                            className={`cursor-pointer rounded-xl py-2.5 text-xs font-bold transition ${
                              soloSeq === opt.value ? segActiveCls : 'text-ink-2'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          onLaunchArena({
                            mode: 'solo',
                            sequenceMode: soloSeq,
                            seriesFormat: 3,
                          })
                        }
                        className="btn btn-primary btn-lg w-full"
                      >
                        Start Solo
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </motion.div>
          )}

          {/* =========================================================
              TAB 3: RANKINGS — WORLD / CONTINENT / COUNTRY & TIERS
             ========================================================= */}
          {navTab === 'rankings' && (
            <motion.div
              key="view-rankings"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
              className="mx-auto w-full max-w-4xl space-y-6 py-2"
            >
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h1 className="text-2xl font-extrabold tracking-tight text-ink">
                    Global &amp; Regional Rankings
                  </h1>
                  <p className="mt-0.5 text-xs font-medium text-ink-2">
                    Your live standing across the World, your Continent, and your Country.
                  </p>
                </div>
                <TierBadge
                  tier={tierInfo.tier.name}
                  labelOverride={`${tierInfo.label} · ${profile.elo} pts`}
                />
              </div>

              {/* 3 Geo Standing Summary Cards */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="card flex items-center justify-between rounded-2xl px-4 py-3.5">
                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-ink-2">
                      <Globe className="h-3.5 w-3.5 text-accent" />
                      World Rank
                    </div>
                    <div className="mt-1 font-mono text-2xl font-extrabold text-ink">
                      #{geoRanks.worldRank}
                    </div>
                  </div>
                  <span className="font-mono text-xs font-semibold text-ink-3">
                    of {geoRanks.worldTotal}
                  </span>
                </div>

                <div className="card flex items-center justify-between rounded-2xl px-4 py-3.5">
                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-ink-2">
                      <MapPin className="h-3.5 w-3.5 text-accent" />
                      {geoRanks.continentName}
                    </div>
                    <div className="mt-1 font-mono text-2xl font-extrabold text-ink">
                      #{geoRanks.continentRank}
                    </div>
                  </div>
                  <span className="font-mono text-xs font-semibold text-ink-3">
                    of {geoRanks.continentTotal}
                  </span>
                </div>

                <div className="card flex items-center justify-between rounded-2xl px-4 py-3.5">
                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-ink-2">
                      <span>{geoRanks.countryFlag}</span>
                      {geoRanks.countryName}
                    </div>
                    <div className="mt-1 font-mono text-2xl font-extrabold text-accent">
                      #{geoRanks.countryRank}
                    </div>
                  </div>
                  <span className="font-mono text-xs font-semibold text-ink-3">
                    of {geoRanks.countryTotal}
                  </span>
                </div>
              </div>

              {/* 7-Tier Ladder Strip */}
              <div className="card space-y-3 rounded-2xl p-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-ink">Competitive Rating Tiers</span>
                  <span className="font-mono font-semibold text-ink-2">
                    {tierInfo.nextTierElo
                      ? `${tierInfo.nextTierElo - profile.elo} pts to next tier`
                      : 'Grandmaster reached'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
                  {TIERS.map((t) => {
                    const current = t.name === tierInfo.tier.name;
                    return (
                      <div
                        key={t.name}
                        className={`rounded-xl border px-2.5 py-2 transition ${
                          current
                            ? 'border-accent bg-accent/10'
                            : 'subtile'
                        }`}
                      >
                        <TierBadge tier={t.name} size="xs" />
                        <div className="mt-1.5 font-mono text-[11px] font-bold text-ink-3">
                          {t.minElo}+ pts
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <LeaderboardCard profile={profile} />
            </motion.div>
          )}

          {/* =========================================================
              TAB 4: CAREER — FULL PLAYER DATA, RECORDS & ACHIEVEMENTS
             ========================================================= */}
          {navTab === 'career' && (
            <motion.div
              key="view-career"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
              className="mx-auto w-full max-w-4xl space-y-5 py-2"
            >
              {/* 1. Identity & Tier Progression Card */}
              <div className="card space-y-5 rounded-3xl p-6">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div className="subtile flex h-16 w-16 items-center justify-center rounded-2xl text-3xl">
                      {getCountryByCode(draftCountry).flag}
                    </div>
                    <div>
                      <div className="flex items-center gap-2.5">
                        <h1 className="text-xl font-extrabold text-ink">
                          {profile.username}
                        </h1>
                        <TierBadge tier={tierInfo.tier.name} labelOverride={tierInfo.label} />
                      </div>
                      <p className="mt-1 font-mono text-xs text-ink-3">
                        {geoRanks.countryName} ({geoRanks.continentName}) · Joined {memberSince}
                      </p>
                    </div>
                  </div>

                  {profile.winStreak >= 2 && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-3 py-1 font-mono text-xs font-extrabold text-gold">
                      <Flame className="h-3.5 w-3.5" />
                      {profile.winStreak} Win Streak
                    </span>
                  )}
                </div>

                {/* Tier Progress Bar */}
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs font-semibold">
                    <span className="text-ink">
                      {tierInfo.label} ({profile.elo} pts)
                    </span>
                    <span className="font-mono text-ink-2">
                      {tierInfo.nextTierElo
                        ? `${tierInfo.nextTierElo - profile.elo} pts to unlock next tier`
                        : 'Top Tier Unlocked'}
                    </span>
                  </div>
                  <div className="h-2.5 overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/8">
                    <div
                      className="h-full rounded-full bg-accent transition-all duration-500"
                      style={{ width: `${Math.max(5, tierInfo.progressPct)}%` }}
                    />
                  </div>
                </div>

                {/* Inline Profile Editor */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    onSaveIdentity(draftName, draftCountry);
                    setSavedToast(true);
                    setTimeout(() => setSavedToast(false), 1600);
                  }}
                  className="grid grid-cols-1 gap-3 border-t border-slate-200/80 pt-5 dark:border-white/8 sm:grid-cols-[1fr_1fr_auto]"
                >
                  <input
                    type="text"
                    maxLength={18}
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    placeholder="Callsign"
                    className="subtile h-10 rounded-xl px-3.5 text-sm font-semibold text-ink outline-none focus:border-accent"
                  />
                  <select
                    value={draftCountry}
                    onChange={(e) => setDraftCountry(e.target.value)}
                    className="subtile h-10 rounded-xl px-3 text-sm font-semibold text-ink outline-none focus:border-accent"
                  >
                    {COUNTRIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.flag} {c.name}
                      </option>
                    ))}
                  </select>
                  <button type="submit" className="btn btn-primary h-10">
                    {savedToast ? 'Saved!' : 'Update Profile'}
                  </button>
                </form>
              </div>

              {/* 2. Comprehensive 8-Tile Career Records Grid */}
              <div className="card space-y-4 rounded-3xl p-6">
                <div>
                  <h2 className="text-base font-extrabold text-ink">Career Statistics &amp; Personal Records</h2>
                  <p className="text-xs text-ink-2">
                    Your lifetime speeds, 1v1 combat record, and accuracy metrics.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="subtile rounded-2xl p-4">
                    <div className="text-xs font-semibold text-ink-3">1v1 Rating</div>
                    <div className="mt-1 font-mono text-2xl font-extrabold text-accent">
                      {profile.elo}
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-ink-2">
                      World #{geoRanks.worldRank}
                    </div>
                  </div>

                  <div className="subtile rounded-2xl p-4">
                    <div className="text-xs font-semibold text-ink-3">Match Record</div>
                    <div className="mt-1 font-mono text-2xl font-extrabold text-ink">
                      {profile.wins}W – {profile.losses}L
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-ink-2">
                      {profile.matchesPlayed} matches · {careerStats.totalRoundsWon} rounds won
                    </div>
                  </div>

                  <div className="subtile rounded-2xl p-4">
                    <div className="text-xs font-semibold text-ink-3">Win Rate</div>
                    <div className="mt-1 font-mono text-2xl font-extrabold text-win">
                      {careerStats.winRate}%
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-ink-2">
                      Best streak: {profile.bestWinStreak}W
                    </div>
                  </div>

                  <div className="subtile rounded-2xl p-4">
                    <div className="text-xs font-semibold text-ink-3">Solo Base Time (PB)</div>
                    <div className="mt-1 font-mono text-2xl font-extrabold text-ink">
                      {profile.soloBestMs ? formatMs(profile.soloBestMs) : '—'}
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-ink-2">
                      Classic A → Z sprint
                    </div>
                  </div>

                  <div className="subtile rounded-2xl p-4">
                    <div className="text-xs font-semibold text-ink-3">Best Duel Split</div>
                    <div className="mt-1 font-mono text-xl font-extrabold text-ink">
                      {careerStats.bestMatchSplitMs ? formatMs(careerStats.bestMatchSplitMs) : '—'}
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-ink-2">
                      Fastest 1v1 round
                    </div>
                  </div>

                  <div className="subtile rounded-2xl p-4">
                    <div className="text-xs font-semibold text-ink-3">Peak Key Speed</div>
                    <div className="mt-1 font-mono text-xl font-extrabold text-ink">
                      {careerStats.peakKps === '—' ? '—' : `${careerStats.peakKps} k/s`}
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-ink-2">
                      Keys per second
                    </div>
                  </div>

                  <div className="subtile rounded-2xl p-4">
                    <div className="text-xs font-semibold text-ink-3">Avg Accuracy</div>
                    <div className="mt-1 font-mono text-xl font-extrabold text-ink">
                      {careerStats.avgAccuracy === '—' ? '—' : `${careerStats.avgAccuracy}%`}
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-ink-2">
                      Across recent duels
                    </div>
                  </div>

                  <div className="subtile rounded-2xl p-4">
                    <div className="text-xs font-semibold text-ink-3">Bots Defeated</div>
                    <div className="mt-1 font-mono text-xl font-extrabold text-ink">
                      {defeatedBots.length} / {BOT_PRESETS.length}
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-ink-2">
                      Practice Gauntlet
                    </div>
                  </div>
                </div>
              </div>

              {/* 3. Career Milestones & Achievements (Structured Tile Grid!) */}
              <div className="card space-y-4 rounded-3xl p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-extrabold text-ink">Career Milestones</h2>
                    <p className="text-xs text-ink-2">
                      Unlock milestones by winning matches and breaking speed barriers.
                    </p>
                  </div>
                  <span className="subtile rounded-full px-3 py-1 font-mono text-xs font-bold text-ink-2">
                    {achievements.filter((a) => a.unlocked).length} / {achievements.length} Unlocked
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {achievements.map((ach) => (
                    <div
                      key={ach.id}
                      className="subtile flex items-center justify-between gap-3 rounded-2xl p-4"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Award
                            className={`h-4 w-4 shrink-0 ${
                              ach.unlocked ? 'text-accent' : 'text-ink-3'
                            }`}
                          />
                          <span className="truncate text-sm font-bold text-ink">
                            {ach.title}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-ink-2">{ach.desc}</p>
                        <div className="mt-1.5 flex items-center gap-1.5 text-[11px] font-semibold">
                          <span
                            className={`h-2 w-2 rounded-full ${
                              ach.unlocked ? 'bg-win' : 'bg-ink-3/50'
                            }`}
                          />
                          <span className={ach.unlocked ? 'text-win' : 'text-ink-3'}>
                            {ach.unlocked ? 'Completed' : 'Locked'}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* 4. Full Match History Log */}
              <div className="card overflow-hidden rounded-3xl">
                <div className="flex items-center justify-between border-b border-slate-200/80 px-6 py-4 dark:border-white/8">
                  <span className="text-sm font-extrabold text-ink">Match History</span>
                  <span className="font-mono text-xs text-ink-3">
                    Last {history.length} matches
                  </span>
                </div>

                {history.length === 0 ? (
                  <div className="px-6 py-10 text-center text-sm text-ink-3">
                    No matches recorded yet—head to the Play tab to start your first 1v1 duel!
                  </div>
                ) : (
                  <ul className="divide-y divide-slate-200/75 dark:divide-white/8">
                    {history.slice(0, 12).map((m) => {
                      const oppC = getCountryByCode(m.opponentCountryCode);
                      return (
                        <li
                          key={m.id}
                          className="flex flex-wrap items-center justify-between gap-3 px-6 py-3.5 text-sm"
                        >
                          <div className="flex items-center gap-3">
                            <span
                              className={`rounded-lg px-2.5 py-0.5 font-mono text-xs font-extrabold ${
                                m.won
                                  ? 'bg-emerald-500/15 text-win'
                                  : 'bg-rose-500/15 text-danger'
                              }`}
                            >
                              {m.won ? 'WIN' : 'LOSS'} {m.playerScore}–{m.opponentScore}
                            </span>
                            <span className="font-bold text-ink">
                              vs {oppC.flag} {m.opponentName}
                            </span>
                            <span className="hidden rounded-md px-2 py-0.5 font-mono text-[10px] uppercase text-ink-3 sm:inline">
                              {m.mode}
                            </span>
                          </div>

                          <div className="flex items-center gap-4 font-mono text-xs">
                            <span className="text-ink-2">
                              Best {formatMs(m.bestSplitMs)} · {m.avgAccuracyPct}%
                            </span>
                            {m.mode === 'ranked' && (
                              <span
                                className={`w-10 text-right font-extrabold ${
                                  m.eloDelta >= 0 ? 'text-win' : 'text-danger'
                                }`}
                              >
                                {m.eloDelta >= 0 ? `+${m.eloDelta}` : m.eloDelta}
                              </span>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </motion.div>
          )}

          {/* =========================================================
              TAB 5: SETTINGS — STRUCTURED PREFERENCES & CREAMY TOGGLES
             ========================================================= */}
          {navTab === 'settings' && (
            <motion.div
              key="view-settings"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
              className="mx-auto w-full max-w-3xl space-y-5 py-2"
            >
              <div>
                <h1 className="text-2xl font-extrabold tracking-tight text-ink">
                  Game Settings
                </h1>
                <p className="mt-0.5 text-xs font-medium text-ink-2">
                  Customize your switch acoustics, keyboard layout, HUD preferences, and theme.
                </p>
              </div>

              {/* Section 1: Mechanical Audio & Keyboard Layout */}
              <div className="card space-y-5 rounded-3xl p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-extrabold text-ink">
                      Keyboard &amp; Switch Acoustics
                    </h2>
                    <p className="text-xs text-ink-2">
                      Tune physical mechanical switch sounds and Arena board view.
                    </p>
                  </div>

                  <button
                    type="button"
                    onMouseDown={() => {
                      setTestPressed(true);
                      soundEngine.playKeyHit(5, audioProfile);
                    }}
                    onMouseUp={() => {
                      setTestPressed(false);
                      if (settings.keyUpSound) soundEngine.playKeyUp(audioProfile);
                    }}
                    onMouseLeave={() => setTestPressed(false)}
                    className={`mech-cap flex h-9 cursor-pointer items-center gap-1.5 px-3.5 font-mono text-xs font-extrabold transition ${
                      testPressed ? 'translate-y-1' : ''
                    }`}
                  >
                    <Zap className="h-3.5 w-3.5 text-accent" />
                    Test Switch
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <div className="text-xs font-bold text-ink-2">Switch Sound Profile</div>
                    <div className={`grid grid-cols-4 gap-1 ${segWrapCls}`}>
                      {(['thock', 'clicky', 'synth', 'mute'] as AudioProfile[]).map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => {
                            onChangeAudio(opt);
                            soundEngine.playKeyHit(5, opt);
                          }}
                          className={`cursor-pointer rounded-lg py-2 text-xs font-bold capitalize transition ${
                            audioProfile === opt ? segActiveCls : 'text-ink-2 hover:text-ink'
                          }`}
                        >
                          {opt === 'mute' ? 'Off' : opt}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs font-bold text-ink-2">Arena Keyboard View</div>
                    <div className={`grid grid-cols-3 gap-1 ${segWrapCls}`}>
                      {[
                        { value: 'qwerty-3d' as KeyLayoutMode, label: '3D Board' },
                        { value: 'two-row' as KeyLayoutMode, label: '2 Rows' },
                        { value: 'single-ribbon' as KeyLayoutMode, label: '1 Row' },
                      ].map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => onChangeLayout(opt.value)}
                          className={`cursor-pointer rounded-lg py-2 text-xs font-bold transition ${
                            keyLayout === opt.value ? segActiveCls : 'text-ink-2 hover:text-ink'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Section 2: Visual & Gameplay Toggles (Matches Screenshot Tile Style!) */}
              <div className="card space-y-4 rounded-3xl p-6">
                <div>
                  <h2 className="text-base font-extrabold text-ink">
                    Visual &amp; Gameplay Preferences
                  </h2>
                  <p className="text-xs text-ink-2">
                    Toggle visual helpers and acoustic details during live matches.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="subtile flex items-center justify-between gap-3 rounded-2xl p-4">
                    <div>
                      <div className="text-sm font-bold text-ink">Dark Mode</div>
                      <div className="mt-0.5 text-xs text-ink-2">
                        Warm matte carbon &amp; creamy sand theme
                      </div>
                    </div>
                    <CreamySwitch
                      checked={isDark}
                      onChange={onToggleTheme}
                      label="Dark Mode"
                    />
                  </div>

                  <div className="subtile flex items-center justify-between gap-3 rounded-2xl p-4">
                    <div>
                      <div className="text-sm font-bold text-ink">Key-Release Tick</div>
                      <div className="mt-0.5 text-xs text-ink-2">
                        Play subtle switch top-out sound on keyup
                      </div>
                    </div>
                    <CreamySwitch
                      checked={settings.keyUpSound}
                      onChange={(v) => onUpdateSetting('keyUpSound', v)}
                      label="Key-Release Tick"
                    />
                  </div>

                  <div className="subtile flex items-center justify-between gap-3 rounded-2xl p-4">
                    <div>
                      <div className="text-sm font-bold text-ink">Rival Ghost Key</div>
                      <div className="mt-0.5 text-xs text-ink-2">
                        Highlight opponent's live key on 3D board
                      </div>
                    </div>
                    <CreamySwitch
                      checked={settings.showRivalGhost}
                      onChange={(v) => onUpdateSetting('showRivalGhost', v)}
                      label="Rival Ghost Key"
                    />
                  </div>

                  <div className="subtile flex items-center justify-between gap-3 rounded-2xl p-4">
                    <div>
                      <div className="text-sm font-bold text-ink">Live Speed &amp; Accuracy</div>
                      <div className="mt-0.5 text-xs text-ink-2">
                        Show keys/sec &amp; accuracy % below match timer
                      </div>
                    </div>
                    <CreamySwitch
                      checked={settings.showLiveStats}
                      onChange={(v) => onUpdateSetting('showLiveStats', v)}
                      label="Live Speed and Accuracy"
                    />
                  </div>

                  <div className="subtile flex items-center justify-between gap-3 rounded-2xl p-4 sm:col-span-2">
                    <div>
                      <div className="text-sm font-bold text-ink">Floating Background Keycaps</div>
                      <div className="mt-0.5 text-xs text-ink-2">
                        Animate ambient A–Z tiles behind the lobby and website
                      </div>
                    </div>
                    <CreamySwitch
                      checked={settings.showAmbientBg}
                      onChange={(v) => onUpdateSetting('showAmbientBg', v)}
                      label="Floating Background Keycaps"
                    />
                  </div>
                </div>
              </div>

              {/* Section 3: Profile Data Backup & Reset */}
              <div className="card flex flex-wrap items-center justify-between gap-4 rounded-3xl p-6">
                <div>
                  <h2 className="text-base font-extrabold text-ink">Career Data</h2>
                  <p className="text-xs text-ink-2">
                    Export a JSON backup of your stats or reset guest progress.
                  </p>
                </div>

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={async () => {
                      const payload = JSON.stringify(
                        { profile, history, defeatedBots },
                        null,
                        2
                      );
                      try {
                        await navigator.clipboard.writeText(payload);
                        setExportedToast(true);
                        setTimeout(() => setExportedToast(false), 1800);
                      } catch {
                        /* ignore */
                      }
                    }}
                    className="btn btn-secondary btn-sm"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {exportedToast ? 'Copied JSON!' : 'Backup Stats'}
                  </button>

                  {!confirmReset ? (
                    <button
                      type="button"
                      onClick={() => setConfirmReset(true)}
                      className="btn btn-ghost btn-sm text-danger"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reset Stats
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onResetStats();
                          setConfirmReset(false);
                        }}
                        className="btn btn-primary btn-sm"
                      >
                        Confirm Reset
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmReset(false)}
                        className="btn btn-ghost btn-sm"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>
    </div>
  );
}
