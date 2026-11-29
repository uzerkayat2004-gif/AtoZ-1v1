import { useEffect, useMemo, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import { COUNTRIES, getCountryByCode } from '@/shared/countries';
import { getTierInfo } from '@/shared/elo';
import { getPlayerGeoRanks } from '@/shared/leaderboardData';
import type { MatchSummary, PlayerProfile } from '@/shared/types';
import { formatMs } from '@/client/engine/typingEngine';
import { TierBadge } from './TierBadge';

interface ProfileModalProps {
  open: boolean;
  onClose: () => void;
  profile: PlayerProfile;
  history: MatchSummary[];
  onSaveIdentity: (username: string, countryCode: string) => void;
}

export function ProfileModal({ open, onClose, profile, history, onSaveIdentity }: ProfileModalProps) {
  const [username, setUsername] = useState(profile.username);
  const [countryCode, setCountryCode] = useState(profile.countryCode);
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (open) {
      setUsername(profile.username);
      setCountryCode(profile.countryCode);
      setSearch('');
    }
  }, [open, profile.username, profile.countryCode]);

  const countries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? COUNTRIES.filter((c) => c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q)) : COUNTRIES;
  }, [search]);

  if (!open) return null;

  const tier = getTierInfo(profile.elo);
  const ranks = getPlayerGeoRanks(profile);
  const inputCls =
    'subtile h-11 w-full rounded-xl px-3.5 text-sm font-medium text-ink outline-none transition focus:border-accent';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onMouseDown={onClose}
    >
      <div className="card w-full max-w-md rounded-3xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 pt-6">
          <h2 className="text-lg font-bold text-ink">Your profile</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="cursor-pointer rounded-lg p-1.5 text-ink-3 transition hover:bg-white/10 hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="subtile mx-6 mt-5 grid grid-cols-3 rounded-2xl py-4 text-center">
          <div>
            <div className="font-mono text-lg font-bold text-ink">{profile.elo}</div>
            <div className="mt-1 flex justify-center">
              <TierBadge tier={tier.tier.name} labelOverride={tier.label} />
            </div>
          </div>
          <div className="border-x border-slate-200/80 dark:border-white/10">
            <div className="font-mono text-lg font-bold text-ink">
              {profile.wins}–{profile.losses}
            </div>
            <div className="mt-1.5 text-xs font-medium text-ink-2">World #{ranks.worldRank}</div>
          </div>
          <div>
            <div className="font-mono text-lg font-bold text-ink">
              {profile.soloBestMs ? formatMs(profile.soloBestMs) : '—'}
            </div>
            <div className="mt-1.5 text-xs font-medium text-ink-2">Solo best</div>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSaveIdentity(username, countryCode);
            onClose();
          }}
          className="space-y-5 p-6"
        >
          <label className="block space-y-2">
            <span className="text-sm font-semibold text-ink-2">Username</span>
            <input
              type="text"
              maxLength={18}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className={inputCls}
            />
          </label>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-ink-2">Country</span>
              <span className="text-sm font-medium text-ink">
                {getCountryByCode(countryCode).flag} {getCountryByCode(countryCode).name}
              </span>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search countries"
                className={`${inputCls} pl-10`}
              />
            </div>
            <div className="subtile max-h-40 overflow-y-auto rounded-xl p-1">
              {countries.map((c) => (
                <button
                  key={c.code}
                  type="button"
                  onClick={() => setCountryCode(c.code)}
                  className={`flex w-full cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition ${
                    c.code === countryCode
                      ? 'bg-accent/15 font-semibold text-accent'
                      : 'text-ink-2 hover:bg-black/[0.03] hover:text-ink dark:hover:bg-white/6'
                  }`}
                >
                  <span>
                    {c.flag} &nbsp;{c.name}
                  </span>
                  {c.code === countryCode && <Check className="h-4 w-4 text-accent" />}
                </button>
              ))}
            </div>
          </div>

          {history.length > 0 && (
            <div className="space-y-2">
              <span className="text-sm font-semibold text-ink-2">Recent matches</span>
              <ul className="subtile divide-y divide-slate-200/80 rounded-xl dark:divide-white/8">
                {history.slice(0, 3).map((m) => (
                  <li key={m.id} className="flex items-center justify-between px-3.5 py-2.5 text-sm">
                    <span className="text-ink-2">
                      <span className={m.won ? 'font-bold text-win' : 'font-bold text-danger'}>
                        {m.won ? 'Won' : 'Lost'}
                      </span>{' '}
                      vs {m.opponentName}
                    </span>
                    <span className="font-mono text-xs font-semibold text-ink-3">
                      {m.eloDelta >= 0 ? `+${m.eloDelta}` : m.eloDelta}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={onClose} className="btn btn-ghost">
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              Save
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
