// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { Profiler } from 'react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useDelayedReveal } from '../src/shared/ui/animation/useDelayedReveal';

/** The `active` and `delayMs` one render of the reveal is given. */
interface RevealProps {
  readonly active: boolean;
  readonly delayMs: number;
}

interface RevealRig {
  /** Every commit the hook's component went through, oldest first, as `id:phase`. */
  readonly commits: string[];
  /** Whether the committed render reveals. */
  revealed(): boolean;
  /** Re-renders the hook with the given `active` and `delayMs`. */
  show(props: RevealProps): void;
  /** Advances the fake timers by the given milliseconds and flushes the work they cause. */
  wait(ms: number): void;
}

/** Mounts the reveal under a Profiler, so a case sees the commit a reveal's state write causes. */
function renderReveal(props: RevealProps): RevealRig {
  const commits: string[] = [];
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Profiler
      id="reveal"
      onRender={(id, phase) => {
        commits.push(`${id}:${phase}`);
      }}
    >
      {children}
    </Profiler>
  );
  const hook = renderHook((given: RevealProps) => useDelayedReveal(given.active, given.delayMs), {
    initialProps: props,
    wrapper,
  });
  return {
    commits,
    revealed: () => hook.result.current,
    show: (next) => hook.rerender(next),
    wait: (ms) => {
      act(() => {
        vi.advanceTimersByTime(ms);
      });
    },
  };
}

/**
 * Checks the reveal stays hidden until the delay has fully elapsed, then shows on the millisecond it elapses.
 */
function expectRevealOnDelayEnd(reveal: RevealRig, delayMs: number): void {
  expect(reveal.revealed()).toBe(false);
  reveal.wait(delayMs - 1);
  expect(reveal.revealed()).toBe(false);
  reveal.wait(1);
  expect(reveal.revealed()).toBe(true);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test('an active reveal waits the whole delay and shows on the millisecond it elapses', () => {
  const reveal = renderReveal({ active: true, delayMs: 100 });

  expectRevealOnDelayEnd(reveal, 100);
});

test('leaving active hides the reveal and the next stretch waits its own delay from zero', () => {
  const reveal = renderReveal({ active: true, delayMs: 100 });
  reveal.wait(100);
  expect(reveal.revealed()).toBe(true);

  reveal.show({ active: false, delayMs: 100 });
  expect(reveal.revealed()).toBe(false);

  reveal.show({ active: true, delayMs: 100 });
  expectRevealOnDelayEnd(reveal, 100);
});

test('an inactive reveal schedules nothing, so its delay passes without a commit', () => {
  const reveal = renderReveal({ active: false, delayMs: 10 });

  reveal.wait(60);

  expect(reveal.revealed()).toBe(false);
  expect(reveal.commits).toEqual(['reveal:mount']);
});

test('a reveal that starts inactive still reveals once active holds for its delay', () => {
  const reveal = renderReveal({ active: false, delayMs: 10 });

  reveal.show({ active: true, delayMs: 10 });
  reveal.wait(10);

  expect(reveal.revealed()).toBe(true);
});

test('a stretch clears its pending timer, so no earlier reveal undoes a later one', () => {
  const reveal = renderReveal({ active: true, delayMs: 1_000 });
  reveal.wait(10);
  reveal.show({ active: false, delayMs: 1_000 });
  reveal.wait(10);
  reveal.show({ active: true, delayMs: 10 });
  reveal.wait(20);
  expect(reveal.revealed()).toBe(true);

  reveal.wait(1_000);
  expect(reveal.revealed()).toBe(true);
});
