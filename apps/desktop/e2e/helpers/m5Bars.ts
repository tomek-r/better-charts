import type { RenderBar } from '../../src/features/chart/engine/bars/renderBar';
import { MS_PER_SECOND, SECONDS_PER_MINUTE } from '../../src/shared/time/units';

/**
 * The M5 bars the calculation cases build their series from: bars of five minutes on the grid of nine o'clock
 * UTC on 14 November 2023, which every bar and every bucket of those cases opens on.
 */

/** The length of one M5 bar, in seconds. */
export const SECONDS_PER_M5 = 5 * SECONDS_PER_MINUTE;
/** The same length in epoch milliseconds. */
export const MILLISECONDS_PER_M5 = SECONDS_PER_M5 * MS_PER_SECOND;
/** Nine o'clock UTC, on a minute and a five-minute boundary, so every bar of these cases starts there. */
export const FIRST_BAR_SECONDS = Date.UTC(2023, 10, 14, 9, 0) / MS_PER_SECOND;

/** An M5 chart bar `offsetBars` after the first one, flat around `close`. */
export function m5Bar(offsetBars: number, close: number): RenderBar {
  const time = FIRST_BAR_SECONDS + offsetBars * SECONDS_PER_M5;
  return { time, open: close, high: close, low: close, close, volume: 1 };
}
