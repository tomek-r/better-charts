import type { IChartApi, ISeriesApi, UTCTimestamp } from 'lightweight-charts';
import type { Candle } from '../../../../shared/bridge/types';
import { toRenderBar, type RenderBar } from './renderBar';
import { DEFAULT_TIMEFRAME, timeframeSeconds } from '../../../../shared/bridge/timeframes';
import { isTickBuiltInterval } from '../../../../shared/bridge/chartIntervals';
import {
  candlePointColors,
  candleSeriesColors,
  defaultCandleAppearance,
  hiddenCandleAppearance,
  sameCandleAppearance,
  type CandleAppearance,
} from './candleAppearance';
import { BarStyleSeries, type BarStyleSeriesState } from '../barStyle/barStyleSeries';
import type { BarFootprint } from '../barStyle/volumeFootprint/footprintData';
import { DEFAULT_BAR_STYLE_APPEARANCE, type BarStyleAppearance } from '../barStyle/barStyleAppearance';

/** One bar as the legend shows it, with the colour its body is drawn in; null while the style has none. */
export interface LegendBar {
  readonly bar: RenderBar;
  readonly bodyColor: string | null;
  readonly borderColor?: string | null;
  readonly previous: RenderBar | undefined;
}

/**
 * Owns the renderable bar cache and the series it feeds, so every mutation
 * funnels through one place; `bars` is read-only for everyone else.
 *
 * `replace` applies the timeframe only once the history has been accepted. A
 * rejected history therefore leaves both the bars and the interval untouched,
 * instead of pairing the new interval with the old bars.
 */
export class BarSeriesController {
  private cache: RenderBar[] = [];
  private period = DEFAULT_TIMEFRAME;
  private priceDigits = 2;
  /** The anchor series' candles, which stay hidden while another series paints the bars. */
  private appearance = defaultCandleAppearance();
  /** The style the chart draws the bars in, which hiding their own paint leaves untouched. */
  private barStyleAppearance: BarStyleAppearance = DEFAULT_BAR_STYLE_APPEARANCE;
  /** Whether the bars are hidden, which the object tree's bars row chooses. */
  private barsHidden = false;
  /** Draws every bar style but candles; the anchor keeps the primitives, the price format and the fit. */
  private readonly barStyle: BarStyleSeries;

  constructor(
    private readonly candles: ISeriesApi<'Candlestick'>,
    chart: IChartApi,
  ) {
    // The bars take the anchor's paint order when they are added, so their place does not depend on the
    // order the surface's own series arrive in.
    this.barStyle = new BarStyleSeries(chart, this.candles);
  }

  get bars(): readonly RenderBar[] {
    return this.cache;
  }

  get intervalSeconds(): number {
    return timeframeSeconds(this.period);
  }

  get timeframe(): string {
    return this.period;
  }

  /**
   * Whether the chart builds its bars from ticks: such a bar has no MT5 series behind it, so the
   * previous day close is read from the host's daily candle rather than from the loaded bars.
   */
  get isTickBars(): boolean {
    return isTickBuiltInterval(this.period);
  }

  /** The digits of the price format on the candle series. */
  get pricePrecision(): number {
    return this.priceDigits;
  }

  lastBar(): RenderBar | undefined {
    return this.cache[this.cache.length - 1];
  }

  /**
   * The bar at `index` as the legend shows it, with the colour its body is drawn in, or undefined while
   * the chart holds no bar at that index. The prices are the ones the bar style drew there, which a Heikin
   * Ashi chart keeps until its real prices setting asks otherwise.
   */
  legendBar(index: number): LegendBar | undefined {
    const bar = this.cache[index];
    if (!bar) {
      return undefined;
    }
    const previous = this.cache[index - 1];
    const shown = this.barStyle.legendPrices(index, bar, previous);
    return {
      bar: shown.bar,
      bodyColor: this.barStyle.bodyColor(index, bar, previous),
      borderColor: this.barStyle.borderColor(index, bar, previous),
      previous: shown.previous,
    };
  }

  /**
   * The prices the bar at `index` offers the drawing magnet: none while the bars are hidden and none for
   * an index without a bar.
   */
  magnetPrices(index: number): readonly number[] | undefined {
    const bar = this.cache[index];
    if (bar === undefined || this.barsHidden) {
      return undefined;
    }
    return this.barStyle.magnetPrices(index, bar, this.cache[index - 1]);
  }

  /**
   * The colour the current bar style gives a rising or a falling bar, which the last day change takes; null
   * for a style with no up and down colours, whose legend then keeps its own label colour.
   */
  directionColor(rising: boolean): string | null {
    return this.barStyle.directionColor(rising);
  }

  /** Visible border colour for a rising or falling bar, used as a legend contrast fallback when set. */
  directionBorderColor(rising: boolean): string | null {
    return this.barStyle.directionBorderColor(rising);
  }

  /** Replaces the whole history. Returns false when the input was rejected. */
  replace(candles: readonly Candle[], timeframe: string = DEFAULT_TIMEFRAME): boolean {
    const next = candles.map(toRenderBar);
    if (next.some((bar) => bar === null)) {
      return false;
    }
    const bars = next as RenderBar[];
    if (bars.some((bar, index) => index > 0 && bar.time <= bars[index - 1].time)) {
      return false;
    }
    this.period = timeframe;
    this.cache = bars;
    this.writeAll(bars);
    return true;
  }

  /**
   * Prepends older bars ahead of the cached window and returns how many were
   * added. LWC 5 has no prepend API, so both series are rewritten; the caller
   * must re-anchor the visible range, because every existing bar's logical index
   * moved by the number of bars added.
   *
   * Returns 0 when the input holds nothing strictly older than the cache. That
   * is the end of history, and also what a peer that ignored the pagination
   * anchor looks like, so the caller stops paging either way.
   */
  prepend(candles: readonly Candle[]): number {
    const oldest = this.cache[0];
    if (!oldest) {
      return 0;
    }
    const older: RenderBar[] = [];
    for (const candle of candles) {
      const bar = toRenderBar(candle);
      if (bar === null || bar.time >= oldest.time) {
        return 0;
      }
      if (older.length > 0 && bar.time <= older[older.length - 1].time) {
        return 0;
      }
      older.push(bar);
    }
    if (older.length === 0) {
      return 0;
    }
    const bars = [...older, ...this.cache];
    this.cache = bars;
    this.writeAll(bars);
    return older.length;
  }

  /**
   * Writes one candle, appending or replacing the last bar, and returns whether
   * it appended. Callers must reject a bar older than lastBar() themselves: this
   * funnel deliberately does not re-check staleness, so an older bar would
   * overwrite the newest one.
   */
  apply(bar: RenderBar): boolean {
    const last = this.lastBar();
    const appended = bar.time > (last?.time ?? -Infinity);
    const previous = appended ? last : this.cache[this.cache.length - 2];
    if (appended) {
      this.cache.push(bar);
    } else {
      this.cache[this.cache.length - 1] = bar;
    }
    this.candles.update(this.candleData(bar, previous));
    this.barStyle.updateBar(bar, previous);
    return appended;
  }

  /** Applies a price precision. Returns whether it changed. */
  setPrecision(digits: number): boolean {
    if (digits === this.priceDigits) {
      return false;
    }
    this.priceDigits = digits;
    this.candles.applyOptions({ priceFormat: { type: 'price', precision: digits, minMove: 10 ** -digits } });
    this.barStyle.setPrecision(digits);
    return true;
  }

  /**
   * Draws the chart's bar style. A style with a series of its own paints the bars there, and the anchor
   * hides every candle part: it is kept for the primitives, the price format and the price fit alone.
   * The style is kept too, so showing hidden bars again paints the style the user chose.
   */
  setBarStyle(appearance: BarStyleAppearance): void {
    this.barStyleAppearance = appearance;
    this.barStyle.apply(appearance, this.cache);
    this.applyCandleAppearance(this.anchorAppearance(appearance));
  }

  /**
   * Hides the chart's bars, or shows them again: the candles, or the series drawing any other bar style.
   * The anchor keeps its series either way, because every primitive — the drawings, the quote tags, the
   * countdown and the pointer readout — rides on it.
   */
  setBarsHidden(hidden: boolean): void {
    if (hidden === this.barsHidden) {
      return;
    }
    this.barsHidden = hidden;
    this.barStyle.setHidden(hidden);
    this.applyCandleAppearance(this.anchorAppearance(this.barStyleAppearance));
  }

  /** The bar style series as the test hook shows it: a plain copy, never a chart-library object. */
  barStyleState(): BarStyleSeriesState {
    return this.barStyle.state();
  }

  /** The close the price axis shows of the newest bar, which the Bid and Ask are drawn on; none for real prices. */
  drawnQuoteClose(): number | undefined {
    return this.barStyle.drawnQuoteClose();
  }

  /** The footprint published for the bar at `barTime`, in seconds; none for a bar the host read only part way. */
  footprintOf(barTime: number): BarFootprint | undefined {
    return this.barStyle.footprintOf(barTime);
  }

  /**
   * Draws the footprints the host published for the bars it read whole. A bar the host holds no footprint for
   * keeps drawing as a plain candle, and a republish of the same footprints costs the series no write.
   */
  setFootprints(footprints: readonly BarFootprint[]): void {
    this.barStyle.applyFootprints(footprints, this.cache);
  }

  /**
   * Draws the footprint the host republished for its forming bar: that bar's point alone is written while it is
   * the newest one, so the columns of every other bar keep the paint they already have.
   */
  setFormingFootprint(footprint: BarFootprint): void {
    this.barStyle.applyFormingFootprint(footprint, this.cache);
  }

  /** Removes the bar style series; the surface removes the chart itself. */
  destroy(): void {
    this.barStyle.destroy();
  }

  /**
   * The appearance the anchor draws: the chosen style's candles, or none of them while the bars are
   * hidden or another series paints them.
   */
  private anchorAppearance(barStyle: BarStyleAppearance): CandleAppearance {
    if (this.barsHidden || barStyle.style !== 'candles') {
      return hiddenCandleAppearance();
    }
    return barStyle.candles;
  }

  /**
   * Draws the anchor series' candles with `appearance`. The series colours are always reapplied; the
   * bars are rewritten only when per-point colours are involved, because they are what carries the
   * previous-close colouring into the data.
   */
  private applyCandleAppearance(appearance: CandleAppearance): void {
    if (sameCandleAppearance(appearance, this.appearance)) {
      return;
    }
    const pointsCarryColors = appearance.colorByPreviousClose || this.appearance.colorByPreviousClose;
    this.appearance = appearance;
    this.candles.applyOptions(candleSeriesColors(appearance));
    if (pointsCarryColors) {
      this.writeCandles(this.cache);
    }
  }

  /** Rewrites every series from the whole bar list. */
  private writeAll(bars: readonly RenderBar[]): void {
    this.writeCandles(bars);
    this.barStyle.replaceBars(bars);
  }

  /** Rewrites the candle series; the bar before each one decides the colours it overrides. */
  private writeCandles(bars: readonly RenderBar[]): void {
    this.candles.setData(bars.map((bar, index) => this.candleData(bar, bars[index - 1])));
  }

  private candleData(bar: RenderBar, previous: RenderBar | undefined) {
    return { ...bar, time: bar.time as UTCTimestamp, ...candlePointColors(this.appearance, bar, previous) };
  }
}
