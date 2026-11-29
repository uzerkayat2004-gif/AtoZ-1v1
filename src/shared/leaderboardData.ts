import { getCountryByCode } from './countries';
import type { Continent, LeaderboardEntry, PlayerProfile } from './types';

export const SEEDED_LEADERBOARD: LeaderboardEntry[] = [
  { id: 'p-1', username: 'KR_Viper', countryCode: 'KR', elo: 2045, wins: 312, losses: 38, soloBestMs: 3284 },
  { id: 'p-2', username: 'DE_Kestrel', countryCode: 'DE', elo: 1988, wins: 284, losses: 46, soloBestMs: 3341 },
  { id: 'p-3', username: 'US_Phantom', countryCode: 'US', elo: 1942, wins: 245, losses: 41, soloBestMs: 3412 },
  { id: 'p-4', username: 'JP_Kaze', countryCode: 'JP', elo: 1915, wins: 229, losses: 44, soloBestMs: 3458 },
  { id: 'p-5', username: 'IN_Aarav26', countryCode: 'IN', elo: 1876, wins: 211, losses: 49, soloBestMs: 3495 },
  { id: 'p-6', username: 'SE_Nordic', countryCode: 'SE', elo: 1834, wins: 196, losses: 52, soloBestMs: 3560 },
  { id: 'p-7', username: 'BR_Fury', countryCode: 'BR', elo: 1795, wins: 182, losses: 55, soloBestMs: 3610 },
  { id: 'p-8', username: 'GB_Sterling', countryCode: 'GB', elo: 1762, wins: 171, losses: 48, soloBestMs: 3684 },
  { id: 'p-9', username: 'SG_Nova', countryCode: 'SG', elo: 1730, wins: 164, losses: 50, soloBestMs: 3721 },
  { id: 'p-10', username: 'CA_MapleKey', countryCode: 'CA', elo: 1692, wins: 158, losses: 57, soloBestMs: 3788 },
  { id: 'p-11', username: 'AU_Outback', countryCode: 'AU', elo: 1658, wins: 149, losses: 51, soloBestMs: 3845 },
  { id: 'p-12', username: 'IN_RohanX', countryCode: 'IN', elo: 1624, wins: 141, losses: 49, soloBestMs: 3892 },
  { id: 'p-13', username: 'PL_Krakow', countryCode: 'PL', elo: 1589, wins: 133, losses: 53, soloBestMs: 3930 },
  { id: 'p-14', username: 'FR_Lumen', countryCode: 'FR', elo: 1554, wins: 127, losses: 48, soloBestMs: 3974 },
  { id: 'p-15', username: 'ID_Garuda', countryCode: 'ID', elo: 1518, wins: 121, losses: 54, soloBestMs: 4018 },
  { id: 'p-16', username: 'PH_ManilaFast', countryCode: 'PH', elo: 1482, wins: 115, losses: 50, soloBestMs: 4072 },
  { id: 'p-17', username: 'NL_Drift', countryCode: 'NL', elo: 1448, wins: 108, losses: 47, soloBestMs: 4135 },
  { id: 'p-18', username: 'ZA_CapeBlitz', countryCode: 'ZA', elo: 1412, wins: 101, losses: 46, soloBestMs: 4190 },
  { id: 'p-19', username: 'TR_Bosphorus', countryCode: 'TR', elo: 1384, wins: 96, losses: 44, soloBestMs: 4265 },
  { id: 'p-20', username: 'MX_Aztec', countryCode: 'MX', elo: 1349, wins: 91, losses: 45, soloBestMs: 4320 },
  { id: 'p-21', username: 'IN_ZoyaKeys', countryCode: 'IN', elo: 1318, wins: 85, losses: 42, soloBestMs: 4388 },
  { id: 'p-22', username: 'AR_TangoType', countryCode: 'AR', elo: 1284, wins: 79, losses: 41, soloBestMs: 4460 },
  { id: 'p-23', username: 'US_Keycap', countryCode: 'US', elo: 1245, wins: 74, losses: 40, soloBestMs: 4512 },
  { id: 'p-24', username: 'NG_LagosPro', countryCode: 'NG', elo: 1210, wins: 68, losses: 38, soloBestMs: 4595 },
  { id: 'p-25', username: 'VN_Saigon', countryCode: 'VN', elo: 1178, wins: 63, losses: 36, soloBestMs: 4680 },
  { id: 'p-26', username: 'NZ_KiwiSnap', countryCode: 'NZ', elo: 1142, wins: 58, losses: 34, soloBestMs: 4774 },
  { id: 'p-27', username: 'AE_DesertFox', countryCode: 'AE', elo: 1110, wins: 52, losses: 33, soloBestMs: 4860 },
  { id: 'p-28', username: 'PK_LahoreKey', countryCode: 'PK', elo: 1076, wins: 47, losses: 31, soloBestMs: 4950 },
  { id: 'p-29', username: 'ES_Madrid26', countryCode: 'ES', elo: 1044, wins: 43, losses: 29, soloBestMs: 5080 },
  { id: 'p-30', username: 'EG_NileStrike', countryCode: 'EG', elo: 985, wins: 36, losses: 27, soloBestMs: 5290 },
  { id: 'p-31', username: 'TH_Bangkok', countryCode: 'TH', elo: 948, wins: 31, losses: 25, soloBestMs: 5490 },
  { id: 'p-32', username: 'BD_DhakaSpark', countryCode: 'BD', elo: 912, wins: 27, losses: 23, soloBestMs: 5720 },
  { id: 'p-33', username: 'CL_Andes', countryCode: 'CL', elo: 865, wins: 21, losses: 22, soloBestMs: 6040 },
  { id: 'p-34', username: 'KE_Nairobi', countryCode: 'KE', elo: 825, wins: 16, losses: 21, soloBestMs: 6380 },
];

export type LeaderboardScope = 'world' | 'continent' | 'country';
export type LeaderboardMetric = 'elo' | 'solo';

export function buildMergedRoster(profile: PlayerProfile): LeaderboardEntry[] {
  const userEntry: LeaderboardEntry = {
    id: profile.id,
    username: profile.username,
    countryCode: profile.countryCode,
    elo: profile.elo,
    wins: profile.wins,
    losses: profile.losses,
    soloBestMs: profile.soloBestMs,
    isCurrentUser: true,
  };
  return [...SEEDED_LEADERBOARD, userEntry];
}

export function getFilteredLeaderboard(
  profile: PlayerProfile,
  scope: LeaderboardScope,
  metric: LeaderboardMetric,
  filterValue?: string
): LeaderboardEntry[] {
  const roster = buildMergedRoster(profile);
  const userCountry = getCountryByCode(profile.countryCode);

  const filtered = roster.filter((entry) => {
    if (scope === 'world') return true;
    const country = getCountryByCode(entry.countryCode);
    if (scope === 'continent') {
      const targetContinent = (filterValue as Continent) || userCountry.continent;
      return country.continent === targetContinent;
    }
    const targetCode = filterValue || userCountry.code;
    return country.code === targetCode;
  });

  if (metric === 'solo') {
    return filtered
      .filter((e) => e.soloBestMs !== null)
      .sort((a, b) => (a.soloBestMs ?? 999999) - (b.soloBestMs ?? 999999));
  }

  return filtered.sort((a, b) => {
    if (b.elo !== a.elo) return b.elo - a.elo;
    return b.wins - a.wins;
  });
}

export interface GeoRanks {
  worldRank: number;
  worldTotal: number;
  continentRank: number;
  continentTotal: number;
  continentName: Continent;
  countryRank: number;
  countryTotal: number;
  countryName: string;
  countryFlag: string;
}

export function getPlayerGeoRanks(profile: PlayerProfile): GeoRanks {
  const userCountry = getCountryByCode(profile.countryCode);
  const world = getFilteredLeaderboard(profile, 'world', 'elo');
  const continent = getFilteredLeaderboard(profile, 'continent', 'elo', userCountry.continent);
  const country = getFilteredLeaderboard(profile, 'country', 'elo', userCountry.code);

  return {
    worldRank: world.findIndex((e) => e.isCurrentUser) + 1,
    worldTotal: world.length,
    continentRank: continent.findIndex((e) => e.isCurrentUser) + 1,
    continentTotal: continent.length,
    continentName: userCountry.continent,
    countryRank: country.findIndex((e) => e.isCurrentUser) + 1,
    countryTotal: country.length,
    countryName: userCountry.name,
    countryFlag: userCountry.flag,
  };
}
