import { MS_PER_SECOND } from '../../../shared/time/units';
import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { TimeModel } from '../../chart/engine/bars/timeModel';
import type { ChartToolHost } from '../../chart/engine/tools/toolContract';
import { fractionalSlotOf, timePriceOf, type GeometricAnchor, type TimePriceAnchor } from '../geometry/anchorPoint';

/**
 * The geometry of a bars pattern: the stretch of loaded bars its two presses pick, the prices its copy
 * draws every bar at, and the anchors a placement or a body drag leaves. The copy always reads its source
 * from the loaded bars, so the source's own two anchors never move and their prices never shape the copy.
 */

/** How a copied bar is drawn: as a high-low box, as an open-close box, or as a line at one of its prices. */
export const BARS_PATTERN_MODES = [
  'bars',
  'openClose',
  'lineClose',
  'lineOpen',
  'lineHigh',
  'lineLow',
  'lineHl2',
] as const;

/** One of the ways a copied bar is drawn. */
export type BarsPatternMode = (typeof BARS_PATTERN_MODES)[number];

/** The mode a copy is placed in unless the drawing asks for another. */
export const DEFAULT_BARS_PATTERN_MODE: BarsPatternMode = 'bars';

/** How many anchors a placed pattern holds: its copy's start and end, then its source's first and last bar. */
export const BARS_PATTERN_ANCHOR_COUNT = 4;

/** How far above its source's first price a placement puts the copy, as a share of the pane's height. */
const PLACEMENT_RAISE_SHARE = 0.05;

/** The price of a source bar in each mode, which the copy's first and last prices are read from. */
const MODE_PRICES: Record<BarsPatternMode, (bar: RenderBar) => number> = {
  bars: (bar) => bar.high,
  openClose: (bar) => bar.close,
  lineClose: (bar) => bar.close,
  lineOpen: (bar) => bar.open,
  lineHigh: (bar) => bar.high,
  lineLow: (bar) => bar.low,
  lineHl2: (bar) => (bar.high + bar.low) / 2,
};

/** How a copy looks: the mode its bars are read in, and whether it is mirrored or its bars reversed. */
export interface BarsPatternOptions {
  readonly mode: BarsPatternMode;
  readonly mirrored: boolean;
  readonly flipped: boolean;
}

/** Where a copy stands and which source bars it reads: the four anchors a pattern stores. */
export interface BarsPatternPlacement {
  readonly start: TimePriceAnchor;
  readonly end: TimePriceAnchor;
  readonly sourceFirst: TimePriceAnchor;
  readonly sourceLast: TimePriceAnchor;
}

/** One copied bar at the prices it is drawn at: the two prices of its box, or its line's one price. */
export interface PatternBar {
  readonly low: number;
  readonly high: number;
}

/** What one copy of the source bars draws: its bars in drawn order, and the prices that place and stretch them. */
export interface BarsPatternFrame {
  readonly mode: BarsPatternMode;
  /** The mode price of the copy's first drawn bar, which the price its first handle stands on is read from. */
  readonly first: number;
  /** The mode price of the copy's last drawn bar, which the price its second handle stands on is read from. */
  readonly last: number;
  /** The price the copy's first handle stands on: where the first drawn bar's mode price sits. */
  readonly firstPrice: number;
  /** The price the copy's second handle stands on: where the last drawn bar's mode price sits. */
  readonly lastPrice: number;
  /** The highest high minus the lowest low of the source bars. */
  readonly range: number;
  /** How far one source price unit stretches on the copy: 1 while the range is empty. */
  readonly scale: number;
  /** Whether the copy is turned where it stands, which exactly one of its two switches does. */
  readonly turned: boolean;
  readonly bars: readonly PatternBar[];
}

/** Which of a copy's two handles a drag moves: the one on its first drawn price, or the one on its last. */
export type BarsPatternHandle = 'first' | 'last';

/** The prices a copy's two anchors stand at, which a handle drag rewrites. */
export interface BarsPatternAnchorPrices {
  readonly startPrice: number;
  readonly endPrice: number;
}

/** A pattern whose source bars are loaded: where its copy stands and what it draws there. */
export interface BarsPatternCopy {
  readonly kind: 'copy';
  readonly placement: BarsPatternPlacement;
  readonly frame: BarsPatternFrame;
}

/** What a pattern shows: its copy, the card of a source that is not loaded, or nothing at all. */
export type BarsPatternGeometry = BarsPatternCopy | { readonly kind: 'missingSource' } | { readonly kind: 'none' };

/** The mode a stored value names, or the bars while it names none the tool offers. */
export function barsPatternModeOf(value: unknown): BarsPatternMode {
  return BARS_PATTERN_MODES.find((mode) => mode === value) ?? DEFAULT_BARS_PATTERN_MODE;
}

/** Whether a mode draws one box per bar, from two of its prices, rather than a line through one. */
export function barsPatternDrawsBoxes(mode: BarsPatternMode): boolean {
  return mode === 'bars' || mode === 'openClose';
}

/** The four anchors of a pattern, or undefined while they do not hold four time-price points. */
export function barsPatternPlacementOf(anchors: readonly GeometricAnchor[]): BarsPatternPlacement | undefined {
  const [startAnchor, endAnchor, sourceFirstAnchor, sourceLastAnchor] = anchors;
  const start = timePriceOf(startAnchor);
  const end = timePriceOf(endAnchor);
  const sourceFirst = timePriceOf(sourceFirstAnchor);
  const sourceLast = timePriceOf(sourceLastAnchor);
  if (start === undefined || end === undefined || sourceFirst === undefined || sourceLast === undefined) {
    return undefined;
  }
  return { start, end, sourceFirst, sourceLast };
}

/** What one pattern shows, read from the loaded bars and from its own anchors and options. */
export function barsPatternGeometryOf(
  barSeries: TimeModel,
  anchors: readonly GeometricAnchor[],
  options: BarsPatternOptions,
): BarsPatternGeometry {
  const placement = barsPatternPlacementOf(anchors);
  if (placement === undefined) {
    return { kind: 'none' };
  }
  const source = sourceBarsOf(barSeries, placement.sourceFirst.timeMs, placement.sourceLast.timeMs);
  if (source === undefined) {
    return { kind: 'missingSource' };
  }
  const frame = frameOf(source, placement, options);
  if (frame === undefined) {
    return { kind: 'missingSource' };
  }
  return { kind: 'copy', placement, frame };
}

/**
 * The anchors a placement commits with: the copy stands over the source stretch, raised 5 percent of the
 * pane's height above the source's first price in the default mode and stretched to the source's range,
 * and the source keeps the first and last bar it copies. Null while the presses pick no loaded bar.
 */
export function placedBarsPatternAnchors(
  host: ChartToolHost,
  presses: readonly GeometricAnchor[],
): GeometricAnchor[] | null {
  const firstPress = timePriceOf(presses[0]);
  const secondPress = timePriceOf(presses[1]);
  if (firstPress === undefined || secondPress === undefined) {
    return null;
  }
  const source = pressedSourceBarsOf(host.barSeries, firstPress.timeMs, secondPress.timeMs);
  if (source === undefined) {
    return null;
  }
  const [sourceFirstBar] = source;
  const sourceLastBar = source[source.length - 1];
  if (sourceFirstBar === undefined || sourceLastBar === undefined) {
    return null;
  }
  const { highest, lowest } = sourceRangeOf(source);
  const startPrice = priceRaisedAbove(host, MODE_PRICES[DEFAULT_BARS_PATTERN_MODE](sourceFirstBar));
  return [
    { timeMs: barTimeMsOf(sourceFirstBar), price: startPrice },
    { timeMs: barTimeMsOf(sourceLastBar), price: startPrice + (highest - lowest) },
    sourceAnchorOf(sourceFirstBar),
    sourceAnchorOf(sourceLastBar),
  ];
}

/** The anchors a body drag leaves: the copy moves by the drag and the source's own anchors stay where they are. */
export function movedBarsPatternAnchors(
  startAnchors: readonly GeometricAnchor[],
  translatedAnchors: readonly GeometricAnchor[],
): GeometricAnchor[] {
  const placement = barsPatternPlacementOf(startAnchors);
  if (placement === undefined) {
    return [...translatedAnchors];
  }
  const [startAnchor, endAnchor] = translatedAnchors;
  if (startAnchor === undefined || endAnchor === undefined) {
    return [...startAnchors];
  }
  return [startAnchor, endAnchor, placement.sourceFirst, placement.sourceLast];
}

/**
 * The prices a drag of one handle writes on the copy's two anchors: the dragged handle stands on
 * `draggedPrice` and the other keeps the price it stands on, so the copy stretches between them. While the
 * copy's first and last drawn prices match there is no stretch to read, so its first handle moves the whole
 * copy in price and its second handle leaves the prices where they are.
 */
export function draggedAnchorPricesOf(
  frame: BarsPatternFrame,
  placement: BarsPatternPlacement,
  handle: BarsPatternHandle,
  draggedPrice: number,
): BarsPatternAnchorPrices {
  const handleSpan = frame.last - frame.first;
  if (handleSpan === 0) {
    const priceDelta = handle === 'first' ? draggedPrice - frame.firstPrice : 0;
    return {
      startPrice: placement.start.price + priceDelta,
      endPrice: placement.end.price + priceDelta,
    };
  }
  const firstPrice = handle === 'first' ? draggedPrice : frame.firstPrice;
  const lastPrice = handle === 'first' ? frame.lastPrice : draggedPrice;
  // A turned copy draws its start price where its last handle stands.
  const startPrice = frame.turned ? lastPrice : firstPrice;
  const scale = (lastPrice - firstPrice) / handleSpan;
  return { startPrice, endPrice: startPrice + scale * frame.range };
}

/**
 * The source bars two placement presses pick: the stretch between the bars they land on, whatever their
 * order. Both presses on one bar take the next bar as the second, or the previous bar as the first while
 * there is no next bar to take.
 */
function pressedSourceBarsOf(
  barSeries: TimeModel,
  firstPressMs: number,
  secondPressMs: number,
): readonly RenderBar[] | undefined {
  const { bars } = barSeries;
  if (bars.length === 0) {
    return undefined;
  }
  const firstBar = pressedBarIndexOf(barSeries, firstPressMs);
  const secondBar = pressedBarIndexOf(barSeries, secondPressMs);
  if (firstBar === undefined || secondBar === undefined) {
    return undefined;
  }
  const from = Math.min(firstBar, secondBar);
  const to = Math.max(firstBar, secondBar);
  if (from !== to) {
    return bars.slice(from, to + 1);
  }
  if (to < bars.length - 1) {
    return bars.slice(from, to + 2);
  }
  return bars.slice(Math.max(0, from - 1), to + 1);
}

/**
 * The loaded source bars a stored pattern copies, both ends included. Undefined while the source starts
 * before the loaded bars or holds none of them; a source ending past the loaded bars stops at the newest one.
 */
function sourceBarsOf(barSeries: TimeModel, firstTimeMs: number, lastTimeMs: number): readonly RenderBar[] | undefined {
  const { bars } = barSeries;
  const firstIndex = barIndexHoldingInstant(barSeries, firstTimeMs);
  if (firstIndex === undefined || firstIndex >= bars.length) {
    return undefined;
  }
  const lastIndexAtMost = bars.length - 1;
  const lastIndex = Math.min(barIndexHoldingInstant(barSeries, lastTimeMs) ?? firstIndex, lastIndexAtMost);
  return bars.slice(firstIndex, Math.max(firstIndex, lastIndex) + 1);
}

/** The fractional slot of an instant, or undefined before the loaded bars or with none loaded. */
function slotOf(barSeries: TimeModel, timeMs: number): number | undefined {
  const slot = fractionalSlotOf(barSeries, timeMs);
  return Number.isFinite(slot) && slot >= 0 ? slot : undefined;
}

/** The index of the bar whose slot holds an instant, or undefined before the loaded bars. */
function barIndexHoldingInstant(barSeries: TimeModel, timeMs: number): number | undefined {
  const slot = slotOf(barSeries, timeMs);
  return slot === undefined ? undefined : Math.floor(slot);
}

/** The bar a placement press takes: the nearest loaded bar, clamped to the newest while the press sits past it. */
function pressedBarIndexOf(barSeries: TimeModel, timeMs: number): number | undefined {
  const slot = slotOf(barSeries, timeMs);
  if (slot === undefined) {
    return undefined;
  }
  return Math.min(Math.round(slot), barSeries.bars.length - 1);
}

/** The copy of the source bars, in drawn order and at the prices one stretch of the pane draws them. */
function frameOf(
  source: readonly RenderBar[],
  placement: BarsPatternPlacement,
  options: BarsPatternOptions,
): BarsPatternFrame | undefined {
  const [sourceFirstBar] = source;
  const sourceLastBar = source[source.length - 1];
  if (sourceFirstBar === undefined || sourceLastBar === undefined) {
    return undefined;
  }
  const modePrice = MODE_PRICES[options.mode];
  const { highest, lowest } = sourceRangeOf(source);
  const range = highest - lowest;
  const scale = range === 0 ? 1 : (placement.end.price - placement.start.price) / range;
  const turnPrice = priceTurnOf(highest, lowest, options);
  const sourceFirstMode = modePrice(sourceFirstBar);
  const sourceLastMode = modePrice(sourceLastBar);
  const sourceFirst = turnPrice(sourceFirstMode);
  const sourceLast = turnPrice(sourceLastMode);
  // Flipped draws the source's bars backwards, so the copy's first drawn bar is the source's last.
  const first = options.flipped ? sourceLast : sourceFirst;
  const last = options.flipped ? sourceFirst : sourceLast;
  // With neither switch the copy's last bar stands at its start price plus the mode prices' stretch;
  // exactly one switch turns the copy where it stands, drawing it from there back to its start price.
  const unswitchedLastPrice = placement.start.price + scale * (sourceLastMode - sourceFirstMode);
  const turned = options.mirrored !== options.flipped;
  const startPrice = turned ? unswitchedLastPrice : placement.start.price;
  const drawnPrice = (price: number): number => startPrice + scale * (turnPrice(price) - first);
  const ordered = options.flipped ? [...source].reverse() : [...source];
  return {
    mode: options.mode,
    first,
    last,
    firstPrice: startPrice,
    lastPrice: startPrice + scale * (last - first),
    range,
    scale,
    turned,
    bars: ordered.map((bar) => drawnBarOf(bar, options.mode, drawnPrice)),
  };
}

/** A source price as the copy reads it: about the middle of the range while the drawing is mirrored. */
function priceTurnOf(highest: number, lowest: number, options: BarsPatternOptions): (price: number) => number {
  if (!options.mirrored) {
    return (price) => price;
  }
  const middle = (highest + lowest) / 2;
  return (price) => 2 * middle - price;
}

/** The highest high and the lowest low of the source bars, which the copy's range and mirror turn are read from. */
function sourceRangeOf(source: readonly RenderBar[]): { readonly highest: number; readonly lowest: number } {
  let highest = -Infinity;
  let lowest = Infinity;
  for (const bar of source) {
    highest = Math.max(highest, bar.high);
    lowest = Math.min(lowest, bar.low);
  }
  return { highest, lowest };
}

/** One source bar at the prices the copy draws it: its box's two prices, or its line's one price. */
function drawnBarOf(bar: RenderBar, mode: BarsPatternMode, drawnPrice: (price: number) => number): PatternBar {
  const prices = barPricesOf(bar, mode).map(drawnPrice);
  return { low: Math.min(...prices), high: Math.max(...prices) };
}

/** The source prices one bar contributes: the two of its box, or the one price its line stands at. */
function barPricesOf(bar: RenderBar, mode: BarsPatternMode): readonly number[] {
  if (mode === 'bars') {
    return [bar.low, bar.high];
  }
  if (mode === 'openClose') {
    return [bar.open, bar.close];
  }
  return [MODE_PRICES[mode](bar)];
}

/** The source anchor of a bar: its open instant and its close, which the copy reads only the instant of. */
function sourceAnchorOf(bar: RenderBar): TimePriceAnchor {
  return { timeMs: barTimeMsOf(bar), price: bar.close };
}

/** The instant a bar prints at, in whole milliseconds. */
function barTimeMsOf(bar: RenderBar): number {
  return bar.time * MS_PER_SECOND;
}

/**
 * The price 5 percent of the pane's height above `price`: read on the pane, so the raise holds on a
 * logarithmic or inverted price scale, and kept at `price` while the scale cannot place it.
 */
function priceRaisedAbove(host: ChartToolHost, price: number): number {
  const paneHeight = host.geometry.viewport().chartRect.height;
  const raisedY = host.geometry.priceToY(price) - paneHeight * PLACEMENT_RAISE_SHARE;
  const raisedPrice = host.geometry.yToPrice(raisedY);
  return Number.isFinite(raisedPrice) ? raisedPrice : price;
}
