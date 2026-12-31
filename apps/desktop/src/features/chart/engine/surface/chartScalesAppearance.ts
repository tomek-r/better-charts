import { palette } from '../../../../shared/theme/palette';
import { samePlainValue } from '../../../../shared/samePlainValue';
import { DEFAULT_CHART_TIME_LABELS, type ChartTimeLabels } from '../../timeZone/chartTimeFormat';

/** What the Scale modes setting does with the A/L row: reveal it on hover, keep it on screen, or hide it. */
export const SCALE_BUTTON_MODES = ['mouseOver', 'always', 'hidden'] as const;

export type ScaleButtonsMode = (typeof SCALE_BUTTON_MODES)[number];

/** What the Bid/Ask setting draws of the quote: both the line and the label, one of them, or nothing. */
export const BID_ASK_DRAWING_MODES = ['lineAndLabel', 'line', 'label', 'hidden'] as const;

export type BidAskDrawingMode = (typeof BID_ASK_DRAWING_MODES)[number];

/** The names the four drawings are offered under, wherever a setting or a row offers them. */
export const BID_ASK_DRAWING_MODE_LABELS: Readonly<Record<BidAskDrawingMode, string>> = {
  lineAndLabel: 'Line and label',
  line: 'Line',
  label: 'Label',
  hidden: 'Hidden',
};

/** How the price axis spaces its prices: evenly, or by their logarithm. */
export const PRICE_SCALE_MODES = ['regular', 'logarithmic'] as const;

export type ChartPriceScaleMode = (typeof PRICE_SCALE_MODES)[number];

/**
 * What the Last Price setting draws of the last traded price beside the quote: MT5 style, which draws it
 * only where MT5 draws it, or one of the four drawings the Bid and ask setting offers.
 */
export const LAST_PRICE_MODES = ['followMt5', ...BID_ASK_DRAWING_MODES] as const;

export type LastPriceMode = (typeof LAST_PRICE_MODES)[number];

/** The Bid/Ask drawing the price axis offers, and each side's colour. */
export interface ChartBidAskAppearance {
  readonly mode: BidAskDrawingMode;
  readonly bid: string;
  readonly ask: string;
}

/** What the Last Price setting draws of the last traded price, and its colour. */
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
 * The drawing the last traded price is drawn with: the MT5 mode draws its line and its label together while
 * the candles end on it and nothing otherwise, and every other mode draws exactly what it names.
 */
export function lastPriceDrawing(mode: LastPriceMode, candlesEndOnLast: boolean): BidAskDrawingMode {
  if (mode === 'followMt5') {
    return candlesEndOnLast ? 'lineAndLabel' : 'hidden';
  }
  return mode;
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
  readonly lineVisible: boolean;
  readonly labelVisible: boolean;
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
