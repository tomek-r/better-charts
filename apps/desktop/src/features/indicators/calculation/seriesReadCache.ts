import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { IndicatorSeriesSource } from '../../chart/engine/indicators/indicatorSeriesSource';
import { IndicatorSeriesRead } from './indicatorSeriesRead';
import type { SeriesReadPlan } from './seriesPages';

/** The reads every chart holds, by the source it reads through and by the key of the read it holds. */
const seriesReadsBySource = new WeakMap<IndicatorSeriesSource, Map<string, SharedSeriesRead>>();

/** Separates a read's symbol from its timeframe: neither a symbol nor a timeframe carries it. */
const READ_KEY_SEPARATOR = '\u0000';

/**
 * The place of one read in a chart's set. The chart's own candles and another symbol's never share one, even
 * when they read the same timeframe.
 */
function seriesReadKey(symbol: string | undefined, timeframe: string): string {
  return `${symbol ?? ''}${READ_KEY_SEPARATOR}${timeframe}`;
}

/**
 * One chart's read of a timeframe, or of another symbol's candles on it, shared by every indicator that draws
 * it: they see the same candles and only the one read asks the host. The last indicator to give it up drops it.
 */
export class SharedSeriesRead {
  private readonly arrivals = new Set<() => void>();
  private readonly read: IndicatorSeriesRead;
  private readonly key: string;

  constructor(
    private readonly source: IndicatorSeriesSource,
    readonly timeframe: string,
    private readonly plan: SeriesReadPlan,
    symbol?: string,
  ) {
    this.key = seriesReadKey(symbol, timeframe);
    this.read = new IndicatorSeriesRead(source, () => this.announce(), symbol);
    this.read.start(plan);
  }

  /**
   * Whether the candles this read asked for cover `nextPlan` too: both are one newest page, and the one this
   * read asked for is at least as large. A higher timeframe's read then stays valid when another chart
   * timeframe over the same symbol asks for a window no wider than the one it already holds.
   */
  coversHigherPlan(nextPlan: SeriesReadPlan): boolean {
    return this.plan.kind === 'newest' && nextPlan.kind === 'newest' && this.plan.pages[0] >= nextPlan.pages[0];
  }

  /** The candles read so far, oldest first, the lower bar the chart's live bars build following them. */
  get bars(): readonly RenderBar[] {
    return this.read.bars;
  }

  /** The chart's bars moved on, and a higher timeframe's forming bucket is grouped from them. */
  followHigherBars(chartBars: readonly RenderBar[]): void {
    this.read.followHigherBars(chartBars);
  }

  /** The chart's bars moved on, and a lower timeframe's forming bar is built from them. */
  followLowerBars(chartBars: readonly RenderBar[], previous: RenderBar): void {
    this.read.followLowerBars(chartBars, previous);
  }

  /** Refreshes the newest two candles when a non-partitioning chart enters a new higher-timeframe bucket. */
  followHigherClose(chartBarTimeSeconds: number): void {
    this.read.followHigherClose(chartBarTimeSeconds);
  }

  /**
   * The chart's newest bar entered a bar of this read's timeframe, so a read of another symbol asks once for
   * that symbol's newest two candles; a tick inside the bar it already read asks for nothing.
   */
  followOtherSymbolClose(chartBarTimeSeconds: number): void {
    this.read.followOtherSymbolClose(chartBarTimeSeconds);
  }

  /** Draws again once candles arrived, until this indicator gives the read up. */
  listen(arrival: () => void): void {
    this.arrivals.add(arrival);
  }

  /** Stops drawing `arrival`, dropping the read once no indicator draws it any more. */
  release(arrival: () => void): void {
    this.arrivals.delete(arrival);
    if (this.arrivals.size > 0) {
      return;
    }
    const reads = seriesReadsBySource.get(this.source);
    if (reads?.get(this.key) === this) {
      reads.delete(this.key);
    }
    this.read.dispose();
  }

  /** Stops listening for candles and drops the ones held. */
  dispose(): void {
    this.read.dispose();
  }

  /** Draws for every indicator of this timeframe, once a read answered. */
  private announce(): void {
    for (const arrival of [...this.arrivals]) {
      arrival();
    }
  }
}

/** The reads the chart behind `source` holds: an empty set of them while it holds none. */
function readsOf(source: IndicatorSeriesSource): Map<string, SharedSeriesRead> {
  const reads = seriesReadsBySource.get(source);
  if (reads !== undefined) {
    return reads;
  }
  const empty = new Map<string, SharedSeriesRead>();
  seriesReadsBySource.set(source, empty);
  return empty;
}

/**
 * The chart's read of `timeframe` — or, when `symbol` is given, its read of that symbol's candles on it —
 * started on `plan` only when this is the first indicator to read it: every later indicator of that read is
 * handed the candles already read and sends no request of its own.
 */
export function acquireSeriesRead(
  source: IndicatorSeriesSource,
  timeframe: string,
  plan: SeriesReadPlan,
  arrival: () => void,
  symbol?: string,
): SharedSeriesRead {
  const reads = readsOf(source);
  const key = seriesReadKey(symbol, timeframe);
  const known = reads.get(key);
  if (known !== undefined) {
    known.listen(arrival);
    return known;
  }
  const started = new SharedSeriesRead(source, timeframe, plan, symbol);
  started.listen(arrival);
  reads.set(key, started);
  return started;
}

/** Drops every read of the chart behind `source`: the candles they hold belong to a history it replaced. */
export function dropSeriesReads(source: IndicatorSeriesSource): void {
  const reads = seriesReadsBySource.get(source);
  if (reads === undefined) {
    return;
  }
  seriesReadsBySource.delete(source);
  for (const shared of reads.values()) {
    shared.dispose();
  }
}

/**
 * Drops the chart's one read of `timeframe` — of `symbol`'s candles on it when given — so a read started on the
 * same key asks the host afresh instead of handing back the candles a plan too narrow for it left.
 */
export function dropSeriesRead(source: IndicatorSeriesSource, timeframe: string, symbol?: string): void {
  const reads = seriesReadsBySource.get(source);
  const key = seriesReadKey(symbol, timeframe);
  const shared = reads?.get(key);
  if (reads === undefined || shared === undefined) {
    return;
  }
  reads.delete(key);
  shared.dispose();
}
