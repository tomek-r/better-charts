// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useDelayedReveal } from '../src/shared/ui/animation/useDelayedReveal';

/** The `active` and `delayMs` a render of the reveal is given. */
interface RevealProps {
  readonly active: boolean;
  readonly delayMs: number;
}

/** One mounted reveal, driven through the props it renders with and the clock its timer reads. */
interface RevealView {
  /** Whether the render that committed last reveals. */
  revealed(): boolean;
  /** Renders the hook again with the given `active` and `delayMs`. */
  set(props: RevealProps): void;
  /** Moves the clock on by the given milliseconds and flushes the timers that fall due. */
  elapse(ms: number): void;
}

/** Mounts the reveal with props a case can replace, on the faked clock the case advances. */
function mountReveal(props: RevealProps): RevealView {
  const mounted = renderHook((given: RevealProps) => useDelayedReveal(given.active, given.delayMs), {
    initialProps: props,
  });
  return {
    revealed: () => mounted.result.current,
    set: (next) => mounted.rerender(next),
    elapse: (ms) => {
      act(() => {
        vi.advanceTimersByTime(ms);
      });
    },
  };
}

/**
 * Lets the pending delay run out one millisecond short, checks the reveal has not shown yet, then lets the last
 * millisecond pass and checks it shows.
 */
function expectRevealWhenDelayEnds(reveal: RevealView, delayMs: number): void {
  reveal.elapse(delayMs - 1);
  expect(reveal.revealed()).toBe(false);
  reveal.elapse(1);
  expect(reveal.revealed()).toBe(true);
}

beforeEach(() => {
  // Only the two timer functions the hook itself touches, so a timer count is the hook's own.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test('an inactive reveal arms no timer and unmounting an active one clears its timer', () => {
  const idle = renderHook(() => useDelayedReveal(false, 50));
  expect(vi.getTimerCount()).toBe(0);
  idle.unmount();

  const armed = renderHook(() => useDelayedReveal(true, 50));
  expect(vi.getTimerCount()).toBe(1);
  armed.unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test('a delay that changes while active restarts the wait from the change', () => {
  const reveal = mountReveal({ active: true, delayMs: 200 });

  reveal.elapse(100);
  reveal.set({ active: true, delayMs: 150 });
  expect(vi.getTimerCount()).toBe(1);

  // The earlier timer would have fired 50ms into this span; the reveal still waits for the new delay.
  expectRevealWhenDelayEnds(reveal, 150);
});

test('a delay that changes after the reveal keeps it showing without waiting it out again', () => {
  const reveal = mountReveal({ active: true, delayMs: 100 });
  reveal.elapse(100);
  expect(reveal.revealed()).toBe(true);

  reveal.set({ active: true, delayMs: 500 });
  expect(reveal.revealed()).toBe(true);
  expect(vi.getTimerCount()).toBe(1);
  reveal.elapse(500);
  expect(reveal.revealed()).toBe(true);
});

test('a second stretch of active reveals nothing of the stretch before it', () => {
  const reveal = mountReveal({ active: true, delayMs: 10 });
  reveal.elapse(10);
  expect(reveal.revealed()).toBe(true);

  reveal.set({ active: false, delayMs: 10 });
  expect(reveal.revealed()).toBe(false);
  expect(vi.getTimerCount()).toBe(0);

  reveal.set({ active: true, delayMs: 1_000 });
  expect(reveal.revealed()).toBe(false);
  expectRevealWhenDelayEnds(reveal, 1_000);
});

test('a zero delay still reveals only once its timer runs', () => {
  const reveal = mountReveal({ active: true, delayMs: 0 });

  expect(reveal.revealed()).toBe(false);
  reveal.elapse(0);
  expect(reveal.revealed()).toBe(true);
});
