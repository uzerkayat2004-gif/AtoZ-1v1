import { ArrowLeft, Crown, RefreshCw, Trophy } from 'lucide-react';
import { getTierInfo } from '../../shared/elo';
import type { BoardTabId, LeaderboardResponse, LeaderboardRow } from '../../shared/types';
import { AvatarBadge } from './AvatarBadge';
import { TierBadge } from './TierBadge';

type BoardsViewProps = {
  boards: Record<BoardTabId, LeaderboardResponse>;
  activeTab: BoardTabId;
  onSelectTab: (tab: BoardTabId) => void;
  onRefresh?: (() => void) | undefined;
  refreshing?: boolean | undefined;
  onBack?: (() => void) | undefined;
  archiveDateLabel?: string | undefined;
  onPlayToday?: (() => void) | undefined;
};

const TABS: Array<{ id: BoardTabId; label: string }> = [
  { id: 'today-solo', label: "Today's Solo" },
  { id: 'today-1v1', label: "Today's 1v1" },
  { id: 'wins-today', label: 'Wins Today' },
  { id: 'wins-month', label: 'Wins Month' },
  { id: 'ranked', label: 'Ranked' },
  { id: 'sprint', label: 'Sprint PBs' },
];

function rowAccent(rank: number, isCurrentUser: boolean): string {
  if (rank === 1) {
    return 'border-amber-300/80 bg-amber-50/75 dark:border-amber-400/35 dark:bg-amber-500/12';
  }
  if (rank === 2) {
    return 'border-slate-300/90 bg-slate-100/75 dark:border-slate-400/30 dark:bg-slate-400/10';
  }
  if (rank === 3) {
    return 'border-orange-300/80 bg-orange-50/70 dark:border-orange-400/30 dark:bg-orange-500/10';
  }
  if (isCurrentUser) {
    return 'border-accent/40 bg-indigo-50/60 dark:border-[#EBA87B]/40 dark:bg-[#EBA87B]/10';
  }
  return 'border-transparent bg-white/60 dark:bg-[#22201D]';
}

function RankNumeral({ rank }: { rank: number }) {
  if (rank === 1) {
    return (
      <span className="inline-flex h-6 w-7 items-center justify-center rounded-md bg-amber-400/25 font-mono text-xs font-extrabold text-amber-700 dark:text-amber-300">
        #1
      </span>
    );
  }
  if (rank === 2) {
    return (
      <span className="inline-flex h-6 w-7 items-center justify-center rounded-md bg-slate-300/40 font-mono text-xs font-extrabold text-slate-700 dark:bg-slate-400/20 dark:text-slate-200">
        #2
      </span>
    );
  }
  if (rank === 3) {
    return (
      <span className="inline-flex h-6 w-7 items-center justify-center rounded-md bg-orange-400/25 font-mono text-xs font-extrabold text-orange-700 dark:text-orange-300">
        #3
      </span>
    );
  }
  return (
    <span className="inline-flex w-7 items-center justify-center font-mono text-xs font-bold text-ink-3">
      #{rank}
    </span>
  );
}

function BoardRowItem({ row }: { row: LeaderboardRow }) {
  const tier = getTierInfo(row.rating).tier.name;
  return (
    <div
      className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-sm transition ${rowAccent(
        row.rank,
        row.isCurrentUser
      )}`}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <RankNumeral rank={row.rank} />
        {row.rank === 1 && <Crown className="h-3.5 w-3.5 shrink-0 text-amber-500" />}
        <AvatarBadge username={row.username} snoovatarUrl={row.snoovatarUrl} size="xs" />
        {row.isCurrentUser && (
          <span className="shrink-0 rounded-full bg-accent/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-accent">
            YOU
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <span className="hidden sm:inline-flex">
          <TierBadge tier={tier} size="xs" showLabel={false} />
        </span>
        <span className="font-mono text-xs font-extrabold text-ink sm:text-sm">
          {row.displayValue}
        </span>
      </div>
    </div>
  );
}

export function BoardsView({
  boards,
  activeTab,
  onSelectTab,
  onRefresh,
  refreshing = false,
  onBack,
  archiveDateLabel,
  onPlayToday,
}: BoardsViewProps) {
  const currentBoard = boards[activeTab];
  const pinnedOutsideTop =
    currentBoard.currentUserRow &&
    !currentBoard.rows.some((r) => r.userId === currentBoard.currentUserRow?.userId)
      ? currentBoard.currentUserRow
      : null;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-3 py-3 sm:px-5 sm:py-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="btn btn-ghost btn-sm px-2"
              aria-label="Back to home"
            >
              <ArrowLeft className="h-4 w-4" />
              Back
            </button>
          )}
          <div className="flex items-center gap-2">
            <Trophy className="h-4 w-4 text-accent" />
            <h1 className="text-lg font-extrabold tracking-tight text-ink sm:text-xl">
              {archiveDateLabel ? `Final Boards · ${archiveDateLabel}` : 'Global Leaderboards'}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              className="btn btn-ghost btn-sm"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          )}
          {onPlayToday && (
            <button type="button" onClick={onPlayToday} className="btn btn-primary btn-sm">
              Play today&apos;s challenge
            </button>
          )}
        </div>
      </div>

      {/* Scrollable tab strip */}
      <div className="flex gap-1 overflow-x-auto rounded-2xl border border-line bg-white/70 p-1 dark:bg-[#1A1917]">
        {TABS.map((t) => {
          const active = t.id === activeTab;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => onSelectTab(t.id)}
              className={`shrink-0 cursor-pointer rounded-xl px-2.5 py-1.5 text-xs font-bold transition sm:px-3 ${
                active
                  ? 'bg-accent text-[var(--color-accent-ink)] shadow-2xs'
                  : 'text-ink-2 hover:text-ink'
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Board body */}
      <div className="glass-bezel">
        <div className="glass-chamber space-y-2 p-2.5 sm:p-3.5">
          <div className="flex items-center justify-between px-1 text-[11px] font-semibold text-ink-3">
            <span>
              {currentBoard.totalPlayers} {currentBoard.totalPlayers === 1 ? 'player' : 'players'} ranked
            </span>
            <span>Top 100 · {currentBoard.dayKey} UTC</span>
          </div>

          {currentBoard.rows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line py-10 text-center text-sm font-medium text-ink-2">
              No verified runs recorded here yet. Set the first mark!
            </div>
          ) : (
            <div className="max-h-[360px] space-y-1.5 overflow-y-auto pr-0.5 sm:max-h-[420px]">
              {currentBoard.rows.map((row) => (
                <BoardRowItem key={`${activeTab}-${row.userId}`} row={row} />
              ))}
            </div>
          )}

          {currentBoard.currentUserRow && (
            <div className="border-t border-line pt-2">
              <div className="mb-1 px-1 font-mono text-[10px] font-bold uppercase tracking-wider text-accent">
                {pinnedOutsideTop ? 'Your Rank (Pinned)' : 'Your Position'}
              </div>
              <BoardRowItem row={currentBoard.currentUserRow} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
