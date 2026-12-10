/**
 * The specs' own reference for the bars a tick-built interval's feed builds: the chart no longer folds ticks, so an
 * expectation about N-tick, seconds and range bars is worked out here, independently of the chart.
 */
import type { RenderBar } from '../../src/features/chart/engine/bars/renderBar';
import { barTimeAfter } from '../../src/features/chart/engine/bars/tickBarTimeline';
import { buildTickBars, tickPrice } from '../../src/features/indicators/calculation/tickBars';
import type { IndicatorTick } from '../../src/shared/bridge/types';
import { MS_PER_SECOND, SECONDS_PER_DAY } from '../../src/shared/time/units';

/** Tick-built bars as a chart can draw them, and the ticks of the bar still forming. */
export interface TickBarTimeline {
  /** Every bar built so far, oldest first, with strictly increasing times. */
  readonly bars: readonly RenderBar[];
  /**
   * Prices the newest bar groups so far, oldest first; empty once its last tick closed
   * it, and always empty for a seconds or range interval, which close on the clock and
   * on the price rather than on a count of ticks.
   */
  readonly formingPrices: readonly number[];
}

/** The grouping an interval carries itself; a range's width still waits for the symbol's tick size. */
type IntervalGrouping =
  | { readonly kind: 'seconds'; readonly seconds: number }
  | { readonly kind: 'ticks'; readonly ticksPerBar: number }
  | { readonly kind: 'range'; readonly rangeTicks: number };

/**
 * The grouping a timeline folds with: the interval's own grouping, and for a range the tick size
 * its width is counted in, which the interval itself does not carry — the symbol does.
 */
export type FoldGrouping =
  | Exclude<IntervalGrouping, { kind: 'range' }>
  | { readonly kind: 'range'; readonly rangeTicks: number; readonly tickSize: number };

/** The grouping `grouping` folds with, or undefined while a range grouping has no tick size to measure it in. */
export function foldGroupingOf(grouping: IntervalGrouping, tickSize: number | undefined): FoldGrouping | undefined {
  if (grouping.kind !== 'range') {
    return grouping;
  }
  if (tickSize === undefined || !Number.isFinite(tickSize) || tickSize <= 0) {
    return undefined;
  }
  return { kind: 'range', rangeTicks: grouping.rangeTicks, tickSize };
}

/** The bar a tick opens: its own price is all of its open, high, low and close. */
function openedBar(timeSeconds: number, price: number): RenderBar {
  return { time: timeSeconds, open: price, high: price, low: price, close: price, volume: 1 };
}

/** The bar with one more tick folded into its high, low, close and count. */
function extendedBar(bar: RenderBar, price: number): RenderBar {
  return {
    ...bar,
    high: Math.max(bar.high, price),
    low: Math.min(bar.low, price),
    close: price,
    volume: bar.volume + 1,
  };
}

/** The broker second an instant of epoch milliseconds falls in. */
function tickSecondsOf(timeMs: number): number {
  return Math.floor(timeMs / MS_PER_SECOND);
}

/**
 * The start of the `secondsPerBar` block holding `tickSeconds`, counted from the start of the
 * tick's own broker day: the grid never shifts when older history loads, and a day's last
 * block may be shorter than its interval.
 */
function blockStartSeconds(tickSeconds: number, secondsPerBar: number): number {
  const dayStart = Math.floor(tickSeconds / SECONDS_PER_DAY) * SECONDS_PER_DAY;
  return dayStart + Math.floor((tickSeconds - dayStart) / secondsPerBar) * secondsPerBar;
}

/** The N-tick timeline `ticks` build, timed so the chart accepts it. */
function tickGroupTimelineOf(ticks: readonly IndicatorTick[], ticksPerBar: number): TickBarTimeline {
  const series = buildTickBars(ticks, ticksPerBar);
  const bars: RenderBar[] = [];
  for (const bar of series.bars) {
    bars.push({ ...bar, time: barTimeAfter(bars[bars.length - 1]?.time, bar.time) });
  }
  return { bars, formingPrices: series.formingPrices };
}

/** Folds a tick of `blockStart` into the seconds bars `bars`: a newer block opens a bar, its own extends it. */
function extendSecondBars(bars: RenderBar[], blockStart: number, price: number): void {
  const newest = bars[bars.length - 1];
  if (newest === undefined || blockStart > newest.time) {
    bars.push(openedBar(blockStart, price));
    return;
  }
  if (blockStart === newest.time) {
    bars[bars.length - 1] = extendedBar(newest, price);
  }
}

/** The bars `ticks` build on the block grid of `secondsPerBar` seconds. */
function secondGroupBarsOf(ticks: readonly IndicatorTick[], secondsPerBar: number): readonly RenderBar[] {
  const bars: RenderBar[] = [];
  if (secondsPerBar < 1) {
    return bars;
  }
  for (const tick of ticks) {
    const price = tickPrice(tick);
    if (price !== null) {
      extendSecondBars(bars, blockStartSeconds(tickSecondsOf(tick.timeMs), secondsPerBar), price);
    }
  }
  return bars;
}

/** The range grouping a range fold measures with: the ticks a bar spans, and the price one of them moves. */
type ResolvedRange = Extract<FoldGrouping, { kind: 'range' }>;

/** An upward break leaves the forming bar by its low and closes it on its high side. */
const UPWARDS = 1;

/** A downward break leaves the forming bar by its high and closes it on its low side. */
const DOWNWARDS = -1;

/** The way a price leaves a range. */
type RangeDirection = typeof UPWARDS | typeof DOWNWARDS;

/** The price one range spans: the ticks a bar counts, each as wide as the symbol's own tick size. */
function rangeSpanOf(range: ResolvedRange): number {
  return range.rangeTicks * range.tickSize;
}

/** The whole ticks between `from` and `to`, so a float's last bit never opens or closes a bar a tick early. */
function ticksBetween(from: number, to: number, tickSize: number): number {
  return Math.round((to - from) / tickSize);
}

/** Whether `range` spans something measurable: ticks to count, each a positive step of price. */
function isMeasurableRange(range: ResolvedRange): boolean {
  return range.rangeTicks >= 1 && Number.isFinite(range.tickSize) && range.tickSize > 0;
}

/** Decimals enough to drop a float's last bits from any price on a tick grid, and few enough to keep every tick. */
const GRID_PRICE_DECIMALS = 12;

/**
 * The price `steps` ranges from `edge` in `direction`: one multiple of the span, never a sum of them, snapped
 * to the tick grid so it equals the decimal price a tick on that bound carries (1.0868, not 1.0868000000000002),
 * which keeps a bar opened on the bound from having its low above its open.
 */
function rangeBound(edge: number, steps: number, direction: RangeDirection, range: ResolvedRange): number {
  const onGrid = Math.round((edge + direction * steps * rangeSpanOf(range)) / range.tickSize) * range.tickSize;
  return Number(onGrid.toFixed(GRID_PRICE_DECIMALS));
}

/**
 * The range a break lands on, counted from the closed bar's far edge: the tick's own bar opens one range
 * past it, and one more for every whole range the break stepped over.
 */
function rangesSteppedOf(tickDistance: number, rangeTicks: number): number {
  return Math.ceil(tickDistance / rangeTicks) - 1;
}

/** The way `price` leaves `forming`'s range, or undefined while it stays inside it, an exact range included. */
function rangeBreakDirection(forming: RenderBar, price: number, range: ResolvedRange): RangeDirection | undefined {
  if (ticksBetween(forming.low, price, range.tickSize) > range.rangeTicks) {
    return UPWARDS;
  }
  return ticksBetween(price, forming.high, range.tickSize) > range.rangeTicks ? DOWNWARDS : undefined;
}

/** An empty bar spanning the range `start` → `end`, which the break skipped over without a tick of its own. */
function fillerBar(start: number, end: number): Omit<RenderBar, 'time'> {
  return { open: start, high: Math.max(start, end), low: Math.min(start, end), close: end, volume: 0 };
}

/** The bar a break's tick opens on `bound`, its own price reaching the other end of it. */
function rangeTickBar(bound: number, price: number): Omit<RenderBar, 'time'> {
  return { open: bound, high: Math.max(bound, price), low: Math.min(bound, price), close: price, volume: 1 };
}

/** `bar` timed at the tick's own second, kept a second past the newest bar already built so the chart takes it. */
function timedBarAfter(bars: readonly RenderBar[], bar: Omit<RenderBar, 'time'>, timeSeconds: number): RenderBar {
  return { ...bar, time: barTimeAfter(bars[bars.length - 1]?.time, timeSeconds) };
}

/**
 * Closes `forming` on the range edge `price` broke, fills every whole range the break stepped over with
 * an empty bar, and opens the tick's own bar on the bound it reached, as the host groups range bars.
 */
function breakRange(
  bars: RenderBar[],
  forming: RenderBar,
  price: number,
  timeSeconds: number,
  direction: RangeDirection,
  range: ResolvedRange,
): void {
  const edge = direction === UPWARDS ? forming.low : forming.high;
  const steps = rangesSteppedOf(Math.abs(ticksBetween(edge, price, range.tickSize)), range.rangeTicks);
  const closingEdge = rangeBound(edge, 1, direction, range);
  bars[bars.length - 1] =
    direction === UPWARDS
      ? { ...forming, high: closingEdge, close: closingEdge }
      : { ...forming, low: closingEdge, close: closingEdge };
  for (let step = 1; step < steps; step += 1) {
    const start = rangeBound(edge, step, direction, range);
    const filler = fillerBar(start, rangeBound(edge, step + 1, direction, range));
    bars.push(timedBarAfter(bars, filler, timeSeconds));
  }
  bars.push(timedBarAfter(bars, rangeTickBar(rangeBound(edge, steps, direction, range), price), timeSeconds));
}

/**
 * Folds one priced range tick into `bars` in place: opens the first bar at `timeSeconds`, extends the
 * forming bar while its range holds the price, else builds the bars the break closes and opens.
 */
function foldRangePriceInto(bars: RenderBar[], price: number, timeSeconds: number, range: ResolvedRange): void {
  const forming: RenderBar | undefined = bars[bars.length - 1];
  if (forming === undefined) {
    bars.push(openedBar(timeSeconds, price));
    return;
  }
  const direction = rangeBreakDirection(forming, price, range);
  if (direction === undefined) {
    bars[bars.length - 1] = extendedBar(forming, price);
    return;
  }
  breakRange(bars, forming, price, timeSeconds, direction, range);
}

/**
 * The timeline `ticks` build for `range`: one bars array grown in place, so a whole series costs its
 * ticks and not its ticks times the bars already built, as a copy per tick would.
 */
function rangeBarsOf(ticks: readonly IndicatorTick[], range: ResolvedRange): TickBarTimeline {
  const bars: RenderBar[] = [];
  if (!isMeasurableRange(range)) {
    return { bars, formingPrices: [] };
  }
  for (const tick of ticks) {
    const price = tickPrice(tick);
    if (price !== null) {
      foldRangePriceInto(bars, price, tickSecondsOf(tick.timeMs), range);
    }
  }
  return { bars, formingPrices: [] };
}

/** The bars `ticks` build for `grouping`, in the order they arrived and timed so the chart accepts them. */
export function tickBarTimeline(ticks: readonly IndicatorTick[], grouping: FoldGrouping): TickBarTimeline {
  if (grouping.kind === 'seconds') {
    // A block start is strictly increasing by construction, so the clock alone times its bar.
    return { bars: secondGroupBarsOf(ticks, grouping.seconds), formingPrices: [] };
  }
  if (grouping.kind === 'range') {
    return rangeBarsOf(ticks, grouping);
  }
  return tickGroupTimelineOf(ticks, grouping.ticksPerBar);
}
