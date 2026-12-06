import { getDayNumber } from './calendar';
import { getRuleById } from './rules';
import type { DuelDailyKind, SoloDailyKind, TwistId } from './types';

export type VoiceCharacterId =
  | 'kai'
  | 'vex'
  | 'rex'
  | 'jade'
  | 'koa'
  | 'sunny'
  | 'aura9'
  | 'gremlin'
  | 'friend';

export type DailyAnnouncerId = 'kai' | 'vex' | 'rex' | 'jade' | 'koa' | 'sunny';

export type ExplainerChallengeKind = 'solo' | '1v1' | 'twist' | 'troll' | 'cup' | 'custom';

export type VoiceCharacterSpec = {
  id: VoiceCharacterId;
  name: string;
  gender: 'male' | 'female';
  archetype: string;
  role: 'daily-announcer' | 'boss' | 'gremlin' | 'friend';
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
  {
    id: 'friend',
    name: 'Rival Voice',
    gender: 'male',
    archetype: 'Trash-Talking Friend',
    role: 'friend',
    model: 'flux-cole-en',
    tagline: 'Playful roasts and respect lines for Custom Challenges and Friend 1v1s.',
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
  | 'hype_tug_win'
  | 'roast_tug_lose'
  | 'hype_steal'
  | 'roast_steal'
  | 'friend_intro'
  | 'friend_win'
  | 'friend_respect'
  | 'welcome_first_visit'
  | 'explain_solo_beat_the_clock'
  | 'explain_solo_classic_sprint'
  | 'explain_solo_reverse'
  | 'explain_solo_every_other'
  | 'explain_solo_double_vowels'
  | 'explain_solo_no_mistakes'
  | 'explain_solo_blind_after_5'
  | 'explain_solo_random_letters'
  | 'explain_solo_speed_ladder'
  | 'explain_solo_triple_run'
  | 'explain_solo_alphabet_sandwich'
  | 'explain_solo_skip_two'
  | 'explain_solo_capitals_only'
  | 'explain_solo_typo_tax'
  | 'explain_solo_memory_flash'
  | 'explain_solo_countdown_sprint'
  | 'explain_duel_random_letters'
  | 'explain_duel_mirror'
  | 'explain_duel_sudden_death'
  | 'explain_duel_handicap'
  | 'explain_duel_relay'
  | 'explain_duel_first_to_3'
  | 'explain_duel_tug_of_war'
  | 'explain_duel_steal'
  | 'explain_duel_pressure'
  | 'explain_duel_bo7_mixed'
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
  | 'explain_cup_daily'
  | 'explain_custom_classic'
  | 'explain_custom_reverse'
  | 'explain_custom_skip'
  | 'explain_custom_vowel_free'
  | 'explain_custom_blackout'
  | 'explain_custom_mirror'
  | 'explain_custom_sudden_death'
  | 'explain_feature_ranked'
  | 'explain_feature_invite'
  | 'explain_feature_challenges'
  | 'explain_feature_dojo'
  | 'explain_feature_sprint'
  | 'explain_feature_rankings'
  | 'explain_feature_career'
  | 'round_1_win'
  | 'round_1_lose'
  | 'round_1_draw'
  | 'round_2_win'
  | 'round_2_lose'
  | 'round_2_draw'
  | 'round_3_win'
  | 'round_3_lose'
  | 'round_3_draw'
  | 'round_4_win'
  | 'round_4_lose'
  | 'round_4_draw'
  | 'round_5_win'
  | 'round_5_lose'
  | 'round_5_draw'
  | 'match_win'
  | 'match_lose'
  | 'mouse_only_keyboard_off';

export type ToRecordVoiceLineSpec = {
  category: VoiceCategory;
  script: string;
  status: 'TO RECORD';
  notes: string;
};

export const VOICE_LINES_TO_RECORD: readonly ToRecordVoiceLineSpec[] = [
  {
    category: 'mouse_only_keyboard_off',
    script: 'Mouse only. Your keyboard is off.',
    status: 'TO RECORD',
    notes: 'Play when a player presses physical keyboard keys during Mouse-Only / Mirrored modes.',
  },
] as const;

export const TO_RECORD_VOICE_CATEGORIES = new Set<VoiceCategory>(
  VOICE_LINES_TO_RECORD.map((line) => line.category)
);

export function resolveRoundResultVoiceCategory(
  roundNumber: number,
  outcome: 'win' | 'lose' | 'draw'
): VoiceCategory {
  const clamped = Math.max(1, Math.min(5, Math.floor(roundNumber)));
  return `round_${clamped}_${outcome}` as VoiceCategory;
}

/**
 * Single source of truth: resolves the explainer clip ID strictly by canonical ruleId.
 * Returns null if the ruleId is unknown — callers MUST NOT fall back to another rule's clip.
 */
export function resolveRuleExplainerClipId(ruleId: string): VoiceCategory | null {
  const rule = getRuleById(ruleId);
  return rule ? (rule.explainerClipId as VoiceCategory) : null;
}

export function resolveSoloExplainerCategory(kind: SoloDailyKind): VoiceCategory | null {
  return resolveRuleExplainerClipId(`solo:${kind}`);
}

export function resolveDuelExplainerCategory(kind: DuelDailyKind | 'ranked'): VoiceCategory | null {
  if (kind === 'ranked') return resolveRuleExplainerClipId('duel:ranked');
  return resolveRuleExplainerClipId(`duel:${kind}`);
}

export function resolveTwistExplainerCategory(twistId: TwistId): VoiceCategory | null {
  return resolveRuleExplainerClipId(`twist:${twistId}`);
}
