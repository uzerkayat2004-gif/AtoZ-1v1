import { useCallback, useEffect, useState } from 'react';
import { detectDefaultCountryCode } from '@/shared/countries';
import type {
  AudioProfile,
  GameSettings,
  KeyLayoutMode,
  MatchSummary,
  PlayerProfile,
  ThemeMode,
} from '@/shared/types';

const STORAGE_KEYS = {
  profile: 'atoz1v1_profile_v1',
  history: 'atoz1v1_history_v1',
  audio: 'atoz1v1_audio_v1',
  layout: 'atoz1v1_layout_v2',
  theme: 'atoz1v1_theme_v1',
  botsBeaten: 'atoz1v1_bots_beaten_v1',
  settings: 'atoz1v1_settings_v1',
} as const;

const DEFAULT_SETTINGS: GameSettings = {
  showAmbientBg: true,
  showRivalGhost: true,
  keyUpSound: true,
  showLiveStats: true,
};

function createDefaultProfile(): PlayerProfile {
  const randomTag = Math.floor(100 + Math.random() * 899);
  return {
    id: `guest-${Date.now().toString(36)}-${randomTag}`,
    username: `Duelist_${randomTag}`,
    countryCode: detectDefaultCountryCode(),
    elo: 1000,
    wins: 0,
    losses: 0,
    matchesPlayed: 0,
    winStreak: 0,
    bestWinStreak: 0,
    soloBestMs: null,
    createdAt: Date.now(),
  };
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function usePlayerProfile() {
  const [profile, setProfile] = useState<PlayerProfile>(() =>
    readJson<PlayerProfile>(STORAGE_KEYS.profile, createDefaultProfile())
  );
  const [history, setHistory] = useState<MatchSummary[]>(() =>
    readJson<MatchSummary[]>(STORAGE_KEYS.history, [])
  );
  const [audioProfile, setAudioProfile] = useState<AudioProfile>(() =>
    readJson<AudioProfile>(STORAGE_KEYS.audio, 'thock')
  );
  const [keyLayout, setKeyLayout] = useState<KeyLayoutMode>(() =>
    readJson<KeyLayoutMode>(STORAGE_KEYS.layout, 'qwerty-3d')
  );
  const [theme, setTheme] = useState<ThemeMode>(() =>
    readJson<ThemeMode>(STORAGE_KEYS.theme, 'light')
  );
  const [defeatedBots, setDefeatedBots] = useState<string[]>(() =>
    readJson<string[]>(STORAGE_KEYS.botsBeaten, [])
  );
  const [settings, setSettings] = useState<GameSettings>(() => ({
    ...DEFAULT_SETTINGS,
    ...readJson<Partial<GameSettings>>(STORAGE_KEYS.settings, {}),
  }));

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.profile, JSON.stringify(profile));
    } catch {
      // ignore
    }
  }, [profile]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(history));
    } catch {
      // ignore
    }
  }, [history]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.audio, JSON.stringify(audioProfile));
    } catch {
      // ignore
    }
  }, [audioProfile]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.layout, JSON.stringify(keyLayout));
    } catch {
      // ignore
    }
  }, [keyLayout]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.botsBeaten, JSON.stringify(defeatedBots));
    } catch {
      // ignore
    }
  }, [defeatedBots]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#141312' : '#F5F7FF');
    }
    try {
      localStorage.setItem(STORAGE_KEYS.theme, JSON.stringify(theme));
    } catch {
      // ignore
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  const updateSetting = useCallback(
    <K extends keyof GameSettings>(key: K, value: GameSettings[K]) => {
      setSettings((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

  const updateIdentity = useCallback((username: string, countryCode: string) => {
    const trimmed = username.trim().slice(0, 18) || 'Duelist';
    setProfile((prev) => ({
      ...prev,
      username: trimmed,
      countryCode: countryCode.toUpperCase(),
    }));
  }, []);

  const recordSoloRecord = useCallback((timeMs: number): boolean => {
    let isNewBest = false;
    setProfile((prev) => {
      if (prev.soloBestMs === null || timeMs < prev.soloBestMs) {
        isNewBest = true;
        return { ...prev, soloBestMs: Math.round(timeMs) };
      }
      return prev;
    });
    return isNewBest;
  }, []);

  const recordMatch = useCallback((summary: MatchSummary) => {
    setProfile((prev) => {
      const nextStreak = summary.won ? prev.winStreak + 1 : 0;
      const shouldUpdateSolo =
        summary.sequenceMode === 'classic' &&
        summary.bestSplitMs > 0 &&
        (prev.soloBestMs === null || summary.bestSplitMs < prev.soloBestMs);

      return {
        ...prev,
        elo: summary.eloAfter,
        wins: prev.wins + (summary.won ? 1 : 0),
        losses: prev.losses + (summary.won ? 0 : 1),
        matchesPlayed: prev.matchesPlayed + 1,
        winStreak: nextStreak,
        bestWinStreak: Math.max(prev.bestWinStreak, nextStreak),
        soloBestMs: shouldUpdateSolo ? Math.round(summary.bestSplitMs) : prev.soloBestMs,
      };
    });
    if (summary.won && summary.botId) {
      setDefeatedBots((prev) =>
        prev.includes(summary.botId!) ? prev : [...prev, summary.botId!]
      );
    }
    setHistory((prev) => [summary, ...prev].slice(0, 25));
  }, []);

  const resetCareerStats = useCallback(() => {
    setProfile((prev) => ({
      ...prev,
      elo: 1000,
      wins: 0,
      losses: 0,
      matchesPlayed: 0,
      winStreak: 0,
      bestWinStreak: 0,
      soloBestMs: null,
    }));
    setHistory([]);
    setDefeatedBots([]);
  }, []);

  return {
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
    setTheme,
    toggleTheme,
    updateIdentity,
    recordSoloRecord,
    recordMatch,
    resetCareerStats,
  };
}
