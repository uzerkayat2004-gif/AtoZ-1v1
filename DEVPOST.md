# Devpost Draft — AtoZ 1v1 (v0.0.38)

**Try it:** https://www.reddit.com/r/atoz_1v1_dev/comments/1yckxq4/atoz_1v1_race_a_to_z_play_todays_challenge_here/

## Tagline (max 200 characters)
Race the alphabet in seconds inside any Reddit post. Compete in daily rules, Boss twists, Gremlin pranks, 24h Cups, live 1v1s, Ranked Elo, and Beat-the-Host custom challenges.

---

## Inspiration
We wanted a skill game on Reddit where a full match takes less than ten seconds and starts right inside the feed post. Everyone already knows `A` to `Z`, so flipping it backwards, hiding keys mid-run, switching rules each round, or adding live Gremlin pranks creates quick daily rivalries anyone can understand immediately.

---

## What it does
AtoZ 1v1 is a Devvit Web alphabet speed-racing game built directly inside Reddit posts. Around a shared **00:00 UTC daily reset**, players compete across **Today's Solo** (`16` rules), **Today's 1v1** (`10` rules across Best-of-3, Best-of-5, Best-of-7, and 3-Win-Streak), **Daily Twist** (`10` rules vs Daily Boss **AURA-9**), **Daily Troll** (`18` live pranks against **The Gremlin**), and a 24-hour **Daily Cup** bracket with watchable match replays.

Players can also toggle between **1v1** and **Solo** daily podiums from a full-width top switch, climb a global/continent/country **Ranked Elo** ladder, race friends with private 5-character room codes, warm up against 7 tiered bots in **Bot Dojo**, or publish **Custom Challenges** — each creating its own Reddit post with **Beat the Host** alerts and a `Take it back` rematch button.

---

## How we built it
- **Devvit Web 0.15 + React 19 + Hono:** A split inline feed card (`splash.html`) designed to fit Reddit's post height without scrolling, expanding into the full game (`game.html`) backed by Hono API endpoints, Vite 8, and Tailwind CSS v4.
- **Redis + Scheduled Daily Crons:** Sorted-set daily and all-time leaderboards, tournament brackets, Ranked Elo ratings, custom challenge backfill, `00:00 UTC` auto-pinned daily post creation (`00:15 UTC` backup scheduler), and an evergreen moderator demo post (`AtoZ: create demo post`) that always serves today's live board.
- **Devvit Realtime + Smart Bots:** Live countdown sync, opponent progress cursors, 30-second inter-round **Ready** breaks, and emotes over Devvit Realtime with deterministic Smart Bot backfill after 10 seconds when no rival queues.
- **Server-Side Anti-Cheat:** Single-use race tokens (`WATCH/MULTI/EXEC`), 3-sample server clock offset checks, full keystroke replay validation (letter order, mistake stun timing, human speed floors), unscored Practice Key Guide enforcement, and a moderator queue for sub-2.6s equivalent runs.
- **Audio & Voice Pipeline:** 6 selectable CC0 looping background tracks (plus an `Off` option and high-tempo Battle Mode toggle) with automatic ducking, original DSP sound effects, and `1,153` voiced lines across 9 sprites in `public/audio/voice/manifest.json` backing feature explainers and daily rule introductions (Voices generated with Deepgram Aura/Flux TTS).

---

## Challenges we ran into
- **Inline feed height and bundle weight:** Keeping the post preview card under Reddit's inline post height on mobile and desktop without scrollbars required isolating `splash.html` from heavy in-game dependencies and reserving fixed row heights for Today's Top 3.
- **WebView timing & audio sync:** Mobile WebViews throttle timers and delay unprimed audio, so we added multi-sample server clock offset sampling, audio-ducking ramps, and a Web Audio timing scheduler, plus safe handling so accidental taps during `3-2-1` countdowns show `"Too early!"` with `0` error penalties.
- **Share links & UTC rollovers:** Replacing generic URLs with real Reddit post permalinks (`comments/<postId>`), detecting native clients via Devvit `BridgeContext` signals, and making reset countdown tests explicitly timezone-safe for `UTC` CI runners.

---

## Accomplishments we're proud of
- Instant play inside Reddit posts across desktop physical keyboards and mobile touch keyboards (`360px`+ screens) with full, untruncated Reddit usernames.
- **46 canonical rules** across Solo, 1v1, Twist Bosses, Troll pranks, Daily Cup, and Custom Challenges, backed by **38 Vitest suites (227 tests)**.
- Dedicated **Beat the Host** custom challenge posts, shareable 1080x1350 PNG result cards, first-tap voice + caption feature explainers (`?` help buttons), and customizable music tracks.

---

## What we learned
Devvit apps fit Reddit best when core actions map to Reddit primitives — `u/` identity badges, dedicated challenge posts, user-authored `!challenge` thread replies, automatic daily post pinning, and evergreen demo posts — backed by strict server-side keylog replay validation for public leaderboards.

---

## What's next
- Community-voted seasonal rule packs expanding daily `!challenge` picks.
- Live multi-player tournament watch rooms and inter-subreddit weekly ladders.
- Additional keyboard accessibility presets and high-contrast prank visualizers.

---

## Built & updated during the hackathon
Every commit in this repository (`4642690` through `v0.0.38`) was committed between **November 29, 2026** and **December 4, 2026** — building the typing engine, Devvit Web backend, Redis leaderboards and Daily Cup, 46 canonical rules, 18 Troll pranks, 6-track CC0 music system, voice explainer pipeline, Beat-the-Host challenge posts, clean no-scroll feed card, and test suite.

---

## Built with
Devvit Web, React, TypeScript, Hono, Redis, Devvit Realtime, Devvit Scheduler, Vite, Tailwind CSS, Framer Motion, Voices generated with Deepgram Aura/Flux TTS, ffmpeg, Vitest, Playwright
