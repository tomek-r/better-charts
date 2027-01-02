import type { WatchQuote } from '../../shared/bridge/types';

/** The em dash a missing value shows. */
export const MISSING_VALUE_TEXT = '\u2014';

const MINUS_SIGN = '\u2212';
const PERCENT_SIGN = '%';

/** The direction a quote's change points, decided by its sign. */
export type ChangeDirection = 'up' | 'down' | 'none';

/** The last price as the wire's decimal string, or the em dash while MT5 has not delivered it. */
export function lastText(quote: WatchQuote | undefined): string {
  return quote?.lastPrice ?? MISSING_VALUE_TEXT;
}

/** The change as the wire's decimal string, a fall signed with U+2212 and a rise with no plus. */
export function changeText(quote: WatchQuote | undefined): string {
  return signedText(quote?.change);
}

/** The change percent as the wire's decimal string, signed like the change and closed with a percent sign. */
export function changePercentText(quote: WatchQuote | undefined): string {
  const percent = quote?.changePercent;
  if (percent === null || percent === undefined) {
    return MISSING_VALUE_TEXT;
  }
  return `${signedText(percent)}${PERCENT_SIGN}`;
}

/** The direction of the change: zero and a missing change are none. */
export function changeDirection(quote: WatchQuote | undefined): ChangeDirection {
  const value = changeNumber(quote?.change);
  if (value === undefined || value === 0) {
    return 'none';
  }
  return value > 0 ? 'up' : 'down';
}

/** The change's number, or undefined when the feed has not delivered it. */
function changeNumber(change: string | null | undefined): number | undefined {
  if (change === null || change === undefined) {
    return undefined;
  }
  const value = Number(change);
  return Number.isFinite(value) ? value : undefined;
}

/** A wire decimal string with a fall shown by U+2212 and a rise shown with no plus. */
function signedText(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) {
    return MISSING_VALUE_TEXT;
  }
  const magnitude = raw.replace(/^[+-]/, '');
  const value = Number(raw);
  return Number.isFinite(value) && value < 0 ? `${MINUS_SIGN}${magnitude}` : magnitude;
}
