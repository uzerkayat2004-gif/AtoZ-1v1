import { useEffect, useState } from 'react';
import { Bot, Check, Flag, Flame, Share2, Shield, Timer, Trophy } from 'lucide-react';
import { getCountryByCode } from '../../shared/countries';
import { formatPlacementLabel, getTierInfo, isPlaced } from '../../shared/elo';
import { ALPHABET } from '../../shared/sequences';
import type { PlayerProfile, RankedStanding, SoloStatus, ThemeMode } from '../../shared/types';
import { copyShareCardOrText, renderShareCardBlob, type ShareCardParams } from '../engine/shareCard';
import { formatMs } from '../engine/typingEngine';
import { AvatarCircle } from './AvatarBadge';
import { CountryFlag } from './CountryFlag';
import { ShareCardModal } from './ShareCardModal';
import { TierBadge } from './TierBadge';

type CareerViewProps = {
  profile: PlayerProfile;
  rankedStanding: RankedStanding | null;
  soloStatus: SoloStatus;
  postNumber: number;
  subredditName?: string | null | undefined;
  theme: ThemeMode;
  onOpenCountryPicker: () => void;
};

export function CareerView({
  profile,
  rankedStanding,
  soloStatus,
  postNumber,
  subredditName,
  theme,
  onOpenCountryPicker,
}: CareerViewProps) {
  const [copiedMsg, setCopiedMsg] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [copyingCard, setCopyingCard] = useState(false);

  const country = getCountryByCode(profile.countryCode);
  const totalRanked = profile.rankedWins + profile.rankedLosses;
  const placed = isPlaced(totalRanked);
  const winPct = totalRanked > 0 ? Math.round((profile.rankedWins / totalRanked) * 100) : 0;
  const tierInfo = getTierInfo(profile.rating);

  const letterEntries = ALPHABET.map((letter) => {
    const st = profile.letterStats[letter];
    const avgMs = st && st.count > 0 ? Math.round(st.totalMs / st.count) : null;
    return { letter, avgMs };
  });

  const letterAvgMap: Record<string, number> = {};
  for (const item of letterEntries) {
    if (item.avgMs !== null) {
      letterAvgMap[item.letter] = item.avgMs;
    }
  }

  const slowTop3 = [...letterEntries]
    .filter((x): x is { letter: string; avgMs: number } => x.avgMs !== null)
    .sort((a, b) => b.avgMs - a.avgMs)
    .slice(0, 3);
  const slowSet = new Set(slowTop3.map((x) => x.letter));
  const maxAvg = slowTop3[0]?.avgMs ?? 500;

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const buildCardParams = (): ShareCardParams => ({
    variant: 'solo',
    username: profile.username,
    snoovatarUrl: profile.snoovatarUrl,
    countryCode: profile.countryCode,
    challengeName: soloStatus.officialTimeMs ? "Today's Solo" : 'Solo Sprint PB',
    timeMs: soloStatus.officialTimeMs ?? profile.sprintPbMs,
    rankToday: soloStatus.rank,
    totalPlayers: soloStatus.totalPlayers,
    streak: profile.streak,
    letterAvgMs: Object.keys(letterAvgMap).length > 0 ? letterAvgMap : undefined,
    slowestKey: slowTop3[0] ? { letter: slowTop3[0].letter, ms: slowTop3[0].avgMs } : undefined,
    postNumber,
    subredditName,
    theme,
  });

  const handleShareCard = async () => {
    setCopyingCard(true);
    setModalOpen(true);
    try {
      const cardParams = buildCardParams();
      const res = await copyShareCardOrText(cardParams);
      let blob = res.blob;
      if (!blob) {
        try {
          blob = await renderShareCardBlob(cardParams);
        } catch {
          blob = null;
        }
      }
      if (blob) {
        const nextUrl = URL.createObjectURL(blob);
        setPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return nextUrl;
        });
      }
      setCopiedMsg(res.message);
    } finally {
      setCopyingCard(false);
    }
  };

  return (
    <div className="flex w-full flex-col gap-4 px-2 py-2 sm:px-2 sm:py-3">
      {/* Player Header & Tier Progression */}
      <div className="card space-y-4 rounded-3xl p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <AvatarCircle
              username={profile.username}
              snoovatarUrl={profile.snoovatarUrl}
              size="lg"
            />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <CountryFlag code={country.code} size="inline" />
                <h1 className="text-lg font-extrabold text-ink sm:text-xl">
                  u/{profile.username}
                </h1>
                {placed ? (
                  <TierBadge tier={tierInfo.tier.name} size="xs" labelOverride={tierInfo.label} />
                ) : (
                  <span className="inline-flex shrink-0 whitespace-nowrap rounded-full border border-line bg-black/5 px-2.5 py-0.5 font-mono text-[11px] font-bold text-ink-2 dark:bg-white/8">
                    {formatPlacementLabel(totalRanked)}
                  </span>
                )}
                {(profile.challengeMakerCount ?? 0) > 0 && (
                  <span className="inline-flex shrink-0 whitespace-nowrap rounded-full border border-amber-400/40 bg-amber-500/15 px-2.5 py-0.5 font-mono text-[11px] font-extrabold text-amber-700 dark:text-amber-300">
                    💡 Challenge Maker
                    {(profile.challengeMakerCount ?? 0) > 1 ? ` ×${profile.challengeMakerCount}` : ''}
                  </span>
                )}
                {(profile.bossesBeaten ?? 0) > 0 && (
                  <span className="inline-flex shrink-0 whitespace-nowrap rounded-full border border-purple-400/40 bg-purple-500/15 px-2.5 py-0.5 font-mono text-[11px] font-extrabold text-purple-700 dark:text-purple-300">
                    🤖 Boss Slayer ×{profile.bossesBeaten}
                  </span>
                )}
              </div>
              <p className="mt-0.5 font-mono text-xs font-semibold text-ink-3">
                {country.name} · {country.continent}
                {rankedStanding?.worldRank ? ` · World #${rankedStanding.worldRank}` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenCountryPicker}
            className="btn btn-secondary btn-sm"
          >
            <Flag className="h-3.5 w-3.5" />
            Change flag
          </button>
        </div>

        <div className="space-y-1.5">
          <div className="flex justify-between text-xs font-bold">
            <span className="text-ink">
              {placed ? `${tierInfo.label} (${profile.rating} Elo)` : `Rating ${profile.rating}`}
            </span>
            <span className="font-mono text-ink-2">
              {!placed
                ? `${Math.max(0, 5 - totalRanked)} placements left`
                : tierInfo.nextTierElo
                  ? `${Math.max(1, tierInfo.nextTierElo - profile.rating)} pts to next tier`
                  : 'Grandmaster max tier'}
            </span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-black/8 dark:bg-white/10">
            <div
              className="h-full rounded-full bg-accent transition-all duration-500"
              style={{ width: `${Math.max(6, tierInfo.progressPct)}%` }}
            />
          </div>
        </div>
      </div>

      {/* 4 Core Career Stats */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="card rounded-2xl p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-ink-3">
            <Timer className="h-3.5 w-3.5 text-accent" />
            Sprint PB
          </div>
          <div className="mt-1 font-mono text-xl font-extrabold text-ink">
            {profile.sprintPbMs ? formatMs(profile.sprintPbMs) : '—'}
          </div>
          <div className="text-[11px] font-semibold text-ink-2">Classic A→Z</div>
        </div>

        <div className="card rounded-2xl p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-ink-3">
            <Flame className="h-3.5 w-3.5 text-amber-500" />
            Daily Streak
          </div>
          <div className="mt-1 font-mono text-xl font-extrabold text-ink">
            {profile.streak}d
          </div>
          <div className="text-[11px] font-semibold text-ink-2">Best: {profile.bestStreak}d</div>
        </div>

        <div className="card rounded-2xl p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-ink-3">
            <Shield className="h-3.5 w-3.5 text-accent" />
            Ranked W–L
          </div>
          <div className="mt-1 font-mono text-xl font-extrabold text-ink">
            {profile.rankedWins}–{profile.rankedLosses}
          </div>
          <div className="text-[11px] font-semibold text-ink-2">{winPct}% win rate</div>
        </div>

        <div className="card rounded-2xl p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-ink-3">
            <Trophy className="h-3.5 w-3.5 text-amber-500" />
            Cup Trophies
          </div>
          <div className="mt-1 font-mono text-xl font-extrabold text-ink">
            🏆 {profile.cupWins ?? 0}
          </div>
          <div className="text-[11px] font-semibold text-ink-2">
            {soloStatus.rank ? `Today Solo #${soloStatus.rank}` : 'Daily Cup Wins'}
          </div>
        </div>
      </div>

      {/* Daily Twist Boss & Gremlin Badges */}
      <div className="card space-y-2.5 rounded-3xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-accent" />
            <h2 className="text-sm font-extrabold text-ink sm:text-base">
              Twist Bosses ({profile.bossesBeaten ?? 0}) · Gremlins Slain ({profile.gremlinsSlain ?? 0})
            </h2>
          </div>
          <span className="font-mono text-xs font-bold text-ink-2">
            Twist {profile.twistStreak ?? 0}d · Troll {profile.trollStreak ?? 0}d
          </span>
        </div>
        {(profile.gremlinBadgeUnlocked || (profile.bossBadges && profile.bossBadges.length > 0)) ? (
          <div className="flex flex-wrap gap-1.5">
            {profile.gremlinBadgeUnlocked && (
              <span
                className="rounded-xl border border-lime-400/45 bg-lime-500/15 px-2.5 py-1 font-mono text-[11px] font-extrabold text-lime-700 dark:text-lime-300"
                data-testid="career-gremlin-badge"
              >
                👹 Gremlin Slayer
              </span>
            )}
            {profile.bossBadges?.map((badge) => (
              <span
                key={badge}
                className="rounded-xl border border-purple-400/35 bg-purple-500/10 px-2.5 py-1 font-mono text-[11px] font-bold text-purple-700 dark:text-purple-300"
              >
                🏆 {badge}
              </span>
            ))}
          </div>
        ) : (
          <p className="text-xs text-ink-2">
            Beat a Daily Twist Boss or The Gremlin to collect your first Boss badges.
          </p>
        )}
      </div>

      {/* Slowest-Letter Heatmap (A–Z) */}
      <div className="card space-y-3 rounded-3xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-extrabold text-ink sm:text-base">
              Slowest-Letter Heatmap
            </h2>
            <p className="text-xs text-ink-2">
              Average time per letter across your races — slowest 3 keys highlighted.
            </p>
          </div>
          {slowTop3.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {slowTop3.map((item) => (
                <span
                  key={item.letter}
                  className="whitespace-nowrap rounded-full bg-danger/15 px-2 py-0.5 font-mono text-[11px] font-bold text-danger"
                >
                  {item.letter} · {(item.avgMs / 1000).toFixed(2)}s
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="grid grid-cols-7 gap-1.5 sm:grid-cols-13">
          {letterEntries.map((item) => {
            const isSlow = slowSet.has(item.letter);
            const ratio = item.avgMs !== null ? item.avgMs / Math.max(150, maxAvg) : 0;
            const cls =
              item.avgMs === null
                ? 'subtile text-ink-3'
                : isSlow
                  ? 'border-danger/60 bg-danger/15 text-danger'
                  : ratio > 0.65
                    ? 'border-amber-400/50 bg-amber-500/12 text-amber-700 dark:text-amber-300'
                    : 'border-win/40 bg-win/12 text-win';
            return (
              <div
                key={item.letter}
                className={`flex flex-col items-center justify-center rounded-xl border py-1.5 ${cls}`}
              >
                <span className="font-mono text-xs font-extrabold">{item.letter}</span>
                <span className="font-mono text-[9px] font-bold opacity-85">
                  {item.avgMs !== null ? `${item.avgMs}ms` : '—'}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Share Card CTA (1 primary button on screen) */}
      <div className="card flex flex-wrap items-center justify-between gap-3 rounded-3xl p-4 sm:p-5">
        <div>
          <h2 className="text-sm font-extrabold text-ink sm:text-base">Story Share Card</h2>
          <p className="text-xs text-ink-2">
            Generates a 9:16 card preview and copies it as PNG to your clipboard.
          </p>
        </div>

        <button
          type="button"
          disabled={copyingCard}
          onClick={() => void handleShareCard()}
          className="btn btn-primary"
        >
          {copiedMsg ? <Check className="h-4 w-4" /> : <Share2 className="h-4 w-4" />}
          {copyingCard ? 'Creating card...' : 'Share Card'}
        </button>
      </div>

      <ShareCardModal
        open={modalOpen}
        previewUrl={previewUrl}
        statusMessage={copiedMsg}
        copying={copyingCard}
        onCopyAgain={() => void handleShareCard()}
        onClose={() => setModalOpen(false)}
      />
    </div>
  );
}
