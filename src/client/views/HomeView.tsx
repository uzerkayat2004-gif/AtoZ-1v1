import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Bot,
  CalendarDays,
  CheckCircle2,
  Clock,
  Flame,
  Gamepad2,
  LogIn,
  Moon,
  Play,
  Settings,
  Shield,
  Sun,
  Swords,
  Timer,
  Trophy,
  Users,
  Zap,
} from 'lucide-react';
import { BOT_PRESETS } from '../../shared/bots';
import { formatLocalAndUtcTime, formatUtcResetCountdown } from '../../shared/calendar';
import { formatRemainingTimeShort } from '../../shared/cup';
import { getCountryByCode } from '../../shared/countries';
import { formatPlacementLabel, getTierInfo, isPlaced } from '../../shared/elo';
import { SEQUENCE_LABELS } from '../../shared/sequences';
import type {
  BotPreset,
  CupMatch,
  CupTournamentView,
  InitPayload,
  SequenceMode,
  SeriesFormat,
  ThemeMode,
} from '../../shared/types';
import { AvatarCircle } from '../components/AvatarBadge';
import { BoardsView } from '../components/BoardsView';
import { CareerView } from '../components/CareerView';
import { CountryFlag } from '../components/CountryFlag';
import { CupView } from '../components/CupView';
import { Logo } from '../components/Logo';
import { TierBadge } from '../components/TierBadge';
import { getServerNowMs } from '../engine/apiClient';
import { soundEngine } from '../engine/soundEngine';
import { formatLimitSeconds, formatMs } from '../engine/typingEngine';

export type ShellNavTab = 'today' | '1v1' | 'cup' | 'modes' | 'rankings' | 'career';

type HomeViewProps = {
  init: InitPayload;
  cup: CupTournamentView | null;
  cupLoading: boolean;
  cupJoining: boolean;
  cupStartingMatch: boolean;
  activeTab: ShellNavTab;
  onSelectTab: (tab: ShellNavTab) => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onOpenCountryPicker: () => void;
  onRefreshBoards: () => void;
  refreshingBoards: boolean;
  onRefreshCup: () => void;
  onJoinCup: () => void;
  onPlayCupMatch: (match: CupMatch) => void;
  onStartSoloDaily: () => void;
  onStartDuelDaily: () => void;
  onStartTwistDaily: () => void;
  onStartTrollDaily: () => void;
  onStartRanked: () => void;
  onOpenFriendDuel: () => void;
  onOpenCustomChallengeModal: () => void;
  onStartSprint: () => void;
  onStartBotDojo: (bot: BotPreset, seq: SequenceMode, fmt: SeriesFormat) => void;
  onRequireLogin: () => void;
};

const NAV_ITEMS: Array<{ id: ShellNavTab; label: string; icon: typeof Swords }> = [
  { id: 'today', label: 'Today', icon: CalendarDays },
  { id: '1v1', label: '1v1', icon: Swords },
  { id: 'cup', label: 'Cup', icon: Trophy },
  { id: 'modes', label: 'Modes', icon: Gamepad2 },
  { id: 'rankings', label: 'Rankings', icon: BarChart3 },
  { id: 'career', label: 'Career', icon: Shield },
];

export function HomeView({
  init,
  cup,
  cupLoading,
  cupJoining,
  cupStartingMatch,
  activeTab,
  onSelectTab,
  theme,
  onToggleTheme,
  onOpenSettings,
  onOpenCountryPicker,
  onRefreshBoards,
  refreshingBoards,
  onRefreshCup,
  onJoinCup,
  onPlayCupMatch,
  onStartSoloDaily,
  onStartDuelDaily,
  onStartTwistDaily,
  onStartTrollDaily,
  onStartRanked,
  onOpenFriendDuel,
  onOpenCustomChallengeModal,
  onStartSprint,
  onStartBotDojo,
  onRequireLogin,
}: HomeViewProps) {
  const [modesSub, setModesSub] = useState<'grid' | 'dojo'>('grid');
  const [dojoSeq, setDojoSeq] = useState<SequenceMode>('classic');
  const [dojoFmt, setDojoFmt] = useState<SeriesFormat>(3);
  const [nowMs, setNowMs] = useState(() => getServerNowMs());

  useEffect(() => {
    const t = window.setInterval(() => {
      setNowMs(getServerNowMs());
    }, 15_000);
    return () => window.clearInterval(t);
  }, []);

  const {
    daily,
    profile,
    soloStatus,
    duelStatus,
    twistStatus,
    trollStatus,
    loggedIn,
    rankedStanding,
    cupSummary,
  } = init;
  const resetLabel = formatUtcResetCountdown(nowMs);
  const elo = profile?.rating ?? 1000;
  const rankedPlayed = (profile?.rankedWins ?? 0) + (profile?.rankedLosses ?? 0);
  const placed = isPlaced(rankedPlayed);
  const tierInfo = getTierInfo(elo);
  const playerCountry = getCountryByCode(profile?.countryCode);
  const top3Solo = init.boards['today-solo'].rows.slice(0, 3);
  const top3Duel = init.boards['today-1v1'].rows.slice(0, 3);
  const top3Twist = init.boards['today-twist'].rows.slice(0, 3);
  const top3Cup = cupSummary.topPodium ?? [];

  const cupActiveMatch = cup?.viewerActiveMatch ?? null;
  const cupPlayableMatch =
    cupActiveMatch &&
    profile &&
    cupActiveMatch.p1 &&
    cupActiveMatch.p2 &&
    !cupActiveMatch.playedBy.includes(profile.userId) &&
    nowMs >= cupActiveMatch.windowStartAt &&
    nowMs < cupActiveMatch.windowEndAt
      ? cupActiveMatch
      : null;
  const cupFinalMatch = cup?.playoffMatches.find((m) => m.roundKind === 'final') ?? null;
  const cupBotsWon = Boolean(
    cupSummary.champion?.isBot ||
      (cupFinalMatch && cupFinalMatch.p1?.isBot && cupFinalMatch.p2?.isBot)
  );

  const switchTab = (tab: ShellNavTab) => {
    soundEngine.unlockFromGesture();
    onSelectTab(tab);
    if (tab === 'modes') setModesSub('grid');
  };

  return (
    <div className="relative z-10 flex min-h-dvh flex-col sm:h-dvh sm:flex-row sm:overflow-hidden">
      {/* Desktop / Wide Left Sidebar (>= 640px) */}
      <aside className="hidden sm:flex sm:h-full sm:w-60 lg:w-64 sm:shrink-0 sm:flex-col sm:p-3">
        <div className="glass-dock flex h-full flex-col justify-between rounded-3xl p-3.5">
          <div className="space-y-4">
            <div className="px-1 pt-1">
              <button
                type="button"
                onClick={() => switchTab('today')}
                className="cursor-pointer"
              >
                <Logo />
              </button>
            </div>

            <nav className="flex flex-col gap-1">
              {NAV_ITEMS.map((item) => {
                const active = activeTab === item.id;
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => switchTab(item.id)}
                    className={`flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold transition ${
                      active
                        ? 'border border-indigo-200/80 bg-indigo-50/90 text-ink shadow-2xs dark:border-white/10 dark:bg-[#262522]'
                        : 'text-ink-2 hover:bg-black/4 hover:text-ink dark:hover:bg-white/4'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 ${active ? 'text-accent' : 'opacity-75'}`}
                    />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="space-y-2.5 border-t border-line pt-3">
            {profile ? (
              <button
                type="button"
                onClick={() => switchTab('career')}
                className="subtile flex w-full cursor-pointer flex-col gap-2 rounded-2xl px-3 py-2.5 text-left transition hover:border-accent"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <AvatarCircle
                    username={profile.username}
                    snoovatarUrl={profile.snoovatarUrl}
                    size="sm"
                  />
                  <CountryFlag code={playerCountry.code} size="inline" />
                  <span className="min-w-0 flex-1 truncate text-xs font-extrabold text-ink">
                    u/{profile.username}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  {placed ? (
                    <TierBadge
                      tier={tierInfo.tier.name}
                      size="xs"
                      labelOverride={tierInfo.label}
                    />
                  ) : (
                    <span className="inline-flex shrink-0 whitespace-nowrap rounded-full border border-line bg-black/5 px-2 py-0.5 font-mono text-[10px] leading-none font-bold text-ink-3 dark:bg-white/8">
                      {formatPlacementLabel(rankedPlayed)}
                    </span>
                  )}

                  <span className="shrink-0 whitespace-nowrap font-mono text-xs font-extrabold text-accent">
                    {profile.rating} Elo
                  </span>
                </div>
              </button>
            ) : (
              <button
                type="button"
                onClick={onRequireLogin}
                className="btn btn-secondary w-full btn-sm text-xs"
              >
                <LogIn className="h-3.5 w-3.5" />
                Log in
              </button>
            )}

            <div className="flex items-center justify-between gap-2 px-1">
              <button
                type="button"
                onClick={onOpenSettings}
                className="btn btn-ghost btn-sm px-2 text-xs text-ink-2"
                aria-label="Open settings"
              >
                <Settings className="h-4 w-4" />
                <span>Settings</span>
              </button>

              <button
                type="button"
                onClick={onToggleTheme}
                className="btn btn-ghost btn-sm px-2"
                aria-label="Toggle theme"
              >
                {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* Phone Top Header (< 640px, no sidebar) */}
      <header className="glass-dock mx-2 mt-2 flex items-center justify-between gap-2 rounded-2xl px-3 py-2 sm:hidden">
        <Logo compact />

        <div className="flex items-center gap-1.5">
          {profile && profile.streak > 0 && (
            <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber-400/40 bg-amber-500/12 px-2 py-0.5 font-mono text-[11px] font-extrabold text-amber-700 dark:text-[#F5DFC9]">
              <Flame className="h-3 w-3 text-amber-500" />
              {profile.streak}
            </span>
          )}
          {profile && (
            <AvatarCircle
              username={profile.username}
              snoovatarUrl={profile.snoovatarUrl}
              size="xs"
            />
          )}
          <button
            type="button"
            onClick={onToggleTheme}
            className="btn btn-ghost btn-sm px-1.5"
            aria-label="Toggle theme"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="btn btn-ghost btn-sm px-1.5"
            aria-label="Open settings"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 overflow-y-auto px-3 pt-3 pb-20 sm:px-6 sm:pt-5 sm:pb-0 lg:px-8">
        {/* TAB 1: TODAY (Default) */}
        {activeTab === 'today' && (
          <div className="flex w-full flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="eyebrow">
                  AtoZ Day {daily.postNumber} · {daily.formattedDate}
                </div>
                <h1 className="text-xl font-extrabold tracking-tight text-ink sm:text-2xl">
                  Today&apos;s Challenges
                </h1>
                {daily.communityAuthorUsername && (
                  <div className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 font-mono text-[11px] font-extrabold text-amber-700 dark:text-amber-300">
                    💡 Today&apos;s challenge by u/{daily.communityAuthorUsername}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {profile && (
                  <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber-400/40 bg-amber-500/12 px-2.5 py-1 font-mono text-xs font-extrabold text-amber-700 dark:text-[#F5DFC9]">
                    <Flame className="h-3.5 w-3.5 text-amber-500" />
                    {profile.streak}d streak
                  </span>
                )}
                <span className="inline-flex items-center gap-1 rounded-full border border-line bg-white/80 px-2.5 py-1 font-mono text-[11px] font-bold text-ink-2 sm:text-xs dark:bg-[#1E1D1B]">
                  <Clock className="h-3.5 w-3.5 shrink-0 text-accent" />
                  <span>{resetLabel}</span>
                </span>
              </div>
            </div>

            {/* 2x2 Daily Grid: Row 1 = Solo | 1v1, Row 2 = Twist | Cup (1-per-row same order on mobile) */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2" data-testid="today-2x2-grid">
              {/* Cell 1: Today's Solo */}
              <div className="flex flex-col gap-2.5" data-testid="today-card-solo">
                <div className="glass-bezel flex-1">
                  <div className="glass-chamber dot-matrix flex h-full flex-col justify-between gap-3 p-4">
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
                        <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 font-mono text-[11px] font-extrabold uppercase tracking-wider text-accent">
                          <Timer className="h-3.5 w-3.5" />
                          TODAY&apos;S SOLO
                        </span>
                        <span className="shrink-0 whitespace-nowrap rounded-full bg-black/5 px-2.5 py-0.5 font-mono text-[11px] font-bold text-ink-2 dark:bg-white/8">
                          {formatLimitSeconds(daily.solo.limitMs)} limit
                        </span>
                      </div>

                      <h2 className="mt-1.5 text-xl font-extrabold text-ink">{daily.solo.name}</h2>
                      <p className="mt-0.5 truncate text-xs font-semibold italic text-ink-2">
                        &ldquo;{daily.trollLine}&rdquo;
                      </p>
                    </div>

                    {soloStatus.completed && soloStatus.officialTimeMs !== null ? (
                      <div className="subtile flex items-center justify-between rounded-xl px-3 py-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-bold text-win">
                          <CheckCircle2 className="h-4 w-4" />
                          {formatMs(soloStatus.officialTimeMs)}
                        </span>
                        <span className="font-mono font-bold text-ink-2">
                          {soloStatus.unverified
                            ? 'Pending review'
                            : soloStatus.rank !== null
                              ? `#${soloStatus.rank} today`
                              : 'Locked'}
                        </span>
                      </div>
                    ) : (
                      <div className="subtile rounded-xl px-3 py-2 text-xs font-semibold text-ink-2">
                        {daily.solo.letterCount} letters · First finish locks rank
                      </div>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={loggedIn ? onStartSoloDaily : onRequireLogin}
                  className="btn btn-primary btn-lg w-full"
                >
                  <Timer className="h-4 w-4" />
                  {!loggedIn
                    ? 'Log in to Race Solo'
                    : soloStatus.completed
                      ? 'Beat your time'
                      : 'Race Solo'}
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>

              {/* Cell 2: Today's 1v1 */}
              <div className="flex flex-col gap-2.5" data-testid="today-card-1v1">
                <div className="glass-bezel flex-1">
                  <div className="glass-chamber dot-matrix flex h-full flex-col justify-between gap-3 p-4">
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
                        <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 font-mono text-[11px] font-extrabold uppercase tracking-wider text-accent">
                          <Swords className="h-3.5 w-3.5" />
                          TODAY&apos;S 1V1
                        </span>
                        <span className="shrink-0 whitespace-nowrap rounded-full bg-black/5 px-2.5 py-0.5 font-mono text-[11px] font-bold text-ink-2 dark:bg-white/8">
                          {daily.duel.kind === 'win-streak' ? '3 Wins' : 'Bo3'} ·{' '}
                          {formatLimitSeconds(daily.duel.roundLimitMs)} limit
                        </span>
                      </div>

                      <h2 className="mt-1.5 text-xl font-extrabold text-ink">{daily.duel.name}</h2>
                      <p className="mt-0.5 truncate text-xs font-semibold italic text-ink-2">
                        &ldquo;{daily.duelHook}&rdquo;
                      </p>
                    </div>

                    {duelStatus.completed && duelStatus.officialTimeMs !== null ? (
                      <div className="subtile flex items-center justify-between rounded-xl px-3 py-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-bold text-win">
                          <CheckCircle2 className="h-4 w-4" />
                          {formatMs(duelStatus.officialTimeMs)}
                        </span>
                        <span className="font-mono font-bold text-ink-2">
                          {duelStatus.rank !== null ? `#${duelStatus.rank} today` : 'Locked'}
                        </span>
                      </div>
                    ) : daily.duel.kind === 'win-streak' && duelStatus.streakCount > 0 ? (
                      <div className="subtile flex items-center justify-between rounded-xl px-3 py-2 text-xs">
                        <span className="font-bold text-accent">
                          Streak: {duelStatus.streakCount} / 3 wins
                        </span>
                        <span className="font-mono text-ink-2">
                          {duelStatus.streakClean ? 'Clean run' : 'Retry'}
                        </span>
                      </div>
                    ) : (
                      <div className="subtile rounded-xl px-3 py-2 text-xs font-semibold text-ink-2">
                        Find an opponent
                      </div>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={loggedIn ? onStartDuelDaily : onRequireLogin}
                  className="btn btn-secondary btn-lg w-full"
                >
                  <Swords className="h-4 w-4" />
                  {!loggedIn ? 'Log in for 1v1' : '1v1 Me'}
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>

              {/* Cell 3: Daily Twist */}
              <div className="flex flex-col gap-2.5" data-testid="today-twist-card">
                <div className="glass-bezel flex-1">
                  <div className="glass-chamber dot-matrix flex h-full flex-col justify-between gap-3 p-4">
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
                        <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 font-mono text-[11px] font-extrabold uppercase tracking-wider text-purple-600 dark:text-purple-300">
                          <Zap className="h-3.5 w-3.5" />
                          DAILY TWIST
                        </span>
                        <span className="shrink-0 whitespace-nowrap rounded-full bg-black/5 px-2.5 py-0.5 font-mono text-[11px] font-bold text-ink-2 dark:bg-white/8">
                          {formatLimitSeconds(twistStatus.twist.limitMs)} limit
                        </span>
                      </div>

                      <h2 className="mt-1.5 text-xl font-extrabold text-ink">
                        {twistStatus.twist.name}
                      </h2>
                      <p className="mt-0.5 truncate text-xs font-semibold italic text-ink-2">
                        {twistStatus.twist.rule}
                      </p>
                    </div>

                    <div className="subtile flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs">
                      <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-ink-2">
                        <Bot className="h-3.5 w-3.5 shrink-0 text-accent" />
                        <span className="truncate">
                          Boss: <strong className="text-ink">{twistStatus.boss.name}</strong> ·{' '}
                          <span className="font-mono">{formatMs(twistStatus.bossTargetMs)}</span>
                        </span>
                      </span>
                      <span className="shrink-0 font-mono font-bold text-ink-2">
                        {twistStatus.completed && twistStatus.officialTimeMs !== null ? (
                          <span className="text-win">
                            ✓ {formatMs(twistStatus.officialTimeMs)}
                            {twistStatus.rank ? ` #${twistStatus.rank}` : ''}
                          </span>
                        ) : twistStatus.beatenByCount >= 5 ? (
                          `${twistStatus.beatenByCount} beat boss`
                        ) : (
                          'Beat boss'
                        )}
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={loggedIn ? onStartTwistDaily : onRequireLogin}
                  className="btn btn-secondary btn-lg w-full"
                  data-testid="play-twist-btn"
                >
                  <Zap className="h-4 w-4 text-purple-500" />
                  {loggedIn ? 'Play Twist' : 'Log in for Twist'}
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>

              {/* Cell 4: Daily Cup */}
              <div className="flex flex-col gap-2.5" data-testid="today-cup-card">
                <div className="glass-bezel flex-1">
                  <div className="glass-chamber dot-matrix flex h-full flex-col justify-between gap-3 p-4">
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
                        <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 font-mono text-[11px] font-extrabold uppercase tracking-wider text-amber-600 dark:text-amber-300">
                          <Trophy className="h-3.5 w-3.5" />
                          DAILY CUP
                        </span>
                        <span className="shrink-0 whitespace-nowrap rounded-full bg-black/5 px-2.5 py-0.5 font-mono text-[11px] font-bold text-ink-2 dark:bg-white/8">
                          {cupSummary.phaseLabel} · {formatRemainingTimeShort(cupSummary.windowEndAt - nowMs)}
                        </span>
                      </div>

                      <h2 className="mt-1.5 text-xl font-extrabold text-ink">
                        {cupSummary.grandFinalReadyToWatch
                          ? cupBotsWon
                            ? 'Bots Reigned Today'
                            : `u/${cupSummary.champion?.username ?? 'Champion'} Won!`
                          : 'Async 1v1 Tournament'}
                      </h2>
                      <p className="mt-0.5 truncate text-xs font-semibold italic text-ink-2">
                        {cupSummary.grandFinalReadyToWatch && cupBotsWon
                          ? "Bots won today's Cup, beat them tomorrow"
                          : cupSummary.grandFinalReadyToWatch
                            ? 'Grand Final replay is ready — watch the decider.'
                            : cup?.viewerEliminated
                              ? "You're out — watch the rest of the bracket."
                              : 'GSL 4-player groups into single-elimination playoffs.'}
                      </p>
                    </div>

                    <div className="subtile flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs">
                      <span className="truncate font-semibold text-ink-2">
                        {cupPlayableMatch
                          ? `Next: ${cupPlayableMatch.roundLabel} (Bo${cupPlayableMatch.seriesFormat})`
                          : cupSummary.joined
                            ? 'Entered · Async windows'
                            : `${cupSummary.entrantCount} entered today`}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] font-bold text-ink-2">
                        {formatLocalAndUtcTime(cupSummary.windowEndAt)}
                      </span>
                    </div>
                  </div>
                </div>

                {cupPlayableMatch || (cupSummary.viewerHasPlayableMatch && !cupSummary.grandFinalReadyToWatch) ? (
                  <button
                    type="button"
                    disabled={cupStartingMatch}
                    onClick={() => {
                      if (!loggedIn) {
                        onRequireLogin();
                      } else if (cupPlayableMatch) {
                        onPlayCupMatch(cupPlayableMatch);
                      } else {
                        switchTab('cup');
                      }
                    }}
                    className="btn btn-primary btn-lg w-full"
                    data-testid="today-cup-action-btn"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    {cupStartingMatch ? 'Starting...' : 'Play your match'}
                    <ArrowRight className="h-4 w-4" />
                  </button>
                ) : cupSummary.grandFinalReadyToWatch ? (
                  <button
                    type="button"
                    onClick={() => switchTab('cup')}
                    className="btn btn-primary btn-lg w-full"
                    data-testid="today-cup-action-btn"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    Watch the Final
                    <ArrowRight className="h-4 w-4" />
                  </button>
                ) : cupSummary.canJoin && !cupSummary.joined ? (
                  <button
                    type="button"
                    disabled={cupJoining}
                    onClick={() => {
                      if (!loggedIn) onRequireLogin();
                      else onJoinCup();
                    }}
                    className="btn btn-primary btn-lg w-full"
                    data-testid="today-cup-action-btn"
                  >
                    <Trophy className="h-4 w-4" />
                    {!loggedIn ? 'Log in to Join Cup' : cupJoining ? 'Joining...' : 'Join Cup'}
                    <ArrowRight className="h-4 w-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => switchTab('cup')}
                    className="btn btn-secondary btn-lg w-full"
                    data-testid="today-cup-action-btn"
                  >
                    <Trophy className="h-4 w-4" />
                    View Cup
                    <ArrowRight className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>

            {/* 5th Daily Full-Width Card: Daily Troll ("The Gremlin") */}
            {trollStatus && (
              <div className="flex flex-col gap-2.5" data-testid="today-troll-card">
                <div className="glass-bezel">
                  <div className="glass-chamber dot-matrix flex flex-col justify-between gap-3 p-4">
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
                        <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 font-mono text-[11px] font-extrabold uppercase tracking-wider text-lime-700 dark:text-lime-300">
                          👹 DAILY TROLL
                        </span>
                        <span className="shrink-0 whitespace-nowrap rounded-full bg-black/5 px-2.5 py-0.5 font-mono text-[11px] font-bold text-ink-2 dark:bg-white/8">
                          {formatLimitSeconds(trollStatus.limitMs)} limit · {trollStatus.trollStreak}d streak
                        </span>
                      </div>

                      <h2 className="mt-1.5 text-xl font-extrabold text-ink">The Gremlin</h2>
                      <p className="mt-0.5 text-xs font-semibold italic text-ink-2">
                        3 secret pranks seeded for everyone today · Beat The Gremlin for Gremlin Slayer
                      </p>
                    </div>

                    <div className="subtile flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-ink-2">
                        <Bot className="h-3.5 w-3.5 shrink-0 text-lime-600 dark:text-lime-300" />
                        <span>
                          Target:{' '}
                          <strong className="text-ink">
                            {formatMs(trollStatus.gremlinTargetMs)}
                          </strong>{' '}
                          · Own board, no Elo
                        </span>
                      </span>
                      <span className="shrink-0 font-mono font-bold text-ink-2">
                        {trollStatus.completed && trollStatus.officialTimeMs !== null ? (
                          <span className="text-win">
                            ✓ {formatMs(trollStatus.officialTimeMs)}
                            {trollStatus.rank ? ` #${trollStatus.rank}` : ''}
                            {trollStatus.beatGremlin ? ' · Slayer' : ''}
                          </span>
                        ) : (
                          'Face the chaos'
                        )}
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={loggedIn ? onStartTrollDaily : onRequireLogin}
                  className="btn btn-secondary btn-lg w-full"
                  data-testid="play-troll-btn"
                >
                  <Zap className="h-4 w-4 text-lime-600 dark:text-lime-300" />
                  {!loggedIn
                    ? 'Log in for Daily Troll'
                    : trollStatus.completed
                      ? 'Replay Daily Troll'
                      : 'Play Daily Troll'}
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* 4 Top-3 Boxes in a 2x2 Grid (Solo, 1v1, Twist, Cup), 1 per row on mobile */}
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2" data-testid="today-top3-grid">
              {/* Top 3 Solo */}
              <div className="card space-y-2.5 rounded-2xl p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs font-extrabold uppercase tracking-wider text-accent">
                    <Trophy className="h-3.5 w-3.5" />
                    Today&apos;s Top 3 · Solo
                  </span>
                  <button
                    type="button"
                    onClick={() => switchTab('rankings')}
                    className="cursor-pointer font-mono text-[11px] font-bold text-ink-2 hover:text-accent"
                  >
                    All Rankings →
                  </button>
                </div>
                {top3Solo.length === 0 ? (
                  <div className="subtile rounded-xl px-3 py-3 text-xs font-semibold text-ink-2">
                    No solo runs yet today — set the first mark!
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {top3Solo.map((row) => (
                      <div
                        key={row.userId}
                        className="subtile flex items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="w-5 shrink-0 font-mono font-extrabold text-amber-500">
                            #{row.rank}
                          </span>
                          <CountryFlag code={row.countryCode} size="inline" />
                          <AvatarCircle
                            username={row.username}
                            snoovatarUrl={row.snoovatarUrl}
                            size="xs"
                          />
                          <span className="truncate font-bold text-ink">u/{row.username}</span>
                        </div>
                        <span className="shrink-0 font-mono font-extrabold text-ink">
                          {row.displayValue}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Top 3 1v1 */}
              <div className="card space-y-2.5 rounded-2xl p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs font-extrabold uppercase tracking-wider text-accent">
                    <Swords className="h-3.5 w-3.5" />
                    Today&apos;s Top 3 · 1v1
                  </span>
                  <button
                    type="button"
                    onClick={() => switchTab('rankings')}
                    className="cursor-pointer font-mono text-[11px] font-bold text-ink-2 hover:text-accent"
                  >
                    All Rankings →
                  </button>
                </div>
                {top3Duel.length === 0 ? (
                  <div className="subtile rounded-xl px-3 py-3 text-xs font-semibold text-ink-2">
                    No 1v1 winners yet today — challenge someone!
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {top3Duel.map((row) => (
                      <div
                        key={row.userId}
                        className="subtile flex items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="w-5 shrink-0 font-mono font-extrabold text-amber-500">
                            #{row.rank}
                          </span>
                          <CountryFlag code={row.countryCode} size="inline" />
                          <AvatarCircle
                            username={row.username}
                            snoovatarUrl={row.snoovatarUrl}
                            size="xs"
                          />
                          <span className="truncate font-bold text-ink">u/{row.username}</span>
                        </div>
                        <span className="shrink-0 font-mono font-extrabold text-ink">
                          {row.displayValue}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Top 3 Twist */}
              <div className="card space-y-2.5 rounded-2xl p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs font-extrabold uppercase tracking-wider text-purple-600 dark:text-purple-300">
                    <Zap className="h-3.5 w-3.5" />
                    Today&apos;s Top 3 · Twist
                  </span>
                  <button
                    type="button"
                    onClick={() => switchTab('rankings')}
                    className="cursor-pointer font-mono text-[11px] font-bold text-ink-2 hover:text-accent"
                  >
                    All Rankings →
                  </button>
                </div>
                {top3Twist.length === 0 ? (
                  <div className="subtile rounded-xl px-3 py-3 text-xs font-semibold text-ink-2">
                    No Twist finishes yet today — face {twistStatus.boss.name}!
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {top3Twist.map((row) => (
                      <div
                        key={row.userId}
                        className="subtile flex items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="w-5 shrink-0 font-mono font-extrabold text-amber-500">
                            #{row.rank}
                          </span>
                          <CountryFlag code={row.countryCode} size="inline" />
                          <AvatarCircle
                            username={row.username}
                            snoovatarUrl={row.snoovatarUrl}
                            size="xs"
                          />
                          <span className="truncate font-bold text-ink">u/{row.username}</span>
                        </div>
                        <span className="shrink-0 font-mono font-extrabold text-ink">
                          {row.displayValue}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Top 3 Cup (Champion + Runner-up + Semi-finalists with BOT labels) */}
              <div className="card space-y-2.5 rounded-2xl p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs font-extrabold uppercase tracking-wider text-amber-600 dark:text-amber-300">
                    <Trophy className="h-3.5 w-3.5" />
                    Today&apos;s Top 3 · Cup
                  </span>
                  <button
                    type="button"
                    onClick={() => switchTab('rankings')}
                    className="cursor-pointer font-mono text-[11px] font-bold text-ink-2 hover:text-accent"
                  >
                    All Rankings →
                  </button>
                </div>
                {top3Cup.length === 0 ? (
                  <div className="subtile rounded-xl px-3 py-3 text-xs font-semibold text-ink-2">
                    Cup podium unlocks during Semifinals &amp; Grand Final!
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {top3Cup.map((entry, idx) => (
                      <div
                        key={`${entry.userId}-${idx}`}
                        className="subtile flex items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="w-6 shrink-0 font-mono font-extrabold text-amber-500">
                            {entry.placeLabel}
                          </span>
                          <AvatarCircle
                            username={entry.username}
                            snoovatarUrl={entry.snoovatarUrl}
                            size="xs"
                          />
                          <span className="truncate font-bold text-ink">
                            {entry.isBot ? entry.username : `u/${entry.username}`}
                          </span>
                          {entry.isBot && (
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-slate-500/15 px-1.5 py-0.5 font-mono text-[9px] font-extrabold uppercase text-ink-2">
                              BOT
                            </span>
                          )}
                        </div>
                        <span className="shrink-0 font-mono text-[11px] font-bold text-ink-2">
                          {entry.displayValue}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: 1v1 VS STAGE */}
        {activeTab === '1v1' && (
          <div className="m-auto flex w-full max-w-4xl flex-col items-center space-y-6 py-4 text-center">
            <button
              type="button"
              onClick={() => switchTab('modes')}
              className="subtile inline-flex cursor-pointer items-center gap-2 rounded-full px-4 py-1.5 text-xs font-bold text-ink transition hover:border-accent"
            >
              <Swords className="h-3.5 w-3.5 text-accent" />
              <span>Ranked 1v1 · Best of 3</span>
              <span className="text-accent">Modes →</span>
            </button>

            <div className="glass-bezel w-full">
              <div className="glass-chamber dot-matrix grid grid-cols-1 items-center gap-6 p-6 sm:grid-cols-[1fr_auto_1fr] sm:p-9">
                {/* Player Pod */}
                <div className="flex flex-col items-center">
                  <div className="relative">
                    <AvatarCircle
                      username={profile?.username ?? 'Player'}
                      snoovatarUrl={profile?.snoovatarUrl}
                      size="lg"
                    />
                    <span
                      className="subtile absolute -right-2 -bottom-1 flex h-6 w-6 items-center justify-center rounded-full shadow-xs"
                      title={playerCountry.name}
                    >
                      <CountryFlag code={playerCountry.code} size="inline" />
                    </span>
                  </div>
                  <div className="mt-3 text-base font-extrabold text-ink">
                    u/{profile?.username ?? 'Guest'}
                  </div>
                  <div className="mt-1.5 flex items-center gap-2">
                    {placed ? (
                      <TierBadge
                        tier={tierInfo.tier.name}
                        size="xs"
                        labelOverride={tierInfo.label}
                      />
                    ) : (
                      <span className="rounded-full border border-line bg-black/5 px-2.5 py-0.5 font-mono text-[10px] font-bold text-ink-2 dark:bg-white/8">
                        {formatPlacementLabel(rankedPlayed)}
                      </span>
                    )}
                    <span className="font-mono text-xs font-extrabold text-accent">{elo}</span>
                  </div>
                </div>

                {/* Center VS */}
                <div className="font-mono text-2xl font-extrabold tracking-widest text-accent sm:text-3xl">
                  VS
                </div>

                {/* Opponent Pod */}
                <div className="flex flex-col items-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full border-2 border-dashed border-ink-3/40 bg-white/50 font-mono text-xl font-extrabold text-ink-3 dark:bg-white/5">
                    ?
                  </div>
                  <div className="mt-3 text-base font-bold text-ink-3">Opponent</div>
                  <div className="mt-1 font-mono text-xs font-semibold text-ink-3">
                    Elo matched · Live 1v1
                  </div>
                </div>
              </div>
            </div>

            {/* Max 2 Big Action Buttons */}
            <div className="grid w-full max-w-md grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={loggedIn ? onStartRanked : onRequireLogin}
                className="btn btn-primary btn-lg w-full"
              >
                <Swords className="h-4 w-4" />
                Play Match
              </button>

              <button
                type="button"
                onClick={loggedIn ? onOpenFriendDuel : onRequireLogin}
                className="btn btn-secondary btn-lg w-full"
                data-testid="invite-friend-btn"
              >
                <Users className="h-4 w-4" />
                Invite a friend
              </button>
            </div>

            <div className="w-full max-w-md">
              <button
                type="button"
                onClick={loggedIn ? onOpenCustomChallengeModal : onRequireLogin}
                className="card flex w-full cursor-pointer items-center justify-between gap-3 rounded-2xl px-4 py-3 text-left transition hover:border-accent"
                data-testid="challenge-anyone-btn"
              >
                <div className="min-w-0">
                  <div className="text-sm font-extrabold text-ink">Challenge anyone</div>
                  <div className="text-xs text-ink-2">
                    Pick a rule, set the time to beat, and post to the subreddit (3/day)
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-accent" />
              </button>
            </div>
          </div>
        )}

        {/* TAB 3: MODES */}
        {activeTab === 'modes' && (
          <div className="w-full space-y-5">
            {modesSub === 'grid' ? (
              <>
                <div>
                  <h1 className="text-xl font-extrabold tracking-tight text-ink sm:text-2xl">
                    Game Modes
                  </h1>
                  <p className="text-xs font-medium text-ink-2 sm:text-sm">
                    Pick how you want to race from A to Z.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={loggedIn ? onStartRanked : onRequireLogin}
                    className="card group flex cursor-pointer flex-col items-start justify-between gap-5 rounded-2xl p-5 text-left transition hover:-translate-y-0.5 hover:border-accent"
                  >
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent text-[var(--color-accent-ink)]">
                      <Swords className="h-5 w-5" />
                    </span>
                    <div className="w-full">
                      <div className="flex items-center justify-between">
                        <span className="text-base font-extrabold text-ink">Ranked 1v1</span>
                        <ArrowRight className="h-4 w-4 text-accent transition group-hover:translate-x-1" />
                      </div>
                      <p className="mt-1 text-xs font-medium text-ink-2">
                        {loggedIn
                          ? `Best of 3 · ${placed ? tierInfo.label : formatPlacementLabel(rankedPlayed)} (${elo} Elo)`
                          : 'Log in to compete for Elo'}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={loggedIn ? onOpenFriendDuel : onRequireLogin}
                    className="card group flex cursor-pointer flex-col items-start justify-between gap-5 rounded-2xl p-5 text-left transition hover:-translate-y-0.5 hover:border-accent"
                  >
                    <span className="subtile flex h-10 w-10 items-center justify-center rounded-xl text-accent">
                      <Users className="h-5 w-5" />
                    </span>
                    <div className="w-full">
                      <div className="flex items-center justify-between">
                        <span className="text-base font-extrabold text-ink">Invite a friend</span>
                        <ArrowRight className="h-4 w-4 text-ink-2 transition group-hover:translate-x-1" />
                      </div>
                      <p className="mt-1 text-xs font-medium text-ink-2">
                        Share a direct 1v1 lobby invite link · Bo3 or Bo5
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={loggedIn ? onOpenCustomChallengeModal : onRequireLogin}
                    className="card group flex cursor-pointer flex-col items-start justify-between gap-5 rounded-2xl p-5 text-left transition hover:-translate-y-0.5 hover:border-accent"
                  >
                    <span className="subtile flex h-10 w-10 items-center justify-center rounded-xl text-purple-500">
                      <Swords className="h-5 w-5" />
                    </span>
                    <div className="w-full">
                      <div className="flex items-center justify-between">
                        <span className="text-base font-extrabold text-ink">Challenge anyone</span>
                        <ArrowRight className="h-4 w-4 text-ink-2 transition group-hover:translate-x-1" />
                      </div>
                      <p className="mt-1 text-xs font-medium text-ink-2">
                        Custom rules, player limit &amp; approval · 3 posts/day
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setModesSub('dojo')}
                    className="card group flex cursor-pointer flex-col items-start justify-between gap-5 rounded-2xl p-5 text-left transition hover:-translate-y-0.5 hover:border-accent"
                  >
                    <span className="subtile flex h-10 w-10 items-center justify-center rounded-xl text-win">
                      <Bot className="h-5 w-5" />
                    </span>
                    <div className="w-full">
                      <div className="flex items-center justify-between">
                        <span className="text-base font-extrabold text-ink">Bot Dojo</span>
                        <ArrowRight className="h-4 w-4 text-ink-2 transition group-hover:translate-x-1" />
                      </div>
                      <p className="mt-1 text-xs font-medium text-ink-2">
                        7 tiered training bots from Bronze to Grandmaster
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={loggedIn ? onStartSprint : onRequireLogin}
                    className="card group flex cursor-pointer flex-col items-start justify-between gap-5 rounded-2xl p-5 text-left transition hover:-translate-y-0.5 hover:border-accent"
                  >
                    <span className="subtile flex h-10 w-10 items-center justify-center rounded-xl text-amber-500">
                      <Zap className="h-5 w-5" />
                    </span>
                    <div className="w-full">
                      <div className="flex items-center justify-between">
                        <span className="text-base font-extrabold text-ink">Solo Sprint</span>
                        <ArrowRight className="h-4 w-4 text-ink-2 transition group-hover:translate-x-1" />
                      </div>
                      <p className="mt-1 text-xs font-medium text-ink-2">
                        {profile?.sprintPbMs
                          ? `Personal Best · ${formatMs(profile.sprintPbMs)}`
                          : 'Pure A→Z speed trial + ghost race'}
                      </p>
                    </div>
                  </button>
                </div>
              </>
            ) : (
              <div className="space-y-4">
                <button
                  type="button"
                  onClick={() => setModesSub('grid')}
                  className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-bold text-ink-2 hover:text-ink"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  All Modes
                </button>

                <div className="glass-bezel">
                  <div className="glass-chamber space-y-3 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-base font-extrabold text-ink">Bot Dojo</h2>
                        <p className="text-xs text-ink-2">Offline sparring — ready up &amp; warm up.</p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {(['classic', 'reverse', 'shuffled'] as SequenceMode[]).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setDojoSeq(m)}
                            className={`cursor-pointer rounded-lg px-2.5 py-1 text-xs font-bold ${
                              dojoSeq === m
                                ? 'bg-accent text-[var(--color-accent-ink)]'
                                : 'subtile text-ink-2'
                            }`}
                          >
                            {SEQUENCE_LABELS[m]}
                          </button>
                        ))}
                        {([3, 5] as SeriesFormat[]).map((f) => (
                          <button
                            key={f}
                            type="button"
                            onClick={() => setDojoFmt(f)}
                            className={`cursor-pointer rounded-lg px-2.5 py-1 text-xs font-bold ${
                              dojoFmt === f
                                ? 'bg-accent text-[var(--color-accent-ink)]'
                                : 'subtile text-ink-2'
                            }`}
                          >
                            Bo{f}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {BOT_PRESETS.map((bot) => (
                        <button
                          key={bot.id}
                          type="button"
                          onClick={() => onStartBotDojo(bot, dojoSeq, dojoFmt)}
                          className="subtile flex cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2 text-left transition hover:border-accent"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-sm font-extrabold text-ink">
                                {bot.name}
                              </span>
                              <TierBadge tier={bot.tier} size="xs" />
                            </div>
                            <div className="truncate text-[11px] text-ink-2">{bot.tagline}</div>
                          </div>
                          <ArrowRight className="h-4 w-4 shrink-0 text-accent" />
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: DAILY CUP */}
        {activeTab === 'cup' && (
          <CupView
            cup={cup}
            loading={cupLoading}
            joining={cupJoining}
            startingMatch={cupStartingMatch}
            profile={profile}
            loggedIn={loggedIn}
            postNumber={daily.postNumber}
            subredditName={init.subredditName}
            theme={theme}
            onRefresh={onRefreshCup}
            onJoinCup={onJoinCup}
            onPlayMatch={onPlayCupMatch}
            onRequireLogin={onRequireLogin}
          />
        )}

        {/* TAB 4: RANKINGS */}
        {activeTab === 'rankings' && (
          <BoardsView
            boards={init.boards}
            dayKey={init.postDayKey}
            profile={profile}
            rankedStanding={rankedStanding}
            onRefresh={onRefreshBoards}
            refreshing={refreshingBoards}
          />
        )}

        {/* TAB 5: CAREER */}
        {activeTab === 'career' && (
          profile ? (
            <CareerView
              profile={profile}
              rankedStanding={rankedStanding}
              soloStatus={soloStatus}
              postNumber={daily.postNumber}
              subredditName={init.subredditName}
              theme={theme}
              onOpenCountryPicker={onOpenCountryPicker}
            />
          ) : (
            <div className="mx-auto max-w-md py-10 text-center">
              <div className="card space-y-4 rounded-3xl p-6">
                <h2 className="text-lg font-extrabold text-ink">Log in to view your Career</h2>
                <p className="text-xs text-ink-2">
                  Sign in to track PBs, streaks, Elo rating, and your slowest-letter heatmap.
                </p>
                <button type="button" onClick={onRequireLogin} className="btn btn-primary w-full">
                  <LogIn className="h-4 w-4" />
                  Log in
                </button>
              </div>
            </div>
          )
        )}
        <div className="hidden h-5 shrink-0 sm:block" aria-hidden="true" />
      </main>

      {/* Phone Bottom Tab Bar (< 640px) */}
      <nav className="glass-dock fixed inset-x-2 bottom-2 z-30 grid grid-cols-6 gap-0.5 rounded-2xl p-1 sm:hidden">
        {NAV_ITEMS.map((item) => {
          const active = activeTab === item.id;
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => switchTab(item.id)}
              className={`flex cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[9.5px] font-bold transition ${
                active ? 'bg-accent/15 text-accent' : 'text-ink-2'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
