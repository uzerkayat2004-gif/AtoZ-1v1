import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Crown, Medal, Trophy } from 'lucide-react';
import { CONTINENTS, COUNTRIES, getCountryByCode } from '@/shared/countries';
import { getTierInfo } from '@/shared/elo';
import {
  getFilteredLeaderboard,
  type LeaderboardMetric,
  type LeaderboardScope,
} from '@/shared/leaderboardData';
import type { Continent, PlayerProfile } from '@/shared/types';
import { formatMs } from '@/client/engine/typingEngine';
import { TierBadge } from './TierBadge';

interface LeaderboardCardProps {
  profile: PlayerProfile;
  compact?: boolean;
  onExpand?: () => void;
}

const SCOPES: Array<{ id: LeaderboardScope; label: string }> = [
  { id: 'world', label: 'World' },
  { id: 'continent', label: 'Continent' },
  { id: 'country', label: 'Country' },
];

export function LeaderboardCard({ profile, compact = false, onExpand }: LeaderboardCardProps) {
  const userCountry = getCountryByCode(profile.countryCode);
  const [metric, setMetric] = useState<LeaderboardMetric>('elo');
  const [scope, setScope] = useState<LeaderboardScope>('world');
  const [continent, setContinent] = useState<Continent>(userCountry.continent);
  const [country, setCountry] = useState(userCountry.code);

  const rows = useMemo(() => {
    const filter = scope === 'continent' ? continent : scope === 'country' ? country : undefined;
    return getFilteredLeaderboard(profile, scope, metric, filter);
  }, [profile, scope, metric, continent, country]);

  const userIdx = rows.findIndex((r) => r.isCurrentUser);
  const userRow = userIdx >= 0 ? rows[userIdx] : null;
  const rivalAbove = userIdx > 0 ? rows[userIdx - 1] : null;

  const visible = useMemo(() => {
    if (!compact) return rows;
    const top = rows.slice(0, 5);
    return userIdx >= 5 ? [...top, rows[userIdx]] : top;
  }, [compact, rows, userIdx]);

  const podium = rows.length >= 3 ? [rows[1], rows[0], rows[2]] : [];

  const selectCls =
    'h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 outline-none focus:border-accent dark:border-white/10 dark:bg-[#262522] dark:text-[#F5F2EB]';

  return (
    <div className="space-y-6">
      {/* Stepped 3D Championship Pedestal Podium */}
      {podium.length === 3 && (
        <div className="grid grid-cols-3 items-end gap-3 pt-2 sm:gap-5">
          {podium.map((player, pIdx) => {
            const actualRank = pIdx === 1 ? 1 : pIdx === 0 ? 2 : 3;
            const c = getCountryByCode(player.countryCode);
            const isFirst = actualRank === 1;
            const isSecond = actualRank === 2;

            const pedestalStyle = isFirst
              ? 'border-2 border-amber-300 bg-gradient-to-b from-[#FFFBEB] via-white to-[#FEF3C7]/60 pt-7 pb-6 shadow-[0_8px_0_#FCD34D,0_24px_50px_-12px_rgba(245,158,11,0.28)] dark:border-[#EBA87B]/45 dark:from-[#2B241D] dark:via-[#22201D] dark:to-[#1C1B18] dark:shadow-[0_7px_0_#5C3E28,0_24px_48px_-12px_rgba(0,0,0,0.75)]'
              : isSecond
                ? 'border-2 border-slate-200 bg-gradient-to-b from-white to-slate-50 pt-5 pb-4 shadow-[0_6px_0_#CBD5E1,0_18px_36px_-12px_rgba(15,23,42,0.1)] dark:border-white/12 dark:from-[#262522] dark:to-[#1D1C1A] dark:shadow-[0_6px_0_#11100F,0_18px_36px_-12px_rgba(0,0,0,0.65)]'
                : 'border-2 border-orange-200 bg-gradient-to-b from-[#FFF7ED] to-white pt-5 pb-4 shadow-[0_6px_0_#FDBA74,0_18px_36px_-12px_rgba(234,88,12,0.14)] dark:border-[#C88A62]/35 dark:from-[#27201B] dark:to-[#1D1C1A] dark:shadow-[0_6px_0_#4A2C1B,0_18px_36px_-12px_rgba(0,0,0,0.65)]';

            return (
              <motion.div
                key={player.id}
                initial={{ opacity: 0, y: 18 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                whileHover={{ y: -4 }}
                transition={{ delay: pIdx * 0.08, duration: 0.35 }}
                className={`relative flex flex-col items-center rounded-3xl px-3 text-center ${pedestalStyle}`}
              >
                <div
                  className={`-mt-10 mb-2 flex h-9 w-9 items-center justify-center rounded-2xl border-2 border-white shadow-md dark:border-[#1E1D1B] ${
                    isFirst
                      ? 'bg-gradient-to-b from-amber-300 to-amber-500 text-amber-950 dark:from-[#F5DFC9] dark:to-[#EBA87B] dark:text-[#1C120B]'
                      : isSecond
                        ? 'bg-gradient-to-b from-slate-200 to-slate-400 text-slate-900'
                        : 'bg-gradient-to-b from-orange-200 to-orange-400 text-orange-950'
                  }`}
                >
                  {isFirst ? (
                    <Crown className="h-4 w-4" />
                  ) : isSecond ? (
                    <Trophy className="h-4 w-4" />
                  ) : (
                    <Medal className="h-4 w-4" />
                  )}
                </div>

                <span className="text-2xl leading-none sm:text-3xl">{c.flag}</span>
                <span className="mt-2 max-w-full truncate text-xs font-extrabold text-ink sm:text-base">
                  {player.username}
                </span>

                <span
                  className={`mt-1 font-mono text-xs font-extrabold tabular-nums sm:text-sm ${
                    isFirst ? 'text-amber-600 dark:text-[#EBA87B]' : 'text-ink-2'
                  }`}
                >
                  {metric === 'elo'
                    ? `${player.elo} pts`
                    : player.soloBestMs !== null
                      ? formatMs(player.soloBestMs)
                      : '—'}
                </span>

                <div className="mt-2 flex items-center gap-1.5">
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-extrabold ${
                      isFirst
                        ? 'bg-amber-400/90 text-amber-950 dark:bg-[#EBA87B] dark:text-[#1C120B]'
                        : isSecond
                          ? 'bg-slate-200 text-slate-700 dark:bg-white/10 dark:text-[#F5F2EB]'
                          : 'bg-orange-200/90 text-orange-950'
                    }`}
                  >
                    #{actualRank}
                  </span>
                  <span className="hidden font-mono text-[10px] font-semibold text-ink-3 sm:inline">
                    {player.wins}W
                  </span>
                </div>
              </motion.div>
            );
          })}
        </div>
      )}

      {/* Main Leaderboard Table */}
      <div className="card overflow-hidden rounded-3xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-white/8">
          <div className="grid grid-flow-col gap-1 rounded-xl border border-slate-200/80 bg-slate-100/90 p-1 dark:border-white/8 dark:bg-[#161513]">
            {(['elo', 'solo'] as LeaderboardMetric[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMetric(m)}
                className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  metric === m
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-[#2B2926] dark:text-[#F5F2EB]'
                    : 'text-ink-2 hover:text-ink'
                }`}
              >
                {m === 'elo' ? '1v1 Rating' : 'Solo Time'}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="grid grid-flow-col gap-1 rounded-xl border border-slate-200/80 bg-slate-100/90 p-1 dark:border-white/8 dark:bg-[#161513]">
              {SCOPES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    setScope(s.id);
                    if (s.id === 'continent') setContinent(userCountry.continent);
                    if (s.id === 'country') setCountry(userCountry.code);
                  }}
                  className={`cursor-pointer rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                    scope === s.id
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-[#2B2926] dark:text-[#F5F2EB]'
                      : 'text-ink-2 hover:text-ink'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
            {scope === 'continent' && (
              <select
                value={continent}
                onChange={(e) => setContinent(e.target.value as Continent)}
                className={selectCls}
              >
                {CONTINENTS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            )}
            {scope === 'country' && (
              <select
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className={selectCls}
              >
                {COUNTRIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.flag} {c.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {visible.length === 0 ? (
          <div className="px-5 py-12 text-center text-sm text-ink-3">
            No ranked players in this region yet.
          </div>
        ) : (
          <ul>
            {visible.map((row, idx) => {
              const c = getCountryByCode(row.countryCode);
              const rank = compact && row.isCurrentUser && userIdx >= 5 ? userIdx + 1 : idx + 1;
              const gap = compact && row.isCurrentUser && userIdx >= 5;
              const totalGames = row.wins + row.losses;
              const wr = totalGames > 0 ? Math.round((row.wins / totalGames) * 100) : 0;

              return (
                <li
                  key={row.id}
                  className={`flex items-center gap-3.5 px-5 py-3.5 transition ${
                    gap
                      ? 'border-t border-dashed border-slate-300 dark:border-white/15'
                      : idx > 0
                        ? 'border-t border-slate-100 dark:border-white/6'
                        : ''
                  } ${
                    row.isCurrentUser
                      ? 'bg-indigo-50/80 dark:bg-[#EBA87B]/12'
                      : 'hover:bg-slate-50/80 dark:hover:bg-white/[0.03]'
                  }`}
                >
                  <span
                    className={`w-7 font-mono text-sm tabular-nums ${
                      rank === 1
                        ? 'font-extrabold text-amber-600 dark:text-[#EBA87B]'
                        : rank <= 3
                          ? 'font-bold text-ink'
                          : 'font-semibold text-ink-3'
                    }`}
                  >
                    #{rank}
                  </span>
                  <span className="text-base leading-none" title={c.name}>
                    {c.flag}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-bold text-ink">{row.username}</span>
                      {row.isCurrentUser && (
                        <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-extrabold text-accent dark:bg-[#EBA87B]/22 dark:text-[#F5DFC9]">
                          YOU
                        </span>
                      )}
                    </div>
                    {!compact && (
                      <div className="font-mono text-[11px] text-ink-3">
                        {c.name} · {row.wins}W–{row.losses}L ({wr}%)
                      </div>
                    )}
                  </div>
                  <span className="hidden sm:block">
                    <TierBadge tier={getTierInfo(row.elo).tier.name} />
                  </span>
                  <span className="w-20 text-right font-mono text-sm font-extrabold tabular-nums text-ink">
                    {metric === 'elo'
                      ? row.elo
                      : row.soloBestMs !== null
                        ? formatMs(row.soloBestMs)
                        : '—'}
                  </span>
                </li>
              );
            })}
          </ul>
        )}

        {/* Pinned Current Player Standing Bar (in Full Rankings View) */}
        {!compact && userRow && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 bg-slate-50/90 px-5 py-3 text-xs dark:border-white/8 dark:bg-[#171614]">
            <span className="font-bold text-ink">
              Your Standing:{' '}
              <span className="font-mono text-accent">#{userIdx + 1}</span> of {rows.length} in{' '}
              {scope === 'world' ? 'World' : scope === 'continent' ? continent : getCountryByCode(country).name}
            </span>
            {metric === 'elo' && rivalAbove && (
              <span className="font-mono font-semibold text-ink-2">
                {Math.max(1, rivalAbove.elo - userRow.elo + 1)} pts to overtake #{userIdx}{' '}
                {rivalAbove.username}
              </span>
            )}
          </div>
        )}

        {compact && onExpand && (
          <button
            type="button"
            onClick={onExpand}
            className="flex w-full cursor-pointer items-center justify-center border-t border-slate-200/80 py-3.5 text-sm font-bold text-accent transition hover:bg-indigo-50/60 dark:border-white/8 dark:hover:bg-white/[0.03]"
          >
            See full rankings →
          </button>
        )}
      </div>
    </div>
  );
}
