# AtoZ 1v1

Head-to-head competitive A-to-Z alphabet typing sprint game with an interactive 3D mechanical keyboard, game lobby client, live practice bots, solo time trials, and regional leaderboards.

## Features

- **Interactive 3D Mechanical Keyboard**: Sculpted 65% staggered QWERTY layout with dual Light and Warm Carbon Dark themes, Web Audio mechanical switch synthesis (`Thock`, `Clicky`, `Synth`), and instant homepage 1v1-vs-Robot warmups.
- **Game Lobby & Modes**: Multi-tab game client featuring Ranked 1v1 matchmaking, Friend Duel rooms with shareable codes, 7-tier Practice Bots (`Bronze` to `Grandmaster`), and Solo Sprint.
- **Live Duel Engine**: Millisecond race timer with `250ms` wrong-key lockout and `300ms` false-start penalty across Classic (`A → Z`), Reverse (`Z → A`), and Shuffled sequences.
- **Rankings & Career Stats**: World, Continent, and Country ladders alongside career win–loss records, fastest splits, milestones, and persistent browser preferences.

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite 6, Tailwind CSS v4, Framer Motion, Lucide React
- **Testing**: Vitest & jsdom

## Getting Started

```bash
pnpm install
pnpm dev
```

Open `http://localhost:5173/` in your browser.

## Scripts

- `pnpm dev` — Start the Vite development server on port `5173`
- `pnpm test` — Run Vitest unit tests (`tests/elo.test.ts`, `tests/typingEngine.test.ts`)
- `pnpm build` — Type-check with `tsc --noEmit` and build production assets
