import { quoteDigits } from '../../../shared/format';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import type { ChartToolHost } from '../../chart/engine/tools/toolContract';
import { fractionalSlotOf } from '../geometry/anchorPoint';
import { instrumentTickSizeOf } from '../geometry/instrumentTickSize';
import type { GeometricDrawingContext } from '../geometry/pointDrawingTool';
import type { TwoPointLineGeometry } from './linePluginFactory';
import { readSwitch } from './lineSettings';
import {
  angleText,
  distanceText,
  durationText,
  joinText,
  pairText,
  percentText,
  priceChangeText,
  ticksText,
} from './lineStats';

/**
 * The measures a line's card can show, read once for every card: the price change the line spans, the bars
 * and the time it spans, how far apart its ends are and the angle it rises at. Each is '' while its own
 * switch is off or the drawing cannot measure it, so a card drops the empty ones and keeps the order
 * TradingView writes them in, whichever switches it uses.
 */

/** The switch ids the price change row reads: one per part of the row. */
export interface PriceChangeSwitches {
  readonly priceRange: string;
  readonly percentRange: string;
  readonly ticksRange: string;
}

/** The switch ids the time span row reads: one per part of the row. */
export interface TimeSpanSwitches {
  readonly barsRange: string;
  readonly dateTimeRange: string;
}

/** The ids of the switches that pick a card's measures: one id per measure, so each card names its own. */
export interface LineMeasureSwitches extends PriceChangeSwitches, TimeSpanSwitches {
  readonly distance: string;
  readonly angle: string;
}

/** The measures a card shows, each written the way its row reads it, and '' while it is off. */
export interface LineMeasureTexts {
  readonly price: string;
  readonly percent: string;
  readonly ticks: string;
  readonly bars: string;
  readonly duration: string;
  readonly distance: string;
  readonly angle: string;
}

/** The price change a card's first row opens with: the change and its percentage, then its ticks. */
export function priceChangeRowOf({ price, percent, ticks }: PriceChangeTexts): string {
  return joinText([pairText(price, percent), ticks]);
}

/** Every measure the card's switches leave on, read from the drawing the card belongs to. */
export function lineMeasureTextsOf(
  context: GeometricDrawingContext,
  line: TwoPointLineGeometry,
  switches: LineMeasureSwitches,
): LineMeasureTexts {
  return {
    ...priceChangeTextsOf(context, switches),
    ...timeSpanTextsOf(context, switches),
    distance: distanceTextOf(context.settings, switches, line),
    angle: angleTextOf(context.settings, switches, line),
  };
}

/** The three texts of the price change row. */
export type PriceChangeTexts = Pick<LineMeasureTexts, 'price' | 'percent' | 'ticks'>;

/** The two texts of the time span row. */
export type TimeSpanTexts = Pick<LineMeasureTexts, 'bars' | 'duration'>;

/** The decimals a price reads with while the app's quote has not arrived yet. */
const DEFAULT_PRICE_DIGITS = 2;

/** What a drawing whose anchors hold no prices writes in its price row: nothing at all. */
const NO_PRICE_CHANGE: PriceChangeTexts = { price: '', percent: '', ticks: '' };

/** What a drawing whose anchors hold no instants writes in its span row: nothing at all. */
const NO_TIME_SPAN: TimeSpanTexts = { bars: '', duration: '' };

/**
 * The price change between the line's anchors, with the price it started from, the decimals it reads in and
 * the tick size its ticks count in.
 */
interface PriceChange {
  readonly price: number;
  readonly fromPrice: number;
  readonly priceDigits: number | undefined;
  readonly tickSize: number | undefined;
}

/** The two instants the line spans. */
interface TimeSpan {
  readonly fromMs: number;
  readonly toMs: number;
}

/** The price change row's texts, each '' while its own switch is off. */
export function priceChangeTextsOf(context: GeometricDrawingContext, switches: PriceChangeSwitches): PriceChangeTexts {
  const change = priceChangeOf(context);
  if (change === null) {
    return NO_PRICE_CHANGE;
  }
  return {
    price: priceTextOf(context.settings, switches, change),
    percent: percentTextOf(context.settings, switches, change),
    ticks: ticksTextOf(context.settings, switches, change),
  };
}

/** The time span row's texts, each '' while its own switch is off. */
export function timeSpanTextsOf(context: GeometricDrawingContext, switches: TimeSpanSwitches): TimeSpanTexts {
  const span = timeSpanOf(context);
  if (span === undefined) {
    return NO_TIME_SPAN;
  }
  return {
    bars: barsTextOf(context, switches, span),
    duration: durationTextOf(context.settings, switches, span),
  };
}

/** The price change the line spans, with the digits it reads in and the tick size its ticks count in. */
function priceChangeOf(context: GeometricDrawingContext): PriceChange | null {
  const [first, second] = context.anchors;
  if (first === undefined || second === undefined || !('price' in first) || !('price' in second)) {
    return null;
  }
  return {
    price: second.price - first.price,
    fromPrice: first.price,
    ...priceUnitsOf(context.host),
  };
}

/**
 * The decimals a price change reads with and the tick size its ticks count in: an indicator pane has its own
 * decimals and no ticks, because a tick is a step of the symbol's price; the price pane reads with the quote's
 * decimals and counts in the symbol's tick size, and in one unit of the quote's last decimal while the symbol
 * names none.
 */
function priceUnitsOf(host: ChartToolHost): Pick<PriceChange, 'priceDigits' | 'tickSize'> {
  const ownDigits = host.panes?.ownDigits();
  if (ownDigits !== undefined) {
    return { priceDigits: ownDigits, tickSize: undefined };
  }
  const digits = quoteDigitsOf(host);
  return { priceDigits: digits, tickSize: instrumentTickSizeOf(host) ?? lastDecimalUnitOf(digits) };
}

/** One unit of a quote's last decimal, or undefined while the quote's decimals are unknown. */
function lastDecimalUnitOf(digits: number | undefined): number | undefined {
  return digits === undefined ? undefined : 10 ** -digits;
}

/** The decimals the app's own quote presentation implies, if a quote has arrived. */
function quoteDigitsOf(host: ChartToolHost): number | undefined {
  const quote = host.currentMarket.quote();
  return quote === undefined ? undefined : quoteDigits(quote.bid, quote.ask);
}

/** The price part of the price change row, with the sign the user reads, and nothing while its switch is off. */
function priceTextOf(settings: SettingValues, switches: PriceChangeSwitches, change: PriceChange): string {
  if (!readSwitch(settings, switches.priceRange)) {
    return '';
  }
  return priceChangeText(change.price, change.priceDigits ?? DEFAULT_PRICE_DIGITS);
}

/** The percentage part of the price change row, and nothing while its switch is off or the first price is zero. */
function percentTextOf(settings: SettingValues, switches: PriceChangeSwitches, change: PriceChange): string {
  if (!readSwitch(settings, switches.percentRange)) {
    return '';
  }
  return percentText(change.price, change.fromPrice);
}

/** The ticks part of the price change row, and nothing while its switch is off or the tick size is unknown. */
function ticksTextOf(settings: SettingValues, switches: PriceChangeSwitches, change: PriceChange): string {
  const tickSize = change.tickSize;
  if (!readSwitch(settings, switches.ticksRange) || tickSize === undefined) {
    return '';
  }
  return ticksText(change.price, tickSize);
}

/** The two instants the line spans, or undefined while its anchors do not both hold one. */
function timeSpanOf(context: GeometricDrawingContext): TimeSpan | undefined {
  const [first, second] = context.anchors;
  if (first === undefined || second === undefined || !('timeMs' in first) || !('timeMs' in second)) {
    return undefined;
  }
  return { fromMs: first.timeMs, toMs: second.timeMs };
}

/** How many bars the line spans: the slots between its anchors, and nothing while the bars cannot place them. */
function barsTextOf(context: GeometricDrawingContext, switches: TimeSpanSwitches, span: TimeSpan): string {
  if (!readSwitch(context.settings, switches.barsRange)) {
    return '';
  }
  const from = fractionalSlotOf(context.host.barSeries, span.fromMs);
  const to = fractionalSlotOf(context.host.barSeries, span.toMs);
  if (!Number.isFinite(from) || !Number.isFinite(to)) {
    return '';
  }
  return `${Math.round(Math.abs(to - from))} bars`;
}

/** How long the line spans, in the duration text the chart's own labels use, and nothing while its switch is off. */
function durationTextOf(settings: SettingValues, switches: TimeSpanSwitches, span: TimeSpan): string {
  return readSwitch(settings, switches.dateTimeRange) ? durationText(span.toMs - span.fromMs) : '';
}

/** How far apart the line's ends are on the pane, in whole CSS px, and nothing while its switch is off. */
function distanceTextOf(
  settings: SettingValues,
  switches: LineMeasureSwitches,
  { p1, p2 }: TwoPointLineGeometry,
): string {
  return readSwitch(settings, switches.distance) ? distanceText(p1, p2) : '';
}

/** The angle the line rises at, in the degrees the pane shows, and nothing while its switch is off. */
function angleTextOf(settings: SettingValues, switches: LineMeasureSwitches, { p1, p2 }: TwoPointLineGeometry): string {
  return readSwitch(settings, switches.angle) ? angleText(p1, p2) : '';
}
