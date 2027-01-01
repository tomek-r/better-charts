// @vitest-environment jsdom
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { StrictMode, useEffect } from 'react';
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

/** A surface under the exit hook, with the handles a test drives its exit through. */
function exitSling() {
  const { element, elementRef } = surface();
  const hook = renderHook(() => useExitAnimation(elementRef));
  const onExited = vi.fn<() => void>();

  return {
    element,
    onExited,
    /** Whether the exit currently shows its leaving look. */
    get exiting(): boolean {
      return hook.result.current.exiting;
    },
    /** Starts the exit, running `callback` when the animation ends, the spy by default. */
    startExit(callback: () => void = onExited): void {
      act(() => {
        hook.result.current.startExit(callback);
      });
    },
    unmount: hook.unmount,
  };
}

test('the exit shows its leaving look at once and runs the callback when the animation ends', () => {
  const sling = exitSling();

  expect(sling.exiting).toBe(false);

  sling.startExit();

  expect(sling.exiting).toBe(true);
  expect(sling.onExited).not.toHaveBeenCalled();

  endExitAnimation(sling.element);
  expect(sling.onExited).toHaveBeenCalledTimes(1);
});

test('a second start while the exit plays is ignored, so a held key runs the callback once', () => {
  const sling = exitSling();
  const onSecondStart = vi.fn<() => void>();

  sling.startExit();
  sling.startExit(onSecondStart);

  expect(sling.exiting).toBe(true);

  endExitAnimation(sling.element);
  expect(onSecondStart).not.toHaveBeenCalled();
  expect(sling.onExited).toHaveBeenCalledTimes(1);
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

test('unmounting mid-exit detaches the listener, so the kept element runs no callback on animationend', () => {
  const sling = exitSling();

  sling.startExit();
  sling.unmount();

  endExitAnimation(sling.element);
  expect(sling.onExited).not.toHaveBeenCalled();
});

test('under StrictMode an exit started from a mount effect runs onExited once on animationend', () => {
  const { element, elementRef } = surface();
  const onExited = vi.fn<() => void>();

  function ExitingOnMount(): null {
    const { startExit } = useExitAnimation(elementRef);
    useEffect(() => {
      startExit(onExited);
    }, [startExit]);
    return null;
  }

  render(
    <StrictMode>
      <ExitingOnMount />
    </StrictMode>,
  );

  endExitAnimation(element);
  expect(onExited).toHaveBeenCalledTimes(1);
});
