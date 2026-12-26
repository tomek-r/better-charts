import { mediaQueryAnswer } from './mediaQueryStub';

/** The query the exit animation reads to learn whether it plays at all. */
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/**
 * Answers the reduced-motion query as on and every other query as off. jsdom has no media queries, and the exit
 * animation is then told the user asked for reduced motion, so it ends at once.
 */
export function reducedMotionMatchMedia(query: string): MediaQueryList {
  return mediaQueryAnswer(query, query === REDUCED_MOTION_QUERY);
}

/** Replaces the window's media query answer, which jsdom does not provide. */
export function setWindowMatchMedia(answer: (query: string) => MediaQueryList): void {
  Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: answer });
}

/** Puts the window's media query answer back as the case found it: removed again when there was none. */
export function restoreWindowMatchMedia(original: typeof window.matchMedia | undefined): void {
  if (original === undefined) {
    Reflect.deleteProperty(window, 'matchMedia');
  } else {
    setWindowMatchMedia(original);
  }
}
