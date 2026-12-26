// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { RefObject } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { useExitAnimation } from '../src/shared/ui/animation/useExitAnimation';

// The simulated page has no media-query engine, and the exit reads no query but reduced motion.
Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  writable: true,
  value: (query: string) => ({ matches: false, media: query }),
});

afterEach(cleanup);

/** One surface of the simulated page and the ref the hook reads it through. */
interface Surface {
  readonly element: HTMLElement;
  readonly elementRef: RefObject<HTMLElement | null>;
}

function surface(): Surface {
  const element = document.createElement('div');
  return { element, elementRef: { current: element } };
}

/** The element's own animation finishes, the event the exit waits for. */
function endExitAnimation(element: HTMLElement): void {
  element.dispatchEvent(new Event('animationend'));
}

test('the exit shows its leaving look at once and runs the callback when the animation ends', () => {
  const { element, elementRef } = surface();
  const onExited = vi.fn<() => void>();
  const hook = renderHook(() => useExitAnimation(elementRef));

  expect(hook.result.current.exiting).toBe(false);

  act(() => {
    hook.result.current.startExit(onExited);
  });

  expect(hook.result.current.exiting).toBe(true);
  expect(onExited).not.toHaveBeenCalled();

  endExitAnimation(element);
  expect(onExited).toHaveBeenCalledTimes(1);
});

test('a second start while the exit plays is ignored, so a held key runs the callback once', () => {
  const { element, elementRef } = surface();
  const onExited = vi.fn<() => void>();
  const onSecondStart = vi.fn<() => void>();
  const hook = renderHook(() => useExitAnimation(elementRef));

  act(() => {
    hook.result.current.startExit(onExited);
    hook.result.current.startExit(onSecondStart);
  });

  expect(hook.result.current.exiting).toBe(true);

  endExitAnimation(element);
  expect(onExited).toHaveBeenCalledTimes(1);
  expect(onSecondStart).not.toHaveBeenCalled();
});

test('a new element ref moves the exit onto the element that ref names', () => {
  const replaced = surface();
  const current = surface();
  const onExited = vi.fn<() => void>();
  const hook = renderHook(({ elementRef }) => useExitAnimation(elementRef), {
    initialProps: { elementRef: replaced.elementRef },
  });
  const firstStartExit = hook.result.current.startExit;

  hook.rerender({ elementRef: current.elementRef });

  expect(hook.result.current.startExit).not.toBe(firstStartExit);

  act(() => {
    hook.result.current.startExit(onExited);
  });
  endExitAnimation(replaced.element);
  expect(onExited).not.toHaveBeenCalled();

  endExitAnimation(current.element);
  expect(onExited).toHaveBeenCalledTimes(1);
});
