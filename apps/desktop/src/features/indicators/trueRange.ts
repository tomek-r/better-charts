import type { RenderBar } from '../chart/engine/bars/renderBar';

/**
 * The distance a bar travels from the close before it: its own range, or however far it gapped away from
 * that close, whichever is wider. A bar with no close before it has only its own range to measure.
 */
export function trueRangeOf(bar: RenderBar, previousClose: number | null): number {
  if (previousClose === null) {
    return bar.high - bar.low;
  }
  return Math.max(bar.high - bar.low, Math.abs(bar.high - previousClose), Math.abs(bar.low - previousClose));
}
