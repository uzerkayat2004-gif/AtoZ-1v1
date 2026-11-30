# Audio Credits & Asset Provenance

All sound effects and music jingles in `D:\atoz-1v1\public\audio` are original procedural syntheses authored for AtoZ 1v1 (zero third-party ripped audio or copyrighted samples).

## Sound Effects (`public/audio/sfx/`)
Generated locally via Node DSP synthesis (`scripts/generate-audio.mjs`) and encoded with `ffmpeg` (`libmp3lame`, mono 48kHz, leading silence trimmed to 0ms):
- `key_correct_1.mp3`, `key_correct_2.mp3`, `key_correct_3.mp3` — short mechanical switch click variations (<50ms)
- `key_wrong.mp3` — low buzz error feedback
- `combo_tick.mp3` — pitch-scaled combo streak blip
- `countdown.mp3` & `countdown_go.mp3` — cartoon countdown bloops & GO boing
- `tick_last5.mp3` — final 5-second limit clock tick
- `finish.mp3` — race completion chime
- `elo_up.mp3` & `elo_down.mp3` — rating delta cues
- `rank_up.mp3` & `rank_down.mp3` — tier promotion fanfare & demotion slide-whistle

## Music Jingles & Lobby Loop (`public/audio/music/`)
Synthesized locally via `scripts/generate-audio.mjs` (original procedural Node DSP, zero third-party samples) and encoded with `ffmpeg` (`libmp3lame`, mono 48kHz, 112kbps):
- `lobby.mp3` (16.0s exact 8-bar seamless loop @ 120 BPM, Cmaj9 → Am9 → Fmaj9 → G6 electric-piano chords + kalimba plucks + bass groove) — calm, upbeat background music for Home, Rankings, Career, and READY screens
- `win.mp3` (~3.4s) — original chiptune/arcade victory melody
- `lose.mp3` (~2.4s) — original playful brass slide "wah wah wahhh"
- `pb.mp3` (~2.0s) — original sparkling arpeggio fanfare

## Voice Lines (`public/audio/voice/`)
Generated via `scripts/generate-voice.mjs` using Deepgram's latest **Flux TTS (`v2`, `/v2/speak`)** multi-voice male & female English cast (`flux-cole-en`, `flux-wade-en`, `flux-kit-en`, `flux-cliff-en`, `flux-rufus-en`, `flux-brooke-en`, `flux-heather-en`, `flux-meghan-en`, `flux-maeve-en`, `flux-hannah-en`, `flux-gemma-en`) at **0.9x speed** (`speed=0.9` or pitch-preserved `ffmpeg atempo=0.9`), plus optional countdown announcer clips (`5, 4, 3, 2, 1, Go!`), encoded from 48kHz linear16 WAV via `ffmpeg` (`silenceremove` + `-16 LUFS` loudnorm) to mono 64kbps `.mp3`.
