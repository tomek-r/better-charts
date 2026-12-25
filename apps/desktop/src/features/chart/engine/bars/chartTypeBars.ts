import type { Candle } from '../../../../shared/bridge/types';
import type { BarStyleAppearance } from '../barStyle/barStyleAppearance';
import { chartTypeAppearanceOf, type ChartTypeAppearance } from '../barStyle/chartTypeAppearance';
import { olderCandles, onlyNewestChanged, sameCandle, sameCandles, sameChartType } from './chartTypeBaseCandles';
import { HistoryViewportMode } from './historyViewportMode';
import { MS_PER_SECOND } from '../../../../shared/time/units';

/**
 * How long a burst of live candles waits before it asks for the chart type's bars again. A tick storm costs one
 * request per window, and the request reads the candles the chart holds at that moment, so the newest candle of
 * the burst is always the one drawn.
 */
const LIVE_REQUEST_DELAY_MS = 250;

/** What the app gives the engine for a chart type: the bars it draws from the chart's own candles. */
export interface ChartTypeBarsPort {
  /**
   * The bars `appearance` draws from `candles`, as candles the chart can draw: their times order the bars, and
   * the prices stay the broker's own decimal text.
   */
  transform(candles: readonly Candle[], appearance: ChartTypeAppearance): Promise<readonly Candle[]>;
}

/** Where a replacement of the chart's history puts the pane afterwards. */
export interface ChartTypeReplaceOptions {
  readonly timeframe?: string;
  readonly viewportMode: HistoryViewportMode;
}

/** Where the source writes the bars it got: the chart's own history seams. */
export interface ChartTypeBarSink {
  /** Replaces the chart's whole history, exactly as an accepted snapshot does. */
  replace(candles: readonly Candle[], options: ChartTypeReplaceOptions): void;
  /** Writes the newest bar only, which an answer that moved nothing older needs. */
  writeLastBar(candle: Candle): void;
  /** Reports that no older base candles are left, so the chart stops asking for pages. */
  historyEnded(): void;
}

interface ChartTypeBarSourceOptions {
  /** The app's transform; without one the chart keeps drawing its base candles. */
  readonly port: ChartTypeBarsPort | undefined;
  readonly sink: ChartTypeBarSink;
}

/**
 * The chart's base candles, and the bars a chart type draws from them while one is the bar style.
 *
 * The chart keeps the candles the broker sent, because the command that draws bricks or lines reads them; the
 * bars the chart shows are the answer, and every history seam of the chart (a replaced window, a page of older
 * candles, a live candle) is routed here first. The last request wins: an answer a later request replaced is
 * dropped, and a failed answer leaves the base candles standing rather than a bar nobody drew.
 */
export class ChartTypeBarSource {
  /**
   * The chart's own candles, held as a mutable array the source owns — a copy of every window it is given — so a live
   * candle moves the newest bar in place rather than copying the whole window on every tick.
   */
  private base: Candle[] = [];
  private timeframe: string | undefined;
  /** The chart type on screen, or null while the chart draws its own candles. */
  private appearance: ChartTypeAppearance | null = null;
  /** The bars the chart holds, which decide whether an answer replaces them or moves the newest one. */
  private drawn: readonly Candle[] = [];
  /** Set by a new window, a page or a style change: the next answer rewrites the whole history. */
  private replacePending = false;
  /** Where the base replacement put the pane, which the answer that replaces it first carries over. */
  private viewportMode: HistoryViewportMode = HistoryViewportMode.BarsFromEnd;
  private requestId = 0;
  /** Whether the newest request is unanswered: a live candle waits for that answer instead of dropping it. */
  private inFlight = false;
  /** Set by a live candle that came while a request was unanswered. */
  private liveRequestOwed = false;
  /** Called once the bars of the newest replacement are on screen. */
  private onBarsDrawn: (() => void) | undefined;
  private timer: number | undefined;
  private loggedFailure = false;

  constructor(private readonly options: ChartTypeBarSourceOptions) {}

  /** Whether the chart shows a chart type's bars rather than its base candles. */
  get drawsOwnBars(): boolean {
    return this.appearance !== null;
  }

  /** Whether base candles are held but the chart type draws no bar from them yet, so only older candles can show one. */
  get drewNoBars(): boolean {
    return this.appearance !== null && !this.replacePending && this.base.length > 0 && this.drawn.length === 0;
  }

  /** The oldest base candle in the chart's own seconds, which the paging asks its next page before. */
  oldestBarTimeSeconds(): number | undefined {
    const oldest = this.base[0];
    return oldest === undefined ? undefined : Math.floor(oldest.timeMs / MS_PER_SECOND);
  }

  /** The newest `limit` of the chart's own candles, copied so a later live candle cannot move them. */
  newestCandles(limit: number): readonly Candle[] {
    if (limit <= 0) {
      return [];
    }
    return this.base.slice(-limit);
  }

  /**
   * Calls `callback` once the bars of the history handed over last are on screen: at once unless the chart type
   * is still computing them. A later callback replaces one still waiting.
   */
  afterBarsDrawn(callback: () => void): void {
    if (this.appearance === null || !this.replacePending) {
      callback();
      return;
    }
    this.onBarsDrawn = callback;
  }

  /** The base candles that draw about `bars` of the chart's bars, at the rate the ones on screen were drawn. */
  baseBarsFor(bars: number): number {
    if (this.appearance === null) {
      return bars;
    }
    if (this.drawn.length === 0) {
      return Math.max(bars, this.base.length);
    }
    return Math.ceil((bars * this.base.length) / this.drawn.length);
  }

  /** The chart's bar style changed; a chart type asks for its bars and a standard style brings the candles back. */
  setAppearance(appearance: BarStyleAppearance): void {
    // Without the app's transform the chart keeps drawing its own candles, whatever style the settings ask for.
    const next = this.options.port === undefined ? null : chartTypeAppearanceOf(appearance);
    if (sameChartType(next, this.appearance)) {
      return;
    }
    const wasChartType = this.appearance !== null;
    this.appearance = next;
    this.cancelTimer();
    // An answer still in flight draws the style that just left.
    this.dropRequest();
    if (next === null) {
      if (wasChartType) {
        this.showBaseCandles();
      }
      return;
    }
    // The style changed under the bars on screen, so the answer keeps the view where the user left it.
    this.viewportMode = HistoryViewportMode.BarsFromEnd;
    this.replacePending = true;
    this.request();
  }

  /**
   * Keeps a replaced window of base candles and asks for the bars it draws. Answers whether the chart type
   * draws the bars, which leaves the candles to the source instead of the chart.
   */
  replace(candles: readonly Candle[], options: ChartTypeReplaceOptions): boolean {
    // The source moves the newest candle in place, so it holds a copy of the window rather than the chart's own array.
    this.base = [...candles];
    this.timeframe = options.timeframe;
    this.viewportMode = options.viewportMode;
    this.drawn = [];
    if (this.appearance === null) {
      return false;
    }
    this.replacePending = true;
    this.request();
    return true;
  }

  /**
   * Keeps a page of older base candles and asks for the bars again, because an older page can add lines or
   * bricks to the front. Answers whether the chart type draws the bars.
   */
  prepend(candles: readonly Candle[], complete: boolean): boolean {
    const older = olderCandles(this.base, candles);
    this.base = older.length === 0 ? this.base : [...older, ...this.base];
    if (this.appearance === null) {
      return false;
    }
    if (older.length === 0 || !complete) {
      this.options.sink.historyEnded();
    }
    if (older.length > 0) {
      this.replacePending = true;
      this.request();
    }
    return true;
  }

  /** Keeps one live base candle and asks for the bars again, once per burst. Answers whether it draws them. */
  update(candle: Candle): boolean {
    if (!this.takeLiveCandle(candle)) {
      return this.drawsOwnBars;
    }
    if (this.appearance === null) {
      return false;
    }
    this.scheduleRequest();
    return true;
  }

  /**
   * Folds one live candle into the base candles in place: appended while it is newer than the newest, replacing the
   * newest bar while it is that very bar, and dropped while it is older. Answers whether it moved anything.
   */
  private takeLiveCandle(candle: Candle): boolean {
    const newestIndex = this.base.length - 1;
    const newest = this.base[newestIndex];
    if (newest === undefined) {
      this.base.push(candle);
      return true;
    }
    if (candle.timeMs > newest.timeMs) {
      this.base.push(candle);
      return true;
    }
    if (candle.timeMs !== newest.timeMs || sameCandle(newest, candle)) {
      return false;
    }
    this.base[newestIndex] = candle;
    return true;
  }

  destroy(): void {
    this.cancelTimer();
    this.dropRequest();
    this.appearance = null;
    this.base = [];
    this.drawn = [];
    this.onBarsDrawn = undefined;
  }

  /** Asks at once, which a new window, a page or a style change is worth: none of them arrives in a burst. */
  private request(): void {
    this.cancelTimer();
    this.send();
  }

  /**
   * Asks once the burst of live candles is over: a request already scheduled reads the newest candles itself.
   * An unanswered request is waited for, because dropping it would keep every answer slower than the burst off
   * the chart.
   */
  private scheduleRequest(): void {
    if (this.timer !== undefined) {
      return;
    }
    this.timer = window.setTimeout(() => {
      this.timer = undefined;
      if (this.inFlight) {
        this.liveRequestOwed = true;
        return;
      }
      this.send();
    }, LIVE_REQUEST_DELAY_MS);
  }

  private send(): void {
    const { port } = this.options;
    const appearance = this.appearance;
    if (port === undefined || appearance === null || this.base.length === 0) {
      return;
    }
    this.inFlight = true;
    this.liveRequestOwed = false;
    this.requestId += 1;
    const id = this.requestId;
    // The port reads a copy, because the base moves its newest candle in place while the request is in flight.
    port.transform([...this.base], appearance).then(
      (bars) => {
        if (id === this.requestId) {
          this.inFlight = false;
          this.applyBars(bars);
          this.sendOwedLiveRequest();
        }
      },
      (error: unknown) => {
        if (id === this.requestId) {
          this.inFlight = false;
          this.fail(error);
          this.sendOwedLiveRequest();
        }
      },
    );
  }

  /** Asks for the bars of a live candle that came while the answer this request waited for was still on its way. */
  private sendOwedLiveRequest(): void {
    if (!this.liveRequestOwed) {
      return;
    }
    this.liveRequestOwed = false;
    this.scheduleRequest();
  }

  /** Draws an answer: the whole history when older bars moved or appeared, the newest bar when only it moved. */
  private applyBars(bars: readonly Candle[]): void {
    this.loggedFailure = false;
    if (!this.replacePending && sameCandles(this.drawn, bars)) {
      return;
    }
    const wholeChart = this.replacePending || !onlyNewestChanged(this.drawn, bars);
    this.replacePending = false;
    this.drawn = bars;
    const newest = bars[bars.length - 1];
    if (wholeChart) {
      this.options.sink.replace(bars, { timeframe: this.timeframe, viewportMode: this.takeViewportMode() });
      this.notifyBarsDrawn();
      return;
    }
    if (newest !== undefined) {
      this.options.sink.writeLastBar(newest);
    }
  }

  /** The mode the next replacement carries, after which the newer ones keep the view. */
  private takeViewportMode(): HistoryViewportMode {
    const mode = this.viewportMode;
    this.viewportMode = HistoryViewportMode.BarsFromEnd;
    return mode;
  }

  /** Puts the base candles back on the chart, which a standard style and a refused answer both ask for. */
  private showBaseCandles(): void {
    this.drawn = [];
    this.replacePending = false;
    if (this.base.length === 0) {
      this.notifyBarsDrawn();
      return;
    }
    const viewportMode = HistoryViewportMode.BarsFromEnd;
    // The chart keeps the array it is handed, so it gets a copy rather than the base a live candle moves in place.
    this.options.sink.replace([...this.base], { timeframe: this.timeframe, viewportMode });
    this.notifyBarsDrawn();
  }

  /** Leaves the base candles on the chart and reports the failure once per streak, never once per request. */
  private fail(error: unknown): void {
    if (!this.loggedFailure) {
      this.loggedFailure = true;
      console.error('Chart type bars could not be computed:', error);
    }
    this.showBaseCandles();
  }

  /** Hands the callback waiting for the bars of the history last handed over its answer. */
  private notifyBarsDrawn(): void {
    const callback = this.onBarsDrawn;
    this.onBarsDrawn = undefined;
    callback?.();
  }

  /** Drops the answer in flight, which the request that follows must not be taken for. */
  private dropRequest(): void {
    this.requestId += 1;
    this.inFlight = false;
    this.liveRequestOwed = false;
  }

  private cancelTimer(): void {
    if (this.timer !== undefined) {
      window.clearTimeout(this.timer);
      this.timer = undefined;
    }
  }
}
