import { useState } from 'react';
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Flame,
  LogIn,
  Moon,
  Settings,
  Sun,
  Swords,
  Timer,
  Trophy,
  Users,
  Zap,
} from 'lucide-react';
import { BOT_PRESETS } from '../../shared/bots';
import { getTierInfo } from '../../shared/elo';
import { SEQUENCE_LABELS } from '../../shared/sequences';
import type {
  BotPreset,
  InitPayload,
  SequenceMode,
  SeriesFormat,
  ThemeMode,
} from '../../shared/types';
import { formatMs } from '../engine/typingEngine';
import { AvatarBadge } from '../components/AvatarBadge';
import { Logo } from '../components/Logo';
import { TierBadge } from '../components/TierBadge';

type HomeViewProps = {
  init: InitPayload;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onOpenBoards: () => void;
  onStartSoloDaily: () => void;
  onStartDuelDaily: () => void;
  onStartRanked: () => void;
  onOpenFriendDuel: () => void;
  onStartSprint: () => void;
  onStartBotDojo: (bot: BotPreset, seq: SequenceMode, fmt: SeriesFormat) => void;
  onRequireLogin: () => void;
};

export function HomeView({
  init,
  theme,
  onToggleTheme,
  onOpenSettings,
  onOpenBoards,
  onStartSoloDaily,
  onStartDuelDaily,
  onStartRanked,
  onOpenFriendDuel,
  onStartSprint,
  onStartBotDojo,
  onRequireLogin,
}: HomeViewProps) {
  const [showDojo, setShowDojo] = useState(false);
  const [dojoSeq, setDojoSeq] = useState<SequenceMode>('classic');
  const [dojoFmt, setDojoFmt] = useState<SeriesFormat>(3);

  const { daily, profile, soloStatus, duelStatus, loggedIn } = init;
  const tierInfo = getTierInfo(profile?.rating ?? 1000);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-3.5 px-3 py-3 sm:gap-4 sm:px-5 sm:py-5">
      {/* Compact Header */}
      <header className="glass-dock flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3 py-2 sm:px-4">
        <Logo compact />

        <div className="flex items-center gap-1.5 sm:gap-2">
          {profile && profile.streak > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-500/12 px-2.5 py-1 font-mono text-xs font-extrabold text-amber-700 dark:text-[#F5DFC9]">
              <Flame className="h-3.5 w-3.5 text-amber-500" />
              {profile.streak}
            </span>
          )}

          {profile ? (
            <div className="subtile hidden items-center gap-2 rounded-full px-2.5 py-1 text-xs sm:inline-flex">
              <AvatarBadge
                username={profile.username}
                snoovatarUrl={profile.snoovatarUrl}
                size="xs"
              />
              <TierBadge tier={tierInfo.tier.name} size="xs" labelOverride={`${profile.rating}`} />
            </div>
          ) : (
            <button
              type="button"
              onClick={onRequireLogin}
              className="btn btn-secondary btn-sm text-xs"
            >
              <LogIn className="h-3.5 w-3.5" />
              Log in
            </button>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            className="btn btn-ghost btn-sm px-2"
            aria-label="Toggle light/dark theme"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            className="btn btn-ghost btn-sm px-2"
            aria-label="Open settings"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* One-line onboarding + Player strip on mobile */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <p className="text-xs font-semibold text-ink-2 sm:text-sm">
          Type the letters in order. Fastest wins.
        </p>
        <span className="rounded-full border border-line bg-white/75 px-2.5 py-0.5 font-mono text-[11px] font-bold text-ink-3 dark:bg-[#1E1D1B]">
          {daily.formattedDate} · UTC
        </span>
      </div>

      {/* Two Daily Challenge Hero Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {/* Today's Solo */}
        <div className="glass-bezel">
          <div className="glass-chamber dot-matrix flex h-full flex-col justify-between gap-3 p-4">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-extrabold uppercase tracking-wider text-accent">
                  <Timer className="h-3.5 w-3.5" />
                  Today&apos;s Solo
                </span>
                <span className="rounded-full bg-black/5 px-2.5 py-0.5 font-mono text-[11px] font-bold text-ink-2 dark:bg-white/8">
                  Limit {formatMs(daily.solo.limitMs)}
                </span>
              </div>

              <h2 className="mt-1.5 text-xl font-extrabold tracking-tight text-ink">
                {daily.solo.name}
              </h2>
              <p className="mt-0.5 text-xs font-medium text-ink-2">{daily.solo.description}</p>
            </div>

            <div className="space-y-2.5">
              {soloStatus.completed && soloStatus.officialTimeMs !== null ? (
                <div className="subtile flex items-center justify-between rounded-xl px-3 py-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-bold text-win">
                    <CheckCircle2 className="h-4 w-4" />
                    Official: {formatMs(soloStatus.officialTimeMs)}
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
                  Not completed today · First finish locks in
                </div>
              )}

              <button
                type="button"
                onClick={loggedIn ? onStartSoloDaily : onRequireLogin}
                className="btn btn-primary w-full"
              >
                {!loggedIn ? (
                  <>
                    <LogIn className="h-4 w-4" />
                    Log in to play
                  </>
                ) : soloStatus.completed ? (
                  <>
                    Practice Solo
                    <ArrowRight className="h-4 w-4" />
                  </>
                ) : (
                  <>
                    Play Today&apos;s Solo
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Today's 1v1 */}
        <div className="glass-bezel">
          <div className="glass-chamber dot-matrix flex h-full flex-col justify-between gap-3 p-4">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-extrabold uppercase tracking-wider text-accent">
                  <Swords className="h-3.5 w-3.5" />
                  Today&apos;s 1v1
                </span>
                <span className="rounded-full bg-black/5 px-2.5 py-0.5 font-mono text-[11px] font-bold text-ink-2 dark:bg-white/8">
                  {daily.duel.kind === 'win-streak' ? '3 Wins in a row' : 'Best of 3'}
                </span>
              </div>

              <h2 className="mt-1.5 text-xl font-extrabold tracking-tight text-ink">
                {daily.duel.name}
              </h2>
              <p className="mt-0.5 text-xs font-medium text-ink-2">{daily.duel.description}</p>
            </div>

            <div className="space-y-2.5">
              {duelStatus.completed && duelStatus.officialTimeMs !== null ? (
                <div className="subtile flex items-center justify-between rounded-xl px-3 py-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-bold text-win">
                    <CheckCircle2 className="h-4 w-4" />
                    Official: {formatMs(duelStatus.officialTimeMs)}
                  </span>
                  <span className="font-mono font-bold text-ink-2">
                    {duelStatus.rank !== null ? `#${duelStatus.rank} today` : 'Locked'}
                  </span>
                </div>
              ) : daily.duel.kind === 'win-streak' && duelStatus.streakCount > 0 ? (
                <div className="subtile flex items-center justify-between rounded-xl px-3 py-2 text-xs">
                  <span className="font-bold text-accent">
                    Current Streak: {duelStatus.streakCount} / 3
                  </span>
                  <span className="font-mono text-ink-2">
                    {duelStatus.streakClean ? 'Clean pace' : 'Retry'}
                  </span>
                </div>
              ) : (
                <div className="subtile rounded-xl px-3 py-2 text-xs font-semibold text-ink-2">
                  Live 1v1 matchmaking (10s Smart Bot fallback)
                </div>
              )}

              <button
                type="button"
                onClick={loggedIn ? onStartDuelDaily : onRequireLogin}
                className="btn btn-primary w-full"
              >
                {!loggedIn ? (
                  <>
                    <LogIn className="h-4 w-4" />
                    Log in to play
                  </>
                ) : duelStatus.completed ? (
                  <>
                    Play 1v1 Practice
                    <ArrowRight className="h-4 w-4" />
                  </>
                ) : daily.duel.kind === 'win-streak' && duelStatus.streakCount > 0 ? (
                  <>
                    Next Streak Opponent ({duelStatus.streakCount}/3)
                    <ArrowRight className="h-4 w-4" />
                  </>
                ) : (
                  <>
                    Play Today&apos;s 1v1
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Leaderboards CTA */}
      <button type="button" onClick={onOpenBoards} className="btn btn-secondary w-full">
        <Trophy className="h-4 w-4" />
        Global Leaderboards (Daily, Monthly Wins, Ranked &amp; Sprint PBs)
      </button>

      {/* More Modes */}
      <div className="space-y-2">
        <div className="px-1 font-mono text-[11px] font-bold uppercase tracking-wider text-ink-3">
          More Modes
        </div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <button
            type="button"
            onClick={loggedIn ? onStartRanked : onRequireLogin}
            className="card flex cursor-pointer flex-col items-start gap-1 rounded-2xl p-3 text-left transition hover:-translate-y-0.5"
          >
            <Swords className="h-4 w-4 text-accent" />
            <div className="text-sm font-extrabold text-ink">Ranked 1v1</div>
            <div className="text-[11px] font-medium text-ink-2">
              {loggedIn ? `Elo ${profile?.rating ?? 1000} · Bo3` : 'Log in to play'}
            </div>
          </button>

          <button
            type="button"
            onClick={loggedIn ? onOpenFriendDuel : onRequireLogin}
            className="card flex cursor-pointer flex-col items-start gap-1 rounded-2xl p-3 text-left transition hover:-translate-y-0.5"
          >
            <Users className="h-4 w-4 text-accent" />
            <div className="text-sm font-extrabold text-ink">Friend Duel</div>
            <div className="text-[11px] font-medium text-ink-2">
              {loggedIn ? '5-char room code' : 'Log in to play'}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setShowDojo((prev) => !prev)}
            className="card flex cursor-pointer flex-col items-start gap-1 rounded-2xl p-3 text-left transition hover:-translate-y-0.5"
          >
            <Bot className="h-4 w-4 text-accent" />
            <div className="text-sm font-extrabold text-ink">Bot Dojo</div>
            <div className="text-[11px] font-medium text-ink-2">7 preset skill bots</div>
          </button>

          <button
            type="button"
            onClick={loggedIn ? onStartSprint : onRequireLogin}
            className="card flex cursor-pointer flex-col items-start gap-1 rounded-2xl p-3 text-left transition hover:-translate-y-0.5"
          >
            <Zap className="h-4 w-4 text-accent" />
            <div className="text-sm font-extrabold text-ink">Solo Sprint</div>
            <div className="text-[11px] font-medium text-ink-2">
              {!loggedIn
                ? 'Log in to play'
                : profile?.sprintPbMs
                  ? `PB ${formatMs(profile.sprintPbMs)}`
                  : 'Classic A→Z PB'}
            </div>
          </button>
        </div>
      </div>

      {/* Expandable Bot Dojo Drawer */}
      {showDojo && (
        <div className="glass-bezel">
          <div className="glass-chamber space-y-3 p-3.5 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-ink">Practice Bot Dojo (Unranked)</h3>
                <p className="text-xs text-ink-2">Offline preset bots — no board or rating change.</p>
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
                  className="subtile flex cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2 text-left transition hover:border-accent/50"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-extrabold text-ink">{bot.name}</span>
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
      )}
    </div>
  );
}
