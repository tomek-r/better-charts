import type { IChartApi } from 'lightweight-charts';
import type { Candle } from '../../../../shared/bridge/types';
import type { BarSeriesController } from '../bars/barSeriesController';
import { HistoryViewportMode } from '../bars/historyViewportMode';
import { initialHistoryWindow } from '../bars/initialHistoryWindow';
import { OlderHistoryPager } from '../bars/olderHistoryPager';
import type { IndicatorRuntime } from '../indicators/indicatorRuntime';
import type { ViewportController } from '../viewport/viewportController';

/** How a whole history replaces the series: for which timeframe, and where the pane goes afterwards. */
export interface ReplaceHistoryOptions {
  /** The timeframe the history belongs to; omitted keeps the default one. */
  timeframe?: string;
  viewportMode?: HistoryViewportMode;
}

/** What the chart's history works on: the surface, what it acts through, and who hears about the result. */
export interface ChartHistoryOptions {
  readonly chart: IChartApi;
  readonly view: ViewportController;
  readonly data: BarSeriesController;
  readonly indicators: IndicatorRuntime;
  /** Read on every replacement: the controller builds this collaborator before it can report teardown. */
  readonly isDestroyed: () => boolean;
  /**
   * The oldest bar the next page is asked before, in epoch seconds. A chart type draws bars of its own, so the
   * base candles behind them are the ones a page continues; omitted reads the chart's own oldest bar.
   */
  readonly oldestBarTimeSeconds?: () => number | undefined;
  /** Candles held for the live bar belong to the replaced series; read on call, as the hold is built later. */
  readonly discardHeldCandles: () => void;
  /** Told once the bars changed, so the readouts, overlays and tools catch up. */
  readonly barsChanged: () => void;
  /** Told once a page of older bars was prepended: the last day change and the overlays read those bars too. */
  readonly olderBarsAdded: () => void;
  /**
   * Told once the view holds: at the end of every page taken, and at the end of a replacement whose view was
   * carried over, after the pages that position needs have been asked for. A reader that lines up with the view
   * listens here rather than on `barsChanged`, since the caller of a replacement may still reset the view.
   */
  readonly viewSettled: () => void;
}

/**
 * The chart's history: replacing the whole series, paging older bars in, and how many bars to ask for
 * first. It holds the order those steps run in, since a replaced series invalidates the paging and the
 * candles held for the old one.
 */
export class ChartHistory {
  private readonly pager: OlderHistoryPager;

  constructor(private readonly options: ChartHistoryOptions) {
    const { view, data, indicators } = options;
    this.pager = new OlderHistoryPager({
      isDestroyed: options.isDestroyed,
      isBeforeHistory: () => view.isBeforeHistory(),
      oldestBarTimeSeconds: () => options.oldestBarTimeSeconds?.() ?? data.bars[0]?.time,
      visibleRange: () => view.visibleRange(),
      warmupBars: () => indicators.warmupBars(),
      prependBars: (candles) => indicators.olderBarsAdded(data.prepend(candles)),
      anchorAfterPrepend: (previous, added) => view.anchorAfterPrepend(previous, added),
      olderBarsAdded: options.olderBarsAdded,
      pageTaken: options.viewSettled,
    });
  }

  get onOlderHistoryNeeded(): ((beforeMs: number) => void) | undefined {
    return this.pager.onNeeded;
  }

  set onOlderHistoryNeeded(callback: ((beforeMs: number) => void) | undefined) {
    this.pager.onNeeded = callback;
  }

  replace(candles: readonly Candle[], replaceOptions: ReplaceHistoryOptions = {}): boolean {
    return this.options.view.traced('replaceHistory', () => this.swap(candles, replaceOptions));
  }

  prefetchOlder(): void {
    this.pager.prefetch();
  }

  appendOlder(candles: readonly Candle[], complete: boolean): void {
    this.pager.append(candles, complete);
  }

  /** Bars the pane lacks before its first visible bar for the attached indicators to warm up over. */
  olderBarsMissing(): number {
    return this.pager.olderBarsMissing();
  }

  /** True once no older bar is left to ask for in this history; a replaced series starts a new one. */
  olderBarsEnded(): boolean {
    return this.pager.ended;
  }

  requestIfNeeded(): void {
    this.pager.requestIfNeeded();
  }

  initialBars(): number {
    const { chart, view, indicators } = this.options;
    const scale = chart.timeScale();
    return initialHistoryWindow(
      scale.width(),
      scale.options().barSpacing,
      view.rightMarginBars(),
      indicators.warmupBars(),
    );
  }

  private swap(candles: readonly Candle[], replaceOptions: ReplaceHistoryOptions): boolean {
    const { chart, view, data, indicators, isDestroyed, discardHeldCandles, barsChanged, viewSettled } = this.options;
    const { timeframe, viewportMode = HistoryViewportMode.Reset } = replaceOptions;
    if (isDestroyed()) {
      return false;
    }
    const previousAnchor = viewportMode === HistoryViewportMode.BarsFromEnd ? view.visibleAnchor() : null;
    const previousSpacing = chart.timeScale().options().barSpacing;
    const previousTimeframe = data.timeframe;
    const hadBars = data.bars.length > 0;
    if (!data.replace(candles, timeframe)) {
      return false;
    }
    // Rebuilding the same symbol on the same interval only redraws the bars the
    // view already shows, so the price scale is left where the user has it:
    // fitting it again jumped the chart on every older page and live redraw. The
    // pages filling an opening that left the pane partly empty are the exception,
    // and fitPricesWhileOpeningFills below refits for them.
    const sameInterval = hadBars && timeframe !== undefined && previousTimeframe === timeframe;
    // A replaced window is a new history: paging may resume where the last
    // series had already reached its end, and candles held for the old one are stale.
    this.pager.resumePaging();
    discardHeldCandles();
    view.resetFuture();
    view.extendFuture();
    // Carried over in time, never in logical indices: the same index is another
    // moment once the interval or the bar count changes, which is what left the
    // pane empty when a paged series handed its index to a shorter one.
    const preserved =
      previousAnchor !== null && view.restoreVisibleAnchor(previousAnchor, previousSpacing, !sameInterval);
    if (preserved) {
      view.fitPricesWhileOpeningFills();
    }
    barsChanged();
    // BarsFromEnd only carries the same symbol onto another timeframe, so the candles an indicator read of that
    // symbol still belong to what the chart shows and are kept instead of asked for again.
    indicators.historyReplaced({ sameSymbol: viewportMode === HistoryViewportMode.BarsFromEnd });
    // The carried-over position can sit deeper than this window reaches, which
    // leaves space before the oldest bar or too few bars there to warm the
    // indicators up. Filling it is a page request, not a nudge of the viewport:
    // the range subscription may not notify for a restored range, so ask here
    // rather than leave the pane looking empty.
    if (preserved) {
      this.pager.requestIfNeeded();
      // Last, so a listener reads the view the replacement left and the page just asked for with it.
      viewSettled();
    }
    return preserved;
  }
}
