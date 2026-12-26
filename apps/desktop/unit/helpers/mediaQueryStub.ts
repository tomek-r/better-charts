/**
 * A media query list for jsdom, which evaluates no media query. It matches only when `matches` says so, so a case
 * picks the answer its flow reads (for example whether a dialog's exit animation is on).
 */
export function mediaQueryAnswer(query: string, matches: boolean): MediaQueryList {
  return {
    matches,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  };
}
