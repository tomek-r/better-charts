import { drawsLastPrice, type LastPriceMode } from '../engine/surface/chartScalesAppearance';

/**
 * The mode the last price line is flipped to: a line that is drawn hides, and one that is not drawn comes back
 * as followMt5 while the candles end on the last price, or as always where they do not, because followMt5 would
 * leave the line undrawn there.
 */
export function toggledLastPriceMode(mode: LastPriceMode, candlesEndOnLast: boolean): LastPriceMode {
  if (drawsLastPrice(mode, candlesEndOnLast)) {
    return 'hidden';
  }
  return candlesEndOnLast ? 'followMt5' : 'always';
}
