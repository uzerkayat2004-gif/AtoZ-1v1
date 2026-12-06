import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIVE_MATCH_CONFIG } from '../src/shared/config';
import {
  advanceReadyAndCountdownState,
  createInitialReadyState,
  markPlayerPresenceInState,
  markPlayerReadyInState,
} from '../src/shared/readyStateMachine';
import {
  MATCH_FOUND_TAB_TITLE,
  createTabMatchAlertController,
  type TabTitleHost,
} from '../src/client/utils/tabMatchAlert';

describe('Bug 4: Queue tab visibility preservation & away match handling', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('holds ready-check until away player returns to tab or cancels fairly at 15s', () => {
    const t0 = 1_000_000;
    const s0 = createInitialReadyState({
      playerIds: ['present-p', 'away-p'],
      awayBy: { 'away-p': true },
      nowMs: t0,
    });
    expect(s0.status).toBe('ready-check');
    expect(s0.awayDeadlineAt).toBe(t0 + LIVE_MATCH_CONFIG.awayCancelMs);

    const sPresentReady = markPlayerReadyInState({
      state: s0,
      userId: 'present-p',
      nowMs: t0 + 1000,
    });
    expect(sPresentReady.status).toBe('ready-check');

    const almost = advanceReadyAndCountdownState({
      state: sPresentReady,
      nowMs: t0 + 14_900,
    });
    expect(almost.status).toBe('ready-check');

    const timedOut = advanceReadyAndCountdownState({
      state: sPresentReady,
      nowMs: t0 + 15_000,
    });
    expect(timedOut.status).toBe('cancelled');
    expect(timedOut.cancelReason).toBe('away-timeout');

    const returned = markPlayerPresenceInState({
      state: sPresentReady,
      userId: 'away-p',
      hidden: false,
      nowMs: t0 + 8000,
    });
    // Returning clears away state without auto-starting; explicit Start begins countdown.
    expect(returned.status).toBe('ready-check');
    expect(returned.awayBy?.['away-p']).toBe(false);
    expect(returned.awayDeadlineAt).toBeUndefined();

    const started = markPlayerReadyInState({
      state: returned,
      userId: 'away-p',
      nowMs: t0 + 9000,
    });
    expect(started.status).toBe('countdown');
    expect(started.roundStartAt).toBeGreaterThan(t0 + 9000);
  });

  it('holds bot match in ready-check when human is away and waits for explicit Start on return', () => {
    const t0 = 2_000_000;
    const s0 = createInitialReadyState({
      playerIds: ['away-human', 'bot-1'],
      botUserIds: ['bot-1'],
      awayBy: { 'away-human': true },
      nowMs: t0,
    });
    expect(s0.status).toBe('ready-check');
    expect(s0.readyBy['bot-1']).toBe(true);
    expect(s0.readyBy['away-human']).toBe(false);

    const returned = markPlayerPresenceInState({
      state: s0,
      userId: 'away-human',
      hidden: false,
      botUserIds: ['bot-1'],
      nowMs: t0 + 4000,
      countdownMs: 3000,
    });
    expect(returned.status).toBe('ready-check');
    expect(returned.readyBy['away-human']).toBe(false);

    const started = markPlayerReadyInState({
      state: returned,
      userId: 'away-human',
      nowMs: t0 + 5000,
      countdownMs: 3000,
    });
    expect(started.status).toBe('countdown');
    expect(started.roundStartAt).toBe(t0 + 8000);
  });

  it('flashes tab title "Match found! AtoZ 1v1" when hidden and restores original title on return', () => {
    vi.useFakeTimers();
    let title = 'AtoZ 1v1';
    let hidden = true;
    const listeners = new Set<() => void>();
    const fakeDoc: TabTitleHost = {
      get title() {
        return title;
      },
      set title(next: string) {
        title = next;
      },
      get hidden() {
        return hidden;
      },
      get visibilityState() {
        return hidden ? 'hidden' : 'visible';
      },
      addEventListener(_type, fn) {
        listeners.add(fn);
      },
      removeEventListener(_type, fn) {
        listeners.delete(fn);
      },
    };

    const ctrl = createTabMatchAlertController({ doc: fakeDoc, intervalMs: 500 });
    ctrl.startFlashing();
    expect(ctrl.isFlashing()).toBe(true);
    expect(title).toBe(MATCH_FOUND_TAB_TITLE);

    vi.advanceTimersByTime(500);
    expect(title).toBe('AtoZ 1v1');
    vi.advanceTimersByTime(500);
    expect(title).toBe(MATCH_FOUND_TAB_TITLE);

    hidden = false;
    for (const fn of listeners) fn();
    expect(ctrl.isFlashing()).toBe(false);
    expect(title).toBe('AtoZ 1v1');
  });
});
