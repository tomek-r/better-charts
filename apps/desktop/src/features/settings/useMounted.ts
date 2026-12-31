import { useEffect, useRef, type RefObject } from 'react';

/** Holds the ref that is true while the component that called it stays mounted. */
export function useMounted(): RefObject<boolean> {
  const mounted = useRef(true);

  useEffect(() => {
    // StrictMode runs effects twice, so mounting sets the ref true again.
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  return mounted;
}
