import type { BoardTabId, LeaderboardResponse, LeaderboardRow } from './types';

export const SPLASH_1V1_EMPTY_TEXT = 'No 1v1 winners yet. Be the first.';

export type Splash1v1TopEntry = {
  rank: 1 | 2 | 3;
  userId: string;
  username: string;
  snoovatarUrl: string | null;
  displayValue: string;
  isCurrentUser: boolean;
};

const BOT_USER_ID_PREFIXES = [
  'bot_',
  'bot-',
  'cup_bot',
  'cup-bot',
  'ghost_',
  'preview_',
  'fake_',
  'pacer_',
] as const;

const KNOWN_BOT_NAMES = new Set<string>([
  'vanguard',
  'pulse',
  'rook',
  'smartbot',
  'the gremlin',
  'cup pacer',
  'rook_brz',
  'pulse_slv',
  'vanguard_gld',
  'volt_plt',
  'kaze_dmd',
  'viper_mst',
  'apex_zero',
  'bot-bronze',
  'bot-silver',
  'bot-gold',
  'bot-platinum',
  'bot-diamond',
  'bot-master',
  'bot-gm',
]);

export function isBotOrFakeLeaderboardRow(
  row: Pick<LeaderboardRow, 'userId' | 'username'> & { isBot?: boolean | undefined }
): boolean {
  if (row.isBot) return true;
  const uid = (row.userId ?? '').trim().toLowerCase();
  const uname = (row.username ?? '').trim().toLowerCase();
  if (!uid || !uname) return true;

  if (BOT_USER_ID_PREFIXES.some((prefix) => uid.startsWith(prefix))) {
    return true;
  }
  if (KNOWN_BOT_NAMES.has(uid) || KNOWN_BOT_NAMES.has(uname)) {
    return true;
  }
  if (/^(bot|pacer)\s+/i.test(uname) || /^bot[-_]/i.test(uname)) {
    return true;
  }
  return false;
}

/**
 * Selects up to 3 real human 1v1 winners for the inline feed card.
 * Uses ONLY 1v1 boards (`today-1v1` best winning time, falling back to
 * `wins-today` human 1v1 wins if no Daily 1v1 board entries exist yet).
 * Never includes Solo, Twist, Troll, Challenges, fake preview players, or bots.
 */
export function selectToday1v1Top3(
  boards?: Partial<Record<BoardTabId, LeaderboardResponse>> | null
): Splash1v1TopEntry[] {
  if (!boards) return [];

  const filterRealRows = (rows: LeaderboardRow[] | undefined): Splash1v1TopEntry[] => {
    if (!Array.isArray(rows) || rows.length === 0) return [];
    const seen = new Set<string>();
    const real: Splash1v1TopEntry[] = [];
    for (const row of rows) {
      if (isBotOrFakeLeaderboardRow(row)) continue;
      if (typeof row.score !== 'number' || !Number.isFinite(row.score) || row.score <= 0) continue;
      const displayValue = (row.displayValue ?? '').trim();
      if (!displayValue) continue;
      const key = row.userId.trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      real.push({
        rank: (real.length + 1) as 1 | 2 | 3,
        userId: row.userId,
        username: row.username.trim(),
        snoovatarUrl: row.snoovatarUrl ?? null,
        displayValue,
        isCurrentUser: Boolean(row.isCurrentUser),
      });
      if (real.length >= 3) break;
    }
    return real;
  };

  const daily1v1 = filterRealRows(boards['today-1v1']?.rows);
  if (daily1v1.length > 0) return daily1v1;

  return filterRealRows(boards['wins-today']?.rows);
}
