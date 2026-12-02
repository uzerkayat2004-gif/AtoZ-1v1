# Devpost Draft — AtoZ 1v1

## Tagline (max 200 characters)
Race the alphabet in seconds inside any Reddit post. Compete in daily twists, boss fights, prank sprints, 24h Cups, live 1v1s, and custom Beat-the-Host challenges.

---

## Inspiration
We wanted a competitive skill game on Reddit that you could finish in ten seconds flat — right inside a post card without waiting through heavy downloads or long lobbies. Everyone knows the alphabet (`A` to `Z`), yet racing it backwards, with mirrored keys, invisible letters, or live interruptions turns a universal reflex into an addictive daily rivalry.

---

## What it does
AtoZ 1v1 is a native Devvit Web typing and speed-tapping game living directly inside Reddit posts. Players race across a shared **00:00 UTC daily reset** with rotating Solo challenges (16 rules), live head-to-head Best-of-N 1v1s (10 rules), Daily Twist vs Daily Boss **AURA-9**, Daily Troll gauntlets against **The Gremlin** (18 live keyboard/HUD pranks), and a 24-hour multi-round **Daily Cup** bracket.

Beyond the daily feed, players can climb a global/continent/country **Ranked Elo** ladder, generate private 5-character Friend Duel lobbies, practice in the 7-tier Bot Dojo, or publish **Custom Challenges** — each getting its own Reddit post and 6-letter join code where challengers race to **Beat the Host** and steal the `#1` crown.

---

## How we built it
- **Devvit Web 0.15 + React 19 + Hono:** Interactive inline Splash (`splash.html`) and full expanded Arena (`game.html`) backed by Hono API endpoints, Vite 8, and Tailwind CSS v4.
- **Redis + Scheduled Crons:** Sorted-set daily and global leaderboards (`Today's Solo/1v1/Twist/Troll`, `Sprint PBs`, `Wins`, `Ranked`), tournament bracket persistence, challenge backfill, and automated `00:00 UTC` daily post creation.
- **Devvit Realtime + Smart Bots:** Live 1v1 countdown sync, live opponent cursor progress, and emotes over Devvit Realtime with a deterministic Smart Bot pacer after 10 seconds when matchmaking is quiet.
- **Server-Side Anti-Cheat:** Single-use race tokens (`WATCH/MULTI/EXEC`), 3-sample server clock offset checks, full keystroke-log replay validation (order, stun delays, human speed floors), unscored Practice Key Guide enforcement, and a moderator review queue for sub-2.6s runs.
- **Audio & Voice Pipeline:** Original procedural Node DSP sound effects and music loop paired with 9 voiced sprite sheets packed with exact millisecond offsets (`1,009` clips) and synced captions.

---

## Challenges we ran into
- **WebView audio & timing drift:** Mobile WebViews throttle timers and delay unprimed audio, so we built server clock offset sampling and Web Audio scheduling with silent-padding trims (`<=10ms`) to keep countdowns tight.
- **Share links inside & outside Reddit:** Generic webview URLs returned 401 outside Reddit and mobile app WebViews lacked `"Reddit"` in user agents, so we moved sharing to real Reddit post permalinks (`comments/<postId>`) and switched client banner detection to Devvit's native `BridgeContext` signals.
- **Timezone-sensitive UTC resets:** Daily reset labels formatted cleanly on IST machines while failing CI runners set to `UTC`, requiring explicit timezone-aware formatting and UTC CI tests.

---

## Accomplishments we're proud of
- Zero-install instant racing inside Reddit posts on both physical keyboards (desktop) and responsive tap keyboards (390px phones).
- **46 canonical rules** spanning Solo, 1v1, Twist Bosses, Troll pranks, Daily Cup, and Custom Challenges, backed by **28 Vitest suites (161 tests)**.
- **Beat the Host** custom challenge posts with ghost racing, crown animations, `Take it back` host replays, shareable 1080x1350 PNG result cards, and automatic post-comment host alerts.

---

## What we learned
Devvit apps feel best when they lean into Reddit primitives — `u/` identities, dedicated user-created challenge posts, opt-in user-authored thread replies, and native flair — rather than bolted-on web menus. We also learned how essential server-side keylog replay validation is the moment a game has public rankings.

---

## What's next
- Community-voted seasonal rule packs expanding daily `!challenge` submissions.
- Live multi-player tournament watch parties and weekly subreddit vs subreddit speed ladders.
- Additional accessibility keyboard layouts and custom color-blind prank visualizers.

---

## How it was significantly built or updated during the hackathon
Every commit in this repository (`0b592a1` through `v0.0.26`) was created between **November 29, 2026** and **December 2, 2026** during the hackathon period — building the complete Devvit Web backend, Redis tournament/ranking architecture, 46 rules, Troll prank engine, audio/voice pipeline, Beat-the-Host challenge system, and pre-submission anti-cheat suite.

---

## Built with
Devvit Web, React, TypeScript, Hono, Redis, Devvit Realtime, Devvit Scheduler, Vite, Tailwind CSS, Framer Motion, Deepgram Flux TTS, ffmpeg, Vitest, Playwright
