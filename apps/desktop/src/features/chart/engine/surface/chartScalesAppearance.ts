import { palette } from '../../../../shared/theme/palette';
import { samePlainValue } from '../../../../shared/samePlainValue';
import { DEFAULT_CHART_TIME_LABELS, type ChartTimeLabels } from '../../timeZone/chartTimeFormat';

/** What the Scale modes setting does with the A/L row: reveal it on hover, keep it on screen, or hide it. */
export const SCALE_BUTTON_MODES = ['mouseOver', 'always', 'hidden'] as const;

export type ScaleButtonsMode = (typeof SCALE_BUTTON_MODES)[number];

/** What the Bid/Ask setting draws of the quote: both the line and the label, one of them, or nothing. */
export const BID_ASK_DRAWING_MODES = ['lineAndLabel', 'line', 'label', 'hidden'] as const;

export type BidAskDrawingMode = (typeof BID_ASK_DRAWING_MODES)[number];

/** How the price axis spaces its prices: evenly, or by their logarithm. */
export const PRICE_SCALE_MODES = ['regular', 'logarithmic'] as const;

export type ChartPriceScaleMode = (typeof PRICE_SCALE_MODES)[number];

/** What the Last Price setting draws of the last traded price beside the quote: MT5 style, always, or never. */
export const LAST_PRICE_MODES = ['followMt5', 'always', 'hidden'] as const;

export type LastPriceMode = (typeof LAST_PRICE_MODES)[number];

/** The Bid/Ask drawing the price axis offers, and each side's colour. */
export interface ChartBidAskAppearance {
  readonly mode: BidAskDrawingMode;
  readonly bid: string;
  readonly ask: string;
}

/** The Last Price drawing the price axis offers, and its colour. */
export interface ChartLastPriceAppearance {
  readonly mode: LastPriceMode;
  readonly color: string;
}

/** What the chart's scales and lines are set to, as the chart draws them. */
export interface ChartScalesAppearance {
  readonly scaleModeButtons: ScaleButtonsMode;
  readonly countdown: boolean;
  readonly bidAsk: ChartBidAskAppearance;
  readonly timeLabels: ChartTimeLabels;
  /** Whether the price axis grows downwards, so a rise is drawn as a fall. */
  readonly invertScale: boolean;
  readonly priceScaleMode: ChartPriceScaleMode;
  /** Whether the chart's symbol is written on the price axis, under the countdown. */
  readonly symbolNameLabel: boolean;
  /** What is drawn of the last traded price beside the quote, and in which colour. */
  readonly lastPrice: ChartLastPriceAppearance;
}

/** Returns the default scales appearance resolved against the active theme palette. */
export function defaultChartScalesAppearance(): ChartScalesAppearance {
  return {
    scaleModeButtons: 'mouseOver',
    countdown: true,
    bidAsk: { mode: 'lineAndLabel', bid: palette.down, ask: palette.up },
    timeLabels: DEFAULT_CHART_TIME_LABELS,
    invertScale: false,
    priceScaleMode: 'regular',
    symbolNameLabel: false,
    lastPrice: { mode: 'followMt5', color: palette.textTertiary },
  };
}

/**
 * The scales and lines the chart has always drawn: the A/L row revealed on hover, the countdown
 * tag, both quote drawings on, the labels writing `Wed 30 Sep '26  08:03`, a price axis that
 * grows upwards and spaces its prices evenly, with no symbol tag beside them, and the last traded
 * price drawn beside the quote only where MT5 draws it.
 */
export const DEFAULT_CHART_SCALES_APPEARANCE: ChartScalesAppearance = defaultChartScalesAppearance();

/** Whether the price axis draws the quote's line: both drawings the line mode keeps it. */
export function drawsBidAskLines(mode: BidAskDrawingMode): boolean {
  return mode === 'lineAndLabel' || mode === 'line';
}

/** Whether the price axis draws the quote's tag: both drawings the label mode keeps it. */
export function drawsBidAskLabels(mode: BidAskDrawingMode): boolean {
  return mode === 'lineAndLabel' || mode === 'label';
}

/** Whether two Bid/Ask drawings would paint the same lines and tags. */
export function sameBidAskAppearance(first: ChartBidAskAppearance, second: ChartBidAskAppearance): boolean {
  return samePlainValue(first, second);
}

/**
 * Whether the price axis draws the last traded price beside the quote: the always and hidden modes
 * decide it themselves, and the MT5 mode draws it only while the candles end on it.
 */
export function drawsLastPrice(mode: LastPriceMode, candlesEndOnLast: boolean): boolean {
  if (mode === 'always') {
    return true;
  }
  if (mode === 'hidden') {
    return false;
  }
  return candlesEndOnLast;
}

/** Whether the price axis spaces its prices by their logarithm. */
export function drawsLogarithmicPrices(mode: ChartPriceScaleMode): boolean {
  return mode === 'logarithmic';
}

/** The mode a price axis that spaces its prices by their logarithm, or evenly, is drawn in. */
export function priceScaleModeOf(logarithmic: boolean): ChartPriceScaleMode {
  return logarithmic ? 'logarithmic' : 'regular';
}

/** What the chart draws of the quote right now, as the dev test hook reports it. */
export interface BidAskDrawingState {
  readonly linesVisible: boolean;
  readonly labelsVisible: boolean;
  readonly bid: string;
  readonly ask: string;
}

/** What the chart draws of the last traded price right now, as the dev test hook reports it. */
export interface LastPriceDrawingState {
  readonly visible: boolean;
  readonly color: string;
}

/** The scales and lines settings as the chart currently draws them, as the dev test hook reports them. */
export interface ChartScalesState {
  readonly scaleModeButtons: ScaleButtonsMode;
  readonly countdownVisible: boolean;
  readonly bidAsk: BidAskDrawingState;
  readonly timeLabels: ChartTimeLabels;
  readonly invertScale: boolean;
  readonly priceScaleMode: ChartPriceScaleMode;
  readonly symbolNameLabelVisible: boolean;
  readonly lastPrice: LastPriceDrawingState;
}
