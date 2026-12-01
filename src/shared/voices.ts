import { getDayNumber } from './calendar';
import type { DuelDailyKind, SoloDailyKind, TwistId } from './types';

export type VoiceCharacterId =
  | 'kai'
  | 'vex'
  | 'rex'
  | 'jade'
  | 'koa'
  | 'sunny'
  | 'aura9'
  | 'gremlin';

export type DailyAnnouncerId = 'kai' | 'vex' | 'rex' | 'jade' | 'koa' | 'sunny';

export type ExplainerChallengeKind = 'solo' | '1v1' | 'twist' | 'troll' | 'cup';

export type VoiceCharacterSpec = {
  id: VoiceCharacterId;
  name: string;
  gender: 'male' | 'female';
  archetype: string;
  role: 'daily-announcer' | 'boss' | 'gremlin';
  model: string;
  tagline: string;
};

export const VOICE_CHARACTERS: readonly VoiceCharacterSpec[] = [
  {
    id: 'kai',
    name: 'Kai',
    gender: 'male',
    archetype: 'Hype Streamer',
    role: 'daily-announcer',
    model: 'flux-cole-en',
    tagline: 'Chat, clip that! Pure high-voltage esports hype.',
  },
  {
    id: 'vex',
    name: 'Vex',
    gender: 'female',
    archetype: 'Sarcastic Gamer Girl',
    role: 'daily-announcer',
    model: 'flux-brooke-en',
    tagline: 'Deadpan wit and ruthless playful roasts.',
  },
  {
    id: 'rex',
    name: 'Rex',
    gender: 'male',
    archetype: 'Dramatic Movie-Trailer Guy',
    role: 'daily-announcer',
    model: 'flux-cliff-en',
    tagline: 'In a world of 26 letters, every typo is cinema.',
  },
  {
    id: 'jade',
    name: 'Jade',
    gender: 'female',
    archetype: 'Salty Sore Loser',
    role: 'daily-announcer',
    model: 'flux-maeve-en',
    tagline: 'Always convinced the keyboard is rigged.',
  },
  {
    id: 'koa',
    name: 'Koa',
    gender: 'male',
    archetype: 'Chill Surfer',
    role: 'daily-announcer',
    model: 'flux-drew-en',
    tagline: 'Laid-back coastal vibes, zero stress, big stoke.',
  },
  {
    id: 'sunny',
    name: 'Sunny',
    gender: 'female',
    archetype: 'Wholesome Cheerleader',
    role: 'daily-announcer',
    model: 'flux-meghan-en',
    tagline: 'Your #1 hype squad captain on every single run.',
  },
  {
    id: 'aura9',
    name: 'AURA-9',
    gender: 'female',
    archetype: 'Robot Bot-Voice',
    role: 'boss',
    model: 'flux-brittany-en',
    tagline: 'Smug synthetic mainframe running the Daily Bosses.',
  },
  {
    id: 'gremlin',
    name: 'The Gremlin',
    gender: 'male',
    archetype: 'Chaos Trickster',
    role: 'gremlin',
    model: 'flux-wade-en',
    tagline: 'Master of Daily Troll pranks and keyboard chaos.',
  },
] as const;

/**
 * Alternates Male / Female every day so players hear one distinct announcer per day.
 */
export const DAILY_ANNOUNCER_IDS: readonly DailyAnnouncerId[] = [
  'kai',
  'vex',
  'rex',
  'jade',
  'koa',
  'sunny',
] as const;

export function getVoiceCharacterById(id: VoiceCharacterId): VoiceCharacterSpec {
  return VOICE_CHARACTERS.find((c) => c.id === id) ?? VOICE_CHARACTERS[0]!;
}

export function getDailyAnnouncerForDay(dayKey: string): VoiceCharacterSpec {
  const dayNum = getDayNumber(dayKey);
  const idx =
    ((dayNum % DAILY_ANNOUNCER_IDS.length) + DAILY_ANNOUNCER_IDS.length) %
    DAILY_ANNOUNCER_IDS.length;
  const id = DAILY_ANNOUNCER_IDS[idx] ?? 'kai';
  return getVoiceCharacterById(id);
}

export type VoiceCategory =
  | 'taunt_start'
  | 'roast_solo_fail'
  | 'roast_lost_bot'
  | 'roast_lost_player'
  | 'roast_close_loss'
  | 'roast_sudden_death'
  | 'hype_win'
  | 'hype_pb'
  | 'hype_top5'
  | 'hype_rank1'
  | 'hype_streak'
  | 'rank_up'
  | 'rank_down'
  | 'boss_win'
  | 'boss_lose'
  | 'countdown_5'
  | 'countdown_4'
  | 'countdown_3'
  | 'countdown_2'
  | 'countdown_1'
  | 'countdown_go'
  | 'gremlin_intro'
  | 'gremlin_fake_go'
  | 'gremlin_rewind'
  | 'gremlin_detour'
  | 'gremlin_freeze'
  | 'gremlin_shuffle'
  | 'gremlin_upside_down'
  | 'gremlin_ghost_key'
  | 'gremlin_mirror'
  | 'gremlin_blackout_blink'
  | 'gremlin_key_swap'
  | 'gremlin_double_tap'
  | 'gremlin_invisible'
  | 'gremlin_decoy'
  | 'gremlin_fake_finish'
  | 'gremlin_shake'
  | 'gremlin_tiny_text'
  | 'gremlin_color_lie'
  | 'gremlin_slow_motion'
  | 'gremlin_win'
  | 'gremlin_lose'
  | 'cup_ceremony_winner'
  | 'cup_ceremony_close'
  | 'welcome_first_visit'
  | 'explain_solo_beat_the_clock'
  | 'explain_solo_classic_sprint'
  | 'explain_solo_every_other'
  | 'explain_solo_double_vowels'
  | 'explain_solo_no_mistakes'
  | 'explain_solo_blind_after_5'
  | 'explain_solo_speed_ladder'
  | 'explain_solo_random_letters'
  | 'explain_solo_reverse'
  | 'explain_solo_triple_run'
  | 'explain_duel_random_letters'
  | 'explain_duel_mirror'
  | 'explain_duel_sudden_death'
  | 'explain_duel_handicap'
  | 'explain_duel_first_to_3'
  | 'explain_duel_double_atoz'
  | 'explain_duel_reverse'
  | 'explain_duel_win_streak'
  | 'explain_duel_ranked'
  | 'explain_twist_reverse'
  | 'explain_twist_skip'
  | 'explain_twist_sudden_death'
  | 'explain_twist_vowel_free'
  | 'explain_twist_blackout'
  | 'explain_twist_mirror'
  | 'explain_twist_double_vowels'
  | 'explain_twist_blind_5'
  | 'explain_twist_shuffled_sprint'
  | 'explain_twist_half_reverse'
  | 'explain_troll_daily'
  | 'explain_cup_daily';

export function resolveSoloExplainerCategory(kind: SoloDailyKind): VoiceCategory {
  switch (kind) {
    case 'beat-the-clock':
      return 'explain_solo_beat_the_clock';
    case 'classic-sprint':
      return 'explain_solo_classic_sprint';
    case 'every-other':
      return 'explain_solo_every_other';
    case 'double-vowels':
      return 'explain_solo_double_vowels';
    case 'no-mistakes':
      return 'explain_solo_no_mistakes';
    case 'blind-after-5':
      return 'explain_solo_blind_after_5';
    case 'speed-ladder':
      return 'explain_solo_speed_ladder';
    case 'random-letters':
      return 'explain_solo_random_letters';
    case 'reverse':
      return 'explain_solo_reverse';
    case 'triple-run':
      return 'explain_solo_triple_run';
  }
}

export function resolveDuelExplainerCategory(kind: DuelDailyKind | 'ranked'): VoiceCategory {
  switch (kind) {
    case 'random-letters':
      return 'explain_duel_random_letters';
    case 'mirror-duel':
      return 'explain_duel_mirror';
    case 'sudden-death':
      return 'explain_duel_sudden_death';
    case 'handicap':
      return 'explain_duel_handicap';
    case 'relay':
    case 'double-atoz':
      return 'explain_duel_double_atoz';
    case 'first-to-3':
      return 'explain_duel_first_to_3';
    case 'reverse':
      return 'explain_duel_reverse';
    case 'win-streak':
      return 'explain_duel_win_streak';
    case 'ranked':
      return 'explain_duel_ranked';
  }
}

export function resolveTwistExplainerCategory(twistId: TwistId): VoiceCategory {
  switch (twistId) {
    case 'reverse':
      return 'explain_twist_reverse';
    case 'skip':
      return 'explain_twist_skip';
    case 'sudden-death':
      return 'explain_twist_sudden_death';
    case 'vowel-free':
      return 'explain_twist_vowel_free';
    case 'blackout':
      return 'explain_twist_blackout';
    case 'mirror':
      return 'explain_twist_mirror';
    case 'double-vowels':
      return 'explain_twist_double_vowels';
    case 'blind-5':
      return 'explain_twist_blind_5';
    case 'shuffled-sprint':
      return 'explain_twist_shuffled_sprint';
    case 'half-reverse':
      return 'explain_twist_half_reverse';
  }
}
