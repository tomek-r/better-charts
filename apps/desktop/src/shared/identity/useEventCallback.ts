import { useLayoutEffect, useRef, useState } from 'react';

/** Event handlers retain their identity and read the latest committed callback. */
export function useEventCallback<Args extends unknown[], Result>(callback: (...args: Args) => Result) {
  const callbackRef = useRef(callback);
  useLayoutEffect(() => {
    callbackRef.current = callback;
  }, [callback]);
  // The wrapper is built once on mount, so a handler keeps its identity for the life of the component.
  const [handler] = useState<(...args: Args) => Result>(
    () =>
      (...args: Args): Result =>
        callbackRef.current(...args),
  );
  return handler;
}
