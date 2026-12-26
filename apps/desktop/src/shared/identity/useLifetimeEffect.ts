import { useEffect, useEffectEvent, useRef } from 'react';

/**
 * Runs an effect once when the component mounts, and its clean-up when the component unmounts, so a re-render
 * alone never runs it again. A changed `lifetimeKey` cleans up the previous effect and runs the newest one.
 */
export function useLifetimeEffect(effect: () => void | (() => void), lifetimeKey?: unknown): void {
  // Held in a ref so the registered unmount clean-up reaches the clean-up of whichever effect ran last.
  const effectCleanup = useRef<void | (() => void)>(undefined);
  const runLifetimeEffect = useEffectEvent(() => {
    effectCleanup.current = effect();
  });
  useEffect(() => {
    runLifetimeEffect();
    return () => {
      const cleanup = effectCleanup.current;
      if (typeof cleanup === 'function') {
        cleanup();
      }
    };
  }, [lifetimeKey]);
}
