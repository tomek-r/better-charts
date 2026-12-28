import type { CandleAppearance } from '../bars/candleAppearance';
import type { RenderBar } from '../bars/renderBar';
import type { BarDirectionColors, BarStyleAppearance } from './barStyleAppearance';
import { directionColor, roseAgainstPreviousClose, roseTo } from './barStylePoints';

/** The candles a candle-family style draws, or null for a style that draws no candles. */
function candleFamilyAppearance(appearance: BarStyleAppearance): CandleAppearance | null {
  switch (appearance.style) {
    case 'candles':
    case 'heikinAshi':
    case 'volumeCandles':
    case 'volumeFootprint':
    case 'hollowCandles':
    case 'renko':
    case 'lineBreak':
      return appearance.candles;
    case 'bars':
    case 'columns':
    case 'kagi':
    case 'pointFigure':
    case 'line':
    case 'lineWithMarkers':
    case 'stepLine':
    case 'area':
    case 'baseline':
    case 'highLow':
      return null;
  }
}

/** The up and down colours a style's bodies take, or null for a style that has no such pair. */
export function barDirectionColors(appearance: BarStyleAppearance): BarDirectionColors | null {
  const candles = candleFamilyAppearance(appearance);
  if (candles !== null) {
    return candles.body;
  }
  switch (appearance.style) {
    case 'bars':
    case 'columns':
      return appearance.colors;
    case 'kagi':
      return { up: appearance.yangColor, down: appearance.yinColor };
    case 'pointFigure':
      return { up: appearance.upColor, down: appearance.downColor };
    default:
      // The line styles draw no body, and the candle-family styles never reach this switch.
      return null;
  }
}

/**
 * Whether the body of `bar` is read as rising: the previous close decides for hollow candles and for the
 * styles set to colour by it, and the bar's own open decides otherwise.
 */
function bodyRose(appearance: BarStyleAppearance, bar: RenderBar, previous: RenderBar | undefined): boolean {
  switch (appearance.style) {
    case 'hollowCandles':
      return roseAgainstPreviousClose(bar, previous);
    case 'candles':
    case 'heikinAshi':
    case 'volumeCandles':
    case 'volumeFootprint':
    case 'renko':
    case 'lineBreak':
      return appearance.candles.colorByPreviousClose ? roseAgainstPreviousClose(bar, previous) : roseTo(bar, bar.open);
    case 'bars':
    case 'columns':
      return appearance.colorByPreviousClose ? roseAgainstPreviousClose(bar, previous) : roseTo(bar, bar.open);
    case 'kagi':
    case 'pointFigure':
      // Both follow the bar's own direction: a stroke's yang against its yin, a column's X against its O.
      return roseTo(bar, bar.open);
    case 'line':
    case 'lineWithMarkers':
    case 'stepLine':
    case 'area':
    case 'baseline':
    case 'highLow':
      // These styles draw no body colour, so the direction read for them is never written anywhere.
      return roseTo(bar, bar.open);
  }
}

/** The up and down border colours for candle-family styles when borders are visible, or null otherwise. */
export function barDirectionBorderColors(appearance: BarStyleAppearance): BarDirectionColors | null {
  const candles = candleFamilyAppearance(appearance);
  if (candles === null) {
    return null;
  }
  return candles.borders.visible ? candles.borders : null;
}

/** The visible border colour of `bar` for candle-family styles, or null when no visible border exists. */
export function barBorderColor(
  appearance: BarStyleAppearance,
  bar: RenderBar,
  previous: RenderBar | undefined,
): string | null {
  const colors = barDirectionBorderColors(appearance);
  if (colors === null) {
    return null;
  }
  return directionColor(colors, bodyRose(appearance, bar, previous));
}

/**
 * The colour the body of `bar` is drawn in, or null for a style that draws no body. A body that is
 * hidden still reads its colour, so a legend value never turns invisible.
 */
export function barBodyColor(
  appearance: BarStyleAppearance,
  bar: RenderBar,
  previous: RenderBar | undefined,
): string | null {
  const colors = barDirectionColors(appearance);
  if (colors === null) {
    return null;
  }
  return directionColor(colors, bodyRose(appearance, bar, previous));
}
