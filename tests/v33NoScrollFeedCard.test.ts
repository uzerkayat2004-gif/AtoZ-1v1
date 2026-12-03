import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_VERSION } from '../src/shared/config';

describe('v0.0.33 No-Scroll Feed Card contract', () => {
  it('declares explicit tall (512px) inline post height in devvit.json and version 0.0.33', () => {
    const devvitCfg = JSON.parse(
      readFileSync(resolve(__dirname, '..', 'devvit.json'), 'utf8')
    ) as {
      post?: {
        entrypoints?: {
          default?: { entry?: string; height?: string; inline?: boolean };
        };
      };
    };

    expect(devvitCfg.post?.entrypoints?.default?.entry).toBe('splash.html');
    expect(devvitCfg.post?.entrypoints?.default?.height).toBe('tall');
    expect(APP_VERSION).toBe('0.0.33');
  });

  it('locks splash.html root containers to h-full overflow-hidden', () => {
    const html = readFileSync(resolve(__dirname, '..', 'src', 'client', 'splash.html'), 'utf8');
    expect(html).toContain('<html lang="en" class="h-full overflow-hidden">');
    expect(html).toContain('<body class="h-full overflow-hidden m-0">');
    expect(html).toContain('<div id="root" class="h-full overflow-hidden"></div>');
  });

  it('keeps all feed card elements visible while tightening layout for 512px no-scroll fit', () => {
    const splashSrc = readFileSync(
      resolve(__dirname, '..', 'src', 'client', 'splash.tsx'),
      'utf8'
    );

    // No min-h-dvh (which can trigger scroll), root locked to h-full overflow-hidden
    expect(splashSrc).not.toContain('min-h-dvh');
    expect(splashSrc).toContain('h-full w-full items-center justify-center overflow-hidden');
    expect(splashSrc).not.toContain('framer-motion');

    // Every required element remains present (nothing removed or hidden)
    expect(splashSrc).toContain('data-testid="splash-header"');
    expect(splashSrc).toContain('data-testid="splash-hero-challenge"');
    expect(splashSrc).toContain('data-testid="splash-challenge-name"');
    expect(splashSrc).toContain('data-testid="splash-challenge-rule"');
    expect(splashSrc).toContain('data-testid="splash-letter-strip"');
    expect(splashSrc).toContain('data-testid="splash-challenge-chips"');
    expect(splashSrc).toContain('data-testid="splash-stats-line"');
    expect(splashSrc).toContain('data-testid="splash-top3"');
    expect(splashSrc).toContain('data-testid="splash-top3-slots"');
    expect(splashSrc).toContain('data-testid="splash-viewer-best"');
    expect(splashSrc).toContain('data-testid="splash-play-challenge-btn"');
    expect(splashSrc).toContain('data-testid="splash-invite-friend-btn"');

    // Responsive clamp scaling, fixed 3-row Top 3 grid, single-line username ellipsis, side-by-side >=520px
    expect(splashSrc).toContain('grid-rows-3');
    expect(splashSrc).toContain('min-[520px]:grid-cols-2');
    expect(splashSrc).toContain('clamp(');
    expect(splashSrc).toContain('truncate');
    expect(splashSrc).toContain('splash-cta-btn');
  });
});
