# AtoZ 1v1

Try it live on r/atoz_1v1_dev: https://www.reddit.com/r/atoz_1v1_dev/comments/1yckxq4/atoz_1v1_race_a_to_z_play_todays_challenge_here/

## Elevator pitch
Race the alphabet in seconds inside any Reddit post. Compete across daily Solo rules, Boss Twists, Gremlin pranks, 24h GSL Cups, live 1v1s, Ranked Elo, and Beat-the-Host custom challenges.

## Inspiration
- We wanted a skill game built natively inside Reddit posts where an entire race finishes in under 10 seconds with zero setup or downloads.
- Everyone knows A to Z by heart, so flipping it backwards, hiding keys mid-run, switching rules every round, or throwing live Gremlin pranks at the keyboard turns pure muscle memory into an instant daily rivalry.

## What it does
- Runs a synchronized daily tournament loop resetting at 00:00 UTC (5:30 AM IST) with auto-pinned daily posts and an evergreen demo post.
- Daily Solo (16 canonical rules): Beat the Clock, Classic Sprint, Reverse, Every Other, Double Vowels, No Mistakes, Blind After 5, Random Letters, Speed Ladder, Triple Run, Alphabet Sandwich, Skip Two, Capitals Only, Typo Tax, Memory Flash, and Countdown Sprint.
- Daily 1v1 (10 rules) and Ranked 1v1: live Best-of-N duels with explicit Start & both-ready confirmation, 30s inter-round breaks, 5-match placements, Bronze-to-Grandmaster Elo ladder, and deterministic Smart Bot backfill after 10s (20s for Ranked).
- Daily Twist (10 rules): race non-repeating daily modifiers against Daily Boss AURA-9.
- Daily Troll (18 pranks): sprint against The Gremlin while surviving 4-5 seeded pranks such as Fake GO!, Rewind -2, Scenic Detour, Key Swap, Double Tap, Mirror Board, Chaos Shuffle, and Board Quake.
- Daily Cup: 24-hour async bracket with 4-player GSL Groups and single-elimination playoffs, watchable round replays, and opt-in Reddit private message reminders at Cup start and 10 minutes beforehand.
- Custom Challenges & Friend Duels: create 6-char Ghost or Live custom challenges across 7 rules with dedicated Reddit posts and Beat-the-Host lead alerts, or race friends with 5-char private room codes.
- Career, Rankings & Sharing: responsive 7/9/13-column Letter Speed Heatmap, Last 10 Matches, Sprint PBs / Most Wins / Cup Wins Records, 1080x1350 shareable result PNGs (Copy image, Download, Share), Post my result thread comments, and Pick tomorrow's !challenge suggestions.

## How we built it
- Devvit Web 0.15 + React 19 + Hono + Vite 8 + Tailwind CSS v4 split across a fast no-scroll inline feed card (splash.html) and the full game webview (game.html).
- Redis sorted sets and hashes powering Top 100 daily/all-time leaderboards, GSL Cup state, Ranked Elo ladders, and custom challenges.
- Devvit Scheduler cron jobs handling 00:00 UTC daily post creation/pinning, GSL group/playoff transitions, 5-minute Top 3 comment updates, and per-user Cup reminder PM jobs.
- Server-side anti-cheat replaying timestamped keylogs for sequence validity, mistake stuns, Troll prank state shifts, single-use WATCH/MULTI/EXEC tokens, :inflight locks, and a moderator review queue for sub-2.6s equivalent runs.
- Web Audio scheduler ducking 6 original CC0 background music tracks beneath DSP SFX and Deepgram Aura/Flux TTS character voice lines, tested with 49 Vitest suites (286 tests) and Playwright across light and dark themes at 390px and 1280px viewports.

## Challenges we ran into
- Reddit blocking user comments on unapproved apps: Suggest tomorrow's challenge failed when posting runAs USER on dev installs, so we added an automatic app-reply fallback under the pinned thread credited with "Suggested by u/username" while counting the 3/day quota strictly per user only after a successful post.
- Daily Troll validation rejection & retry lockouts: On days combining Double Tap and Board Quake/Rewind, the validator checked triggerIndex instead of triggerIndex + 1 and burned the single-use token before validating, rejecting legitimate finishes as wrong-letter-order; anchoring double-tap indices to the next key, peeking tokens under an :inflight Redis lock, and releasing that lock in finally fixed both false rejections and instant Retry Submit.
- Unwanted auto-start on first join: Players lost false starts right after rule audio finished or skipped; we introduced an explicit Start gate (click, tap, or Enter while ignoring Space) on every mode plus mutual Ready confirmation before countdowns start in 1v1 and Cup matches.
- Small-screen layout & heatmap overflows: Long GSL group card names, truncated Share/Copy image button labels, and 13-column Career heatmaps broke on narrow mobile and desktop popup widths; stacking icon labels, switching Cup groups to responsive rows, and moving the heatmap to an @container 7/9/13 grid resolved every overlap in light and dark themes.

## Accomplishments that we're proud of
- Shipping 46 canonical rules and 18 live Troll pranks backed by 49 passing Vitest suites (286 tests) inside a Reddit post webview.
- Making every competition fair with keystroke replay validation, isolated labeled bots excluded from Top 3 podiums and Cup crowns, and retry-safe submissions.
- Delivering rich native Reddit loops—dedicated custom challenge posts, Beat-the-Host thread alerts, !challenge picks, 1080x1350 result cards, and scheduled PM Cup reminders—without sacrificing desktop keyboard speed or 390px phone ergonomics.

## What we learned
- Client-side validation delays or auto-start convenience hurt competitive typing games far more than an explicit Enter/Start confirmation step.
- Server state transitions around single-use race tokens must separate mutual exclusion (:inflight locks released in finally) from terminal consumption so transient errors never lock out a real player's finished run.

## What's next for AtoZ 1v1
- Community-voted seasonal rule rotations driven directly by daily !challenge suggestions.
- Live spectator watch rooms for Cup playoffs and cross-subreddit team ladders.
- Additional accessibility keyboard presets and custom prank contrast options.

## Built with
Devvit Web, React, TypeScript, Hono, Redis, Devvit Realtime, Devvit Scheduler, Vite, Tailwind CSS, Framer Motion, Deepgram Flux TTS, ffmpeg, Vitest, Playwright
