import type { Candle } from '../../../shared/bridge/types';
import { toRenderBar, type RenderBar } from '../../chart/engine/bars/renderBar';
import type {
  IndicatorSeriesAnswer,
  IndicatorSeriesQuery,
  IndicatorSeriesSource,
} from '../../chart/engine/indicators/indicatorSeriesSource';
import { higherTimeframeBarTime, withFormingBucket } from './higherTimeframeBars';
import { LiveKeyedRead } from './liveKeyedRead';
import type { SeriesReadPlan } from './seriesPages';
import { MS_PER_SECOND } from '../../../shared/time/units';

/** The bridge's key charset is `[A-Za-z0-9_:-]`, so a read's key needs no escaping. */
const SERIES_KEY_PREFIX = 'calculation';
/** The candles one closed bar asks for: the bar that just closed, and the one forming after it. */
const CLOSED_BAR_CANDLES = 2;

/** The candles of a page as bars; a candle the chart cannot draw is left out, as a history page does. */
function pageBarsOf(candles: readonly Candle[]): readonly RenderBar[] {
  const bars: RenderBar[] = [];
  for (const candle of candles) {
    const bar = toRenderBar(candle);
    if (bar !== null) {
      bars.push(bar);
    }
  }
  return bars;
}

/** The candles held with the newest page written over the ones it replaces. */
function withNewestPage(bars: readonly RenderBar[], page: readonly RenderBar[]): readonly RenderBar[] {
  return [...bars.filter((bar) => bar.time < page[0].time), ...page];
}

/** The candles held with an older page put in front of the ones it precedes. */
function withOlderPage(bars: readonly RenderBar[], page: readonly RenderBar[]): readonly RenderBar[] {
  const oldestHeld = bars[0]?.time ?? Number.POSITIVE_INFINITY;
  return [...page.filter((bar) => bar.time < oldestHeld), ...bars];
}

/** The lower bar `start` opens, priced at the newest price the chart's bar carries. */
function openingLowerBar(start: number, chartBar: RenderBar, volumeGrowth: number): RenderBar {
  const price = chartBar.close;
  return { time: start, open: price, high: price, low: price, close: price, volume: volumeGrowth };
}

/** The lower bar so far, grown by the chart bar's newest price and by the volume it gained since. */
function extendedLowerBar(lowerBar: RenderBar, chartBar: RenderBar, volumeGrowth: number): RenderBar {
  return {
    time: lowerBar.time,
    open: lowerBar.open,
    high: Math.max(lowerBar.high, chartBar.close),
    low: Math.min(lowerBar.low, chartBar.close),
    close: chartBar.close,
    volume: lowerBar.volume + volumeGrowth,
  };
}

/**
 * The volume the chart bar gained since `folded` was the bar its volume was last counted on: all of its volume
 * on a chart bar the lower bar has not seen before.
 */
function volumeGrowthOf(chartBar: RenderBar, folded: RenderBar | null): number {
  if (folded === null || folded.time !== chartBar.time) {
    return chartBar.volume;
  }
  return Math.max(0, chartBar.volume - folded.volume);
}

/**
 * One indicator's read of another timeframe's candles. It asks for the plan's pages newest first, walks back
 * while the candles it holds still end short of the chart's oldest one, and then keeps them current from the
 * chart's own bars: a higher timeframe's forming bucket is grouped from them, so a live tick and a bucket close
 * both ask the host for nothing. A lower timeframe's forming bar takes the chart's newest price, so a live tick
 * asks for nothing either, and the bar it closes asks once for the two newest candles; when one of those opens
 * the forming bar, the broker's candle takes it over, so later ticks extend it. A read that names another
 * symbol builds no bar from the chart's own, which belong to another instrument: it holds the candles it read
 * and asks for the newest two once the chart opens a bar of its timeframe, as does a higher timeframe's read
 * whose buckets the chart's own bars straddle, such as `M15`'s on an `M7` or tick chart. A read the bridge
 * cannot answer keeps the candles it already holds and asks for nothing more.
 */
export class IndicatorSeriesRead extends LiveKeyedRead<IndicatorSeriesQuery, IndicatorSeriesAnswer> {
  private plan: SeriesReadPlan | null = null;
  private heldBars: readonly RenderBar[] = [];
  private pagesLeft: readonly number[] = [];
  /** Whether an older page is still asked for: a live refresh in between must not cancel that walk. */
  private walkingBack = false;
  /** The lower bar built from the chart's live bars, and the chart bar its volume was last counted on. */
  private formingLowerBar: RenderBar | null = null;
  private foldedChartBar: RenderBar | null = null;
  /** The bar of this read's timeframe the newest candle read belongs to, so only a later bar asks again. */
  private requestedBarStart: number | null = null;

  constructor(
    source: IndicatorSeriesSource,
    /** Called once candles arrived, so the indicator draws them. */
    private readonly arrived: () => void,
    /** The symbol this read asks for; absent reads the chart's own symbol. */
    private readonly symbol?: string,
  ) {
    super(SERIES_KEY_PREFIX, source);
  }

  /** The timeframe this read asks for; null before it started. */
  get timeframe(): string | null {
    return this.plan?.timeframe ?? null;
  }

  /**
   * The candles read so far, oldest first; the lower bar the chart's live bars build replaces the held candle
   * of its own time, or follows them when it is newer.
   */
  get bars(): readonly RenderBar[] {
    const forming = this.formingLowerBar;
    if (forming === null) {
      return this.heldBars;
    }
    const newestHeld = this.heldBars.at(-1);
    if (newestHeld !== undefined && newestHeld.time > forming.time) {
      return this.heldBars;
    }
    if (newestHeld !== undefined && newestHeld.time === forming.time) {
      return [...this.heldBars.slice(0, -1), forming];
    }
    return [...this.heldBars, forming];
  }

  /**
   * Asks for `plan`'s pages again, from the newest one. The candles held stay on screen until the answer
   * overwrites them, so a settings change does not blank the values; a new history drops the whole read.
   */
  start(plan: SeriesReadPlan): void {
    this.listen();
    this.plan = plan;
    this.pagesLeft = plan.pages.slice(1);
    this.requestedBarStart = null;
    this.walkingBack = false;
    this.requestPage(plan.pages[0], null);
  }

  /**
   * Follows the chart's bars for a higher timeframe: the bucket the chart still draws is grouped from them and
   * the closed one stays as they left it, so neither a tick nor a bucket close asks the host for anything.
   */
  followHigherBars(chartBars: readonly RenderBar[]): void {
    // The chart's bars are its own symbol's, so they never group another symbol's candles.
    if (this.symbol !== undefined) {
      return;
    }
    const timeframe = this.timeframe;
    if (timeframe === null || this.heldBars.length === 0) {
      return;
    }
    this.heldBars = withFormingBucket(this.heldBars, chartBars, timeframe);
  }

  /**
   * Follows the chart's bars for a lower timeframe, building its forming bar from them. `previous` is the chart
   * bar the last update carried: once the chart opens a bar in a later lower bucket, the lower bar being built
   * closed, and only the broker's own candles can say what the ticks this read never saw did inside it.
   */
  followLowerBars(chartBars: readonly RenderBar[], previous: RenderBar): void {
    // The chart's bars are its own symbol's, so they never build another symbol's lower bar.
    if (this.symbol !== undefined) {
      return;
    }
    const timeframe = this.timeframe;
    const chartBar = chartBars.at(-1);
    if (timeframe === null || chartBar === undefined) {
      return;
    }
    const start = higherTimeframeBarTime(timeframe, chartBar.time);
    if (start > higherTimeframeBarTime(timeframe, previous.time)) {
      this.formingLowerBar = null;
      this.foldedChartBar = null;
      this.requestPage(CLOSED_BAR_CANDLES, null);
    }
    this.formingLowerBar = this.formingLowerBarFor(start, chartBar, previous);
    this.foldedChartBar = chartBar;
  }

  /**
   * Follows the chart's bars for another symbol: the bar the newest page read already holds is never asked for
   * again, so once the chart's newest bar opens a bar of this read's timeframe, the read asks once for that
   * symbol's newest two candles; a tick inside the same bar asks for nothing.
   */
  followOtherSymbolClose(chartBarTimeSeconds: number): void {
    if (this.symbol !== undefined && !this.walkingBack) {
      this.requestNewestOnBucketChange(chartBarTimeSeconds);
    }
  }

  /**
   * Refreshes the newest two candles once the chart enters a new bucket of a higher timeframe whose bars the
   * chart's own bars cannot group into (such as `M15` on an `M7` or tick chart).
   */
  followHigherClose(chartBarTimeSeconds: number): void {
    if (this.symbol === undefined && !this.walkingBack) {
      this.requestNewestOnBucketChange(chartBarTimeSeconds);
    }
  }

  /** Drops the plan, the candles it held and the lower bar built here, so a read started again asks afresh. */
  protected dropHeld(): void {
    this.plan = null;
    this.heldBars = [];
    this.pagesLeft = [];
    this.formingLowerBar = null;
    this.foldedChartBar = null;
    this.requestedBarStart = null;
    this.walkingBack = false;
  }

  /** Writes the answered candles over the ones they replace, then walks back while the range is still short. */
  protected readAnswer(answer: IndicatorSeriesAnswer): void {
    if (answer.kind === 'unavailable') {
      // Nothing asked for this series again, so the candles held stay the last good ones it gave.
      this.pagesLeft = [];
      this.walkingBack = false;
      return;
    }
    const page = pageBarsOf(answer.candles);
    if (page.length === 0) {
      if (answer.beforeMs !== null) {
        // An older page without candles is the start of the symbol's history, so the walk ends there.
        this.pagesLeft = [];
        this.walkingBack = false;
      }
      return;
    }
    const isNewestPage = answer.beforeMs === null;
    this.heldBars = isNewestPage ? withNewestPage(this.heldBars, page) : withOlderPage(this.heldBars, page);
    if (isNewestPage) {
      this.continueFromBrokerBar();
      this.markNewestBar(page);
    } else {
      // The older page asked for arrived; the next page, if any, starts a new walk from here.
      this.walkingBack = false;
    }
    this.arrived();
    this.walkBack();
  }

  /**
   * Re-seats the forming lower bar on the broker's candle once a newest page holds it: the broker's candle holds
   * the ticks this read never saw, so later ticks extend it, and the chart bar its volume was last counted on
   * stays, so only the volume gained after it is added.
   */
  private continueFromBrokerBar(): void {
    const forming = this.formingLowerBar;
    const newestHeld = this.heldBars.at(-1);
    if (forming === null || newestHeld === undefined || newestHeld.time !== forming.time) {
      return;
    }
    this.formingLowerBar = newestHeld;
  }

  /** Records the bar the newest candle read belongs to, so only a bar after it asks the host for candles again. */
  private markNewestBar(page: readonly RenderBar[]): void {
    const newest = page.at(-1);
    const timeframe = this.timeframe;
    if (newest === undefined || timeframe === null) {
      return;
    }
    const newestStart = higherTimeframeBarTime(timeframe, newest.time);
    if (this.requestedBarStart === null || newestStart > this.requestedBarStart) {
      this.requestedBarStart = newestStart;
    }
  }

  /**
   * The forming lower bar after `chartBar`: the one already forming, the broker's bar opening at `start`, or a
   * new bar priced at the chart bar's newest price.
   */
  private formingLowerBarFor(start: number, chartBar: RenderBar, previous: RenderBar): RenderBar {
    const forming = this.formingLowerBar;
    if (forming !== null && forming.time === start) {
      return extendedLowerBar(forming, chartBar, volumeGrowthOf(chartBar, this.foldedChartBar));
    }
    const newestHeld = this.heldBars.at(-1);
    if (newestHeld !== undefined && newestHeld.time === start) {
      // The broker's bar already holds the older ticks, so only the volume since `previous` is added.
      return extendedLowerBar(newestHeld, chartBar, volumeGrowthOf(chartBar, previous));
    }
    return openingLowerBar(start, chartBar, volumeGrowthOf(chartBar, this.foldedChartBar));
  }

  /** Asks once for the newest two candles when `chartBarTimeSeconds` enters a new bar of this read's timeframe. */
  private requestNewestOnBucketChange(chartBarTimeSeconds: number): void {
    const timeframe = this.timeframe;
    if (timeframe === null) {
      return;
    }
    const start = higherTimeframeBarTime(timeframe, chartBarTimeSeconds);
    const previousStart = this.requestedBarStart;
    this.requestedBarStart = start;
    if (previousStart === null || start <= previousStart) {
      return;
    }
    this.requestPage(CLOSED_BAR_CANDLES, null);
  }

  /** Asks for the next older page while the plan holds one and the oldest chart candle is not reached yet. */
  private walkBack(): void {
    const plan = this.plan;
    const oldestHeld = this.heldBars[0]?.time;
    const pageBars = this.pagesLeft[0];
    if (plan?.kind !== 'paged' || pageBars === undefined || oldestHeld === undefined) {
      return;
    }
    if (oldestHeld * MS_PER_SECOND <= plan.oldestMs) {
      return;
    }
    this.pagesLeft = this.pagesLeft.slice(1);
    this.walkingBack = true;
    this.requestPage(pageBars, oldestHeld * MS_PER_SECOND);
  }

  private requestPage(bars: number | undefined, beforeMs: number | null): void {
    const timeframe = this.plan?.timeframe;
    if (bars === undefined || timeframe === undefined) {
      return;
    }
    const query: IndicatorSeriesQuery = { key: this.key, timeframe, bars, beforeMs };
    this.requestHost(this.symbol === undefined ? query : { ...query, symbol: this.symbol });
  }
}
