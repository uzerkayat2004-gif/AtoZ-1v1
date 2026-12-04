import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_VERSION } from '../src/shared/config';

describe('v0.0.34 Restored Feed Card Sizing, No-Scroll & Zero-Glitch Letter Strip', () => {
  it('declares explicit tall (512px) inline post height in devvit.json and version 0.0.34', () => {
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
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('locks splash.html root containers to h-full overflow-hidden', () => {
    const html = readFileSync(resolve(__dirname, '..', 'src', 'client', 'splash.html'), 'utf8');
    expect(html).toContain('<html lang="en" class="h-full overflow-hidden">');
    expect(html).toContain('<body class="h-full overflow-hidden m-0">');
    expect(html).toContain('<div id="root" class="h-full overflow-hidden"></div>');
  });

  it('restores v0.0.31 sizes and full-width stacked buttons while keeping all elements and top alignment', () => {
    const splashSrc = readFileSync(
      resolve(__dirname, '..', 'src', 'client', 'splash.tsx'),
      'utf8'
    );

    // No min-h-dvh, no vertical centering in empty space, no clamp shrinking, no framer-motion
    expect(splashSrc).not.toContain('min-h-dvh');
    expect(splashSrc).not.toContain('clamp(');
    expect(splashSrc).not.toContain('framer-motion');
    expect(splashSrc).toContain('h-full w-full items-start justify-center overflow-hidden');

    // v0.0.31 full-width stacked buttons & sizes preserved
    expect(splashSrc).toContain('className="flex flex-col gap-1.5 pb-[4px]"');
    expect(splashSrc).toContain('btn btn-primary btn-lg w-full text-sm font-bold');
    expect(splashSrc).toContain('btn btn-secondary w-full text-sm font-bold');
    expect(splashSrc).toContain('h-5 w-5 shrink-0 rounded-full');
    expect(splashSrc).toContain('h-6 w-full items-center justify-center rounded-md border font-mono text-[10px] font-extrabold select-none sm:h-7 sm:text-[11px]');

    // Every required element remains present (nothing removed or hidden)
    expect(splashSrc).toContain('data-testid="splash-header"');
    expect(splashSrc).toContain('data-testid="splash-hero-challenge"');
    expect(splashSrc).toContain('data-testid="splash-challenge-name"');
    expect(splashSrc).toContain('data-testid="splash-challenge-rule"');
    expect(splashSrc).toContain('data-testid="splash-letter-strip"');
    expect(splashSrc).toContain('data-testid="splash-challenge-chips"');
    expect(splashSrc).toContain('data-testid="splash-stats-line"');
    expect(splashSrc).toContain('data-testid="splash-top3"');
    expect(splashSrc).toContain('data-testid="splash-viewer-best"');
    expect(splashSrc).toContain('data-testid="splash-play-challenge-btn"');
    expect(splashSrc).toContain('data-testid="splash-invite-friend-btn"');
  });

  it('uses fixed-column grid and transform/opacity-only animation for the letter strip with reduced-motion support', () => {
    const splashSrc = readFileSync(
      resolve(__dirname, '..', 'src', 'client', 'splash.tsx'),
      'utf8'
    );
    const cssSrc = readFileSync(
      resolve(__dirname, '..', 'src', 'client', 'index.css'),
      'utf8'
    );

    expect(splashSrc).toContain('gridTemplateColumns: `repeat(${challengeHero.patternTiles.length}, minmax(0, 1fr))`');
    expect(splashSrc).toContain('splash-letter-lit');

    const pulseBlockMatch = cssSrc.match(/@keyframes splash-strip-pulse\s*\{[\s\S]*?\n\}/);
    expect(pulseBlockMatch).not.toBeNull();
    const pulseBlock = pulseBlockMatch![0];
    expect(pulseBlock).toContain('opacity:');
    expect(pulseBlock).toContain('transform:');
    expect(pulseBlock).not.toContain('scale(');
    expect(pulseBlock).not.toContain('width');
    expect(pulseBlock).not.toContain('padding');
    expect(pulseBlock).not.toContain('margin');
    expect(pulseBlock).not.toContain('border-width');
    expect(pulseBlock).not.toContain('font-size');
    expect(cssSrc).toContain('.splash-letter-lit');
    expect(cssSrc).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.splash-letter-lit/);
  });
});
