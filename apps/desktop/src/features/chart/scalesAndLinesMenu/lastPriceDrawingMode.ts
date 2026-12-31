import { lastPriceDrawing, type LastPriceMode } from '../engine/surface/chartScalesAppearance';
import { bidAskDrawingModeOf, bidAskDrawingsOf, type BidAskDrawings } from './bidAskDrawingMode';

/**
 * What the price axis draws of the last traded price right now: the mode the setting stores, resolved against
 * whether the candles end on the last price, which the follow MT5 mode depends on.
 */
export function lastPriceDrawingsOf(mode: LastPriceMode, candlesEndOnLast: boolean): BidAskDrawings {
  return bidAskDrawingsOf(lastPriceDrawing(mode, candlesEndOnLast));
}

/**
 * The mode that draws exactly these lines and labels. Both drawings are followMt5 while the candles end on the
 * last price, which is the default the chart keeps no override for; every other drawing names its own mode,
 * because followMt5 would leave it undrawn there.
 */
export function lastPriceModeOf(drawings: BidAskDrawings, candlesEndOnLast: boolean): LastPriceMode {
  if (candlesEndOnLast && drawings.lines && drawings.labels) {
    return 'followMt5';
  }
  return bidAskDrawingModeOf(drawings);
}
