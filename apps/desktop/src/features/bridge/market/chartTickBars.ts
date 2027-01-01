import { tickGroupingOf } from '../../../shared/bridge/chartIntervals';
import type {
  Candle,
  ChartTickBar,
  ChartTickBarsEvent,
  IndicatorTick,
  MarketSnapshot,
} from '../../../shared/bridge/types';
import { initialHistoryBarsFor } from '../../chart/engine/bars/initialHistoryWindow';
import { toRenderBar, type RenderBar } from '../../chart/engine/bars/renderBar';
import type { ChartController } from '../../chart/engine/surface/chartController';
import type { BridgeSessionState } from '../bridgeSession';
import { applyAcceptedSnapshot, snapshotViewportMode } from './applyAcceptedSnapshot';
import type { ChartTickBarsPort, ChartTickPriceBasis } from './chartTickBarsTransport';
import { MS_PER_SECOND } from '../../../shared/time/units';

/**
 * The widest pane of bars a tick read draws at once: the host's own bound (`chart_tick_read::MAX_PANE_BARS`),
 * which the chart asks for no more of however wide its pane is.
 */
export const MAX_PANE_BARS = 500;

/**
 * The bars the chart shows at once, which its read draws and pages by: the window its pane needs, never fewer
 * than one bar and never more than the host draws.
 */
function paneBarsOf(chart: ChartController | null): number {
  return Math.max(1, Math.min(MAX_PANE_BARS, initialHistoryBarsFor(chart)));
}

/** The fewest older bars one ask of a range read takes: a chunk wide enough to fill the pane in visible steps. */
export const MIN_OLDER_CHUNK_BARS = 50;

/** What share of the bars drawn one ask of a range read takes, so the chunks grow with the series on screen. */
const OLDER_CHUNK_GROWTH_DIVISOR = 4;

/**
 * The older bars one ask of a range read takes: the `missingBars` the chart misses, in chunks of at least
 * `MIN_OLDER_CHUNK_BARS` and otherwise a share of the `drawnBars` on screen. The chart fills in visible steps,
 * and steps that grow with the series keep the rebuilds few, each rebuild folding every tick it holds.
 */
export function olderChunkBars(drawnBars: number, missingBars: number): number {
  return Math.max(MIN_OLDER_CHUNK_BARS, Math.min(missingBars, Math.ceil(drawnBars / OLDER_CHUNK_GROWTH_DIVISOR)));
}

type TickBarsSession = Pick<
  BridgeSessionState,
  | 'mt5TimeframeRef'
  | 'currentSymbol'
  | 'currentTimeframe'
  | 'dataKeyRef'
  | 'latestCandleRef'
  | 'setLatestCandle'
  | 'setSnapshot'
  | 'setChartError'
  | 'setSavedBarsShown'
>;

/** What putting a tick read's window on screen needs: the chart, and the session that records the selection. */
interface TickBarsWindowTarget {
  readonly chart: { current: ChartController | null };
  readonly session: TickBarsSession;
}

/** What a tick chart takes the host's bars through and draws them with. */
export interface ChartTickBarsDeps extends TickBarsWindowTarget {
  /** The host's tick read: the bars of the interval on screen, one draw at a time. */
  readonly bars: ChartTickBarsPort;
  /**
   * The price the read builds its bars from, as the chart chose it. Asked at each show, so a choice made before this
   * source existed still reaches the read it starts.
   */
  readonly priceBasis: () => ChartTickPriceBasis;
  /** The newest instant the bridge has reported for the feed; the desktop clock until it reports one. */
  readonly brokerNowMs: () => number;
  /**
   * Called once the opening read settles — its draw taken, its read refused or the read stopped — so what waits for
   * it can stop waiting, whatever the read found.
   */
  readonly onOpeningSettled?: () => void;
  /**
   * Called while a fill of the older bars the chart misses reports the loaded share (0 to 1) of those bars,
   * with 1 once the fill completes, and with undefined when the fill ends unfinished; a completed fill's 1
   * stays until the next fill reports or the read is reset.
   */
  readonly onOlderBarsProgress?: (progress: number | undefined) => void;
}

/** The message a tick read's window that the chart could not draw is reported with. */
const TICK_BARS_RENDER_ERROR = 'Tick bars could not be rendered.';

/**
 * Puts `accepted` on screen as a tick read's window, exactly as an accepted MT5 snapshot replaces the chart's
 * history: the bars, the selection refs and the snapshot readers all move to it together, so a chart emptied
 * for another symbol's read is headed by that symbol rather than by the one left behind.
 */
export function showTickBarsWindow(target: TickBarsWindowTarget, accepted: MarketSnapshot): void {
  const { chart, session } = target;
  const hasBars = (chart.current?.getData().length ?? 0) > 0;
  const viewportMode = snapshotViewportMode(session.currentSymbol.current, hasBars, accepted.symbol);
  try {
    applyAcceptedSnapshot({ chart, adapter: null, session }, accepted, {
      receivedCandleCount: accepted.candles.length,
      viewportMode,
    });
    session.setSnapshot(accepted);
  } catch {
    session.setChartError(TICK_BARS_RENDER_ERROR);
  }
}

/** The newest of the instants the bridge reported, or the desktop clock while it has reported none. */
export function newestKnownInstantMs(instants: readonly (number | undefined)[]): number {
  // An instant the bridge reported none for stands at zero, below every instant a tick or the clock reports.
  const known = instants.map((instant) => instant ?? 0).filter((instant) => instant > 0);
  return known.length === 0 ? Date.now() : Math.max(...known);
}

/** The candle a bar the host drew already is: a tick chart's bars carry no spread and no real volume. */
function candleOfHostBar(bar: ChartTickBar): Candle {
  return { ...bar, spread: 0, realVolume: 0 };
}

/** The candle a rendered bar is drawn from, its prices back in the wire's decimal strings. */
function candleOfRenderBar(bar: RenderBar): Candle {
  return {
    timeMs: bar.time * MS_PER_SECOND,
    open: String(bar.open),
    high: String(bar.high),
    low: String(bar.low),
    close: String(bar.close),
    tickVolume: bar.volume,
    spread: 0,
    realVolume: 0,
  };
}

/** The bars `candles` render as, dropping any the chart library would refuse to draw. */
function renderBarsOf(candles: readonly Candle[]): RenderBar[] {
  return candles.map(toRenderBar).filter((bar): bar is RenderBar => bar !== null);
}

/** The candles the host's own bars are drawn from, exactly as the draw carries them. */
function candlesOfDraw(draw: ChartTickBarsEvent): Candle[] {
  return draw.bars.map(candleOfHostBar);
}

/**
 * The bars `draw` carries, as the chart draws them: a tick bar the host grouped is drawn exactly as it comes,
 * short of the ones the chart library refuses.
 */
function renderBarsOfDraw(draw: ChartTickBarsEvent): RenderBar[] {
  return renderBarsOf(candlesOfDraw(draw));
}

/** The symbol and interval a read draws, which is what tells one read from another. */
type ChartRead = { readonly symbol: string; readonly interval: string };

/** Whether `read` is the read of `interval` of `symbol`. */
function isReadOf(read: ChartRead | null, symbol: string, interval: string): read is ChartRead {
  return read !== null && read.symbol === symbol && read.interval === interval;
}

/** The chart error a tick read that found no tick at all ends its pick with. */
const NO_TICKS_MESSAGE = 'No ticks were found for this interval.';

/**
 * The newest bar a live draw may replace in place, through the chart's own live update. A draw reaching further
 * back changed older bars too, which only a redrawn series shows.
 */
const LIVE_REPLACED_BARS = 1;

/**
 * The chart's bars while a tick-built interval is shown: the interval's bars as the host groups them
 * from the symbol's raw ticks, read page by page until the pane is full, then an older page per scroll
 * past the oldest bar. A range read asks for the older bars the chart misses one chunk at a time, and
 * asks again once a chunk is drawn while bars are still missing; the host answers each ask with one
 * rebuilt series.
 *
 * The host reads MT5's ticks itself, after each quote as much as on demand, and publishes the bars those
 * ticks changed; the chart only draws what each draw brings. A quote alone changes no bar: only the ticks
 * the host reads after it build one.
 */
export class ChartTickBars {
  /** The bars the read on screen drew, oldest first; null while it drew none. */
  private drawnBars: RenderBar[] | null = null;
  private drawing: ChartRead | null = null;
  /**
   * The read whose bars are drawn: the opening draw that drew them names it, so the bars another
   * interval's read left on screen are not taken for this read's own.
   */
  private drawnRead: ChartRead | null = null;
  /** Whether an opening read is on its way: set by show, cleared by its opening draw or a failed show. */
  private openingPending = false;
  /** Whether an older ask is on its way: one at a time, answered by its draw; unset before a read starts. */
  private olderPending: boolean | undefined;
  /** Set once the host holds nothing older, so no scroll asks for another page; unset before a read starts. */
  private readEnded: boolean | undefined;
  /** The frame the pane's fill is checked on once a prepended page is laid out; dropped when the read moves on. */
  private fillFrame: number | undefined;
  /** Set while the bars of the last draw are not on screen yet; unset before a draw hands them over. */
  private drawAwaited: boolean | undefined;
  /** Names the newest fill check: a fresh token on every draw and reset, so a superseded check does nothing. */
  private fillCheckId = Symbol();
  /** The most older bars the chart missed since the current fill began, undefined while no fill is loading. */
  private fillMostMissingBars: number | undefined;
  /** The last loaded share reported in the current fill, so a later ask of the same fill never reports less. */
  private fillLastProgress = 0;
  /** Whether the listener holds a report from this read: an active fill's share or a completed fill's 1. */
  private fillReported = false;
  /** Whether the pane asked for bars while the current fill check ran, read back once that check asked. */
  private fillCheckAsked: boolean | undefined;
  /** The newest instant a live tick carried, which a later read must not look past. */
  private newestTickMs = 0;
  /** The live bars the scheduled frame still draws, one per bar time, so a burst reaches the chart once. */
  private readonly pendingLiveBars = new Map<number, RenderBar>();
  /** The frame the coalesced live bars are drawn on; unset while the next live draw goes straight to the chart. */
  private liveBarFrame: number | undefined;
  private unsubscribe: (() => void) | undefined;

  constructor(private readonly deps: ChartTickBarsDeps) {}

  /**
   * Draws `interval`'s bars of `symbol` from the host's read, replacing any read in flight. The same symbol's
   * bars keep drawing the read's live bars until the new read's opening draw replaces them; another symbol's
   * bars go at once, because the new read's live bars must not be taken for them.
   */
  show(symbol: string, interval: string): void {
    const grouping = tickGroupingOf(interval);
    if (!symbol || grouping === undefined) {
      return;
    }
    this.dropBarsOfAnotherSymbol(symbol);
    // The bars on screen, and so what a live draw replaces, stay with the read that drew them until this
    // read's opening draw replaces them.
    this.resetPaging();
    this.drawing = { symbol, interval };
    this.openingPending = true;
    this.unsubscribe ??= this.deps.bars.subscribe((draw) => this.takeDraw(draw));
    void this.deps.bars
      .show({
        symbol,
        interval,
        grouping,
        priceBasis: this.deps.priceBasis(),
        paneBars: paneBarsOf(this.deps.chart.current),
        newestMs: this.newestKnownMs(),
      })
      .catch(() => {
        this.settleOpening();
        this.deps.session.setChartError('Tick bars could not be read.');
      });
  }

  /**
   * Reads the interval on screen afresh, so the host rebuilds its bars from the price the chart builds them from now:
   * the chart chose another price while that interval is shown. A chart with no read on screen has nothing to rebuild.
   */
  restart(): void {
    const drawing = this.drawing;
    if (drawing === null) {
      return;
    }
    this.show(drawing.symbol, drawing.interval);
  }

  /**
   * Reads the older bars the chart misses before the oldest one on screen, which a scroll past it asks for and
   * which a draw that left the pane short of bars asks for until the screen is full. A range read takes one
   * chunk of them at a time, and the ask the chunk's rebuilt series releases takes the next.
   */
  requestOlderTicks(): void {
    this.fillCheckAsked = true;
    // While an opening is pending, the read in flight is about to be replaced: an older page of it would
    // be drawn by a read that is gone.
    if (this.drawAwaited || this.drawnBars === null || this.openingPending || this.olderPending || this.readEnded) {
      return;
    }
    this.olderPending = true;
    const missingBars = this.deps.chart.current?.olderBarsMissing() ?? 0;
    this.reportOlderBarsProgress(missingBars);
    const olderBars = olderChunkBars(
      this.drawnBars.length,
      this.deps.chart.current?.baseBarsFor(missingBars) ?? missingBars,
    );
    // A refused ask draws nothing, so the next scroll may ask again.
    void this.deps.bars.requestOlder(olderBars).catch(() => {
      this.olderPending = false;
      this.endOlderFill();
    });
  }

  /** Notes the newest instant a live tick carried, which a later read must not look past. */
  noteNewestTick(tick: IndicatorTick): void {
    // A tick the wire carried no instant for is no instant at all: the newest known one stands.
    if (!Number.isNaN(tick.timeMs)) {
      this.newestTickMs = Math.max(this.newestTickMs, tick.timeMs);
    }
  }

  /** Drops the host's read and the bars it drew, so the chart stops taking this interval's bars. */
  stop(): void {
    this.drawnBars = null;
    this.settleOpening();
    this.resetPaging();
    this.drawing = null;
    this.drawnRead = null;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    // The chart depends on nothing the host answers here: the read is dropped either way.
    void this.deps.bars.stop().catch(() => undefined);
  }

  /**
   * Whether `interval` of `symbol` is drawn or its opening read is on its way, so picking it again
   * would only restart the read. Bars another interval's read left on screen are not drawn for this
   * one: an opening that found no tick must leave its interval pickable again.
   */
  isShowing(symbol: string, interval: string): boolean {
    if (!isReadOf(this.drawing, symbol, interval)) {
      return false;
    }
    return this.openingPending || isReadOf(this.drawnRead, symbol, interval);
  }

  /** Whether the opening read of `symbol` is on its way, so its quotes belong to the bars about to be drawn. */
  isOpening(symbol: string): boolean {
    return this.openingPending && this.drawing?.symbol === symbol;
  }

  /** Tells the host an opening read settled, once: what waits for that read stops waiting however it ended. */
  private settleOpening(): void {
    if (!this.openingPending) {
      return;
    }
    this.openingPending = false;
    this.deps.onOpeningSettled?.();
  }

  /** Forgets the paging of the read, so the read that follows starts from its opening draw. */
  private resetPaging(): void {
    this.cancelFillCheck();
    this.cancelLiveBars();
    this.olderPending = false;
    this.readEnded = false;
    this.endOlderFill();
  }

  /** Reports the loaded share of the older bars the chart misses, remembering the most missed in this fill. */
  private reportOlderBarsProgress(missingBars: number): void {
    if (missingBars <= 0) {
      return;
    }
    const mostMissingBars = Math.max(this.fillMostMissingBars ?? 0, missingBars);
    this.fillMostMissingBars = mostMissingBars;
    const progress = (mostMissingBars - missingBars) / mostMissingBars;
    this.fillLastProgress = Math.max(this.fillLastProgress, progress);
    this.fillReported = true;
    this.deps.onOlderBarsProgress?.(this.fillLastProgress);
  }

  /** Finishes the fill that is loading, reporting it complete and forgetting its counters. */
  private completeOlderFill(): void {
    // Only a fill that reported a share is loading, and that report is the one its listener already holds.
    if (this.fillMostMissingBars === undefined) {
      return;
    }
    this.forgetOlderFill();
    this.deps.onOlderBarsProgress?.(1);
  }

  /** Ends the current fill or clears a completed one, telling its listener nothing is being loaded any more. */
  private endOlderFill(): void {
    if (!this.fillReported) {
      return;
    }
    this.forgetOlderFill();
    this.fillReported = false;
    this.deps.onOlderBarsProgress?.(undefined);
  }

  /** Forgets the counters of the fill that was loading. */
  private forgetOlderFill(): void {
    this.fillMostMissingBars = undefined;
    this.fillLastProgress = 0;
  }

  /** Drops the bars on screen when they belong to another symbol, whose live bars they must never take. */
  private dropBarsOfAnotherSymbol(symbol: string): void {
    if (this.drawnRead === null || this.drawnRead.symbol === symbol) {
      return;
    }
    this.drawnBars = null;
    this.drawnRead = null;
  }

  /**
   * Takes one draw of the host's read: a live draw goes to the read whose bars are drawn, every other draw only
   * while it names the read in flight.
   */
  private takeDraw(draw: ChartTickBarsEvent): void {
    if (draw.phase === 'live') {
      // Live bars belong to the read whose bars are drawn, which until the new opening lands is the outgoing
      // one: the read in flight has drawn nothing yet for them to land on.
      this.takeLiveDraw(draw);
      return;
    }
    const drawing = this.drawing;
    if (!isReadOf(drawing, draw.symbol, draw.interval)) {
      return;
    }
    if (draw.phase === 'rebuilt') {
      this.takeRebuiltDraw(draw, drawing);
      return;
    }
    if (draw.phase === 'older') {
      this.takeOlderDraw(draw);
      return;
    }
    this.takeOpeningDraw(draw, drawing);
  }

  /** Draws the pane the host opened with, or reports a chart error when its read found no tick. */
  private takeOpeningDraw(draw: ChartTickBarsEvent, drawing: ChartRead): void {
    const candles = candlesOfDraw(draw);
    if (candles.length === 0) {
      // An opening with no whole bar found no tick at all, which its pick reports rather than draws.
      this.deps.session.setChartError(NO_TICKS_MESSAGE);
      this.settleOpening();
      return;
    }
    this.readEnded = !draw.more;
    this.drawWholeSeries(drawing, candles);
    // Settled before the fill: a page asked while the opening is pending would be refused.
    this.settleOpening();
    this.fillPaneIfOlderBarsLeft(draw.more);
  }

  /**
   * Takes the whole series a range read rebuilt after an older ask: the draw answers the ask, and its
   * series reaches further back than the bars on screen, so it replaces them. The ask stays pending
   * until the series is drawn, so a draw raised while the new bars are laid out cannot ask again from
   * the range it is replacing.
   */
  private takeRebuiltDraw(draw: ChartTickBarsEvent, drawing: ChartRead): void {
    const candles = candlesOfDraw(draw);
    if (candles.length === 0) {
      this.olderPending = false;
      this.endOlderFill();
      return;
    }
    this.readEnded = !draw.more;
    this.drawWholeSeries(drawing, candles);
    this.olderPending = false;
    this.fillPaneIfOlderBarsLeft(draw.more);
  }

  /** The bars the read `draw` names drew, or null while the bars on screen belong to another read. */
  private drawnBarsOf(draw: ChartTickBarsEvent): RenderBar[] | null {
    return isReadOf(this.drawnRead, draw.symbol, draw.interval) ? this.drawnBars : null;
  }

  /**
   * Takes the bars MT5's ticks changed after a quote: the bars before the first of them stay, and the draw's own
   * replace the rest. A draw that replaces no more than the newest bar drawn lands through the chart's live
   * update; one that reached back past it changes older history, which only a redrawn series shows.
   */
  private takeLiveDraw(draw: ChartTickBarsEvent): void {
    const drawn = this.drawnBarsOf(draw);
    if (drawn === null) {
      return;
    }
    const live = renderBarsOfDraw(draw);
    const first = live[0];
    if (first === undefined) {
      return;
    }
    // The bars drawn are oldest first, so the ones kept are the prefix that ends before the draw's first bar.
    let cut = drawn.length;
    while (cut > 0 && drawn[cut - 1].time >= first.time) {
      cut -= 1;
    }
    const replaced = drawn.length - cut;
    if (replaced > LIVE_REPLACED_BARS) {
      // The bars kept on screen are drawn from their own candles, then the draw's bars as the host sent them.
      const read = { symbol: draw.symbol, interval: draw.interval };
      this.drawWholeSeries(read, [...drawn.slice(0, cut).map(candleOfRenderBar), ...candlesOfDraw(draw)]);
      return;
    }
    drawn.length = cut;
    drawn.push(...live);
    this.drawLiveBars(live);
  }

  /**
   * Draws `candles` as the read's whole series, which both an opening draw and a rebuilt one carry, and which a live
   * draw that reached back past the newest bar needs: the chart replaces its history with them and keeps its
   * distance from the newest bar.
   */
  private drawWholeSeries(read: ChartRead, candles: readonly Candle[]): void {
    this.cancelLiveBars();
    this.drawnBars = renderBarsOf(candles);
    this.drawnRead = read;
    showTickBarsWindow(this.deps, {
      symbol: read.symbol,
      timeframe: read.interval,
      complete: true,
      candles: [...candles],
    });
  }

  /** Puts the bars of the page a scroll asked for in front of the chart's, or ends its paging. */
  private takeOlderDraw(draw: ChartTickBarsEvent): void {
    const drawn = this.drawnBars;
    this.cancelLiveBars();
    this.olderPending = false;
    if (drawn === null) {
      return;
    }
    const candles = candlesOfDraw(draw);
    this.readEnded = !draw.more;
    if (candles.length === 0) {
      // Nothing older is left: the chart's paging learns there is no more history.
      this.deps.chart.current?.appendOlderHistory([], false);
      this.completeOlderFill();
      return;
    }
    this.drawnBars = [...renderBarsOf(candles), ...drawn];
    this.deps.chart.current?.appendOlderHistory(candles, draw.more);
    this.fillPaneIfOlderBarsLeft(draw.more);
  }

  /**
   * Asks for the older bars before the oldest bar drawn while the pane still shows empty space before it, or
   * while too few bars lie there for the attached indicators to warm up over: a draw that filled only part of
   * the screen leaves the chart to read the rest, as a scroll would. The gap and the warm-up are read on the
   * frame after the bars land, because until the prepended bars and the re-anchored range are laid out the pane
   * still answers the range before them — the empty space the draw just filled — and would ask for bars on
   * screen already. A chart type computes its bars first, so the check waits until they are on screen.
   */
  private fillPaneIfOlderBarsLeft(more: boolean): void {
    this.cancelFillCheck();
    this.drawAwaited = true;
    const checkId = this.fillCheckId;
    const checkFill = (): void => {
      if (checkId !== this.fillCheckId) {
        return;
      }
      this.drawAwaited = false;
      if (!more) {
        this.completeOlderFill();
        return;
      }
      this.fillFrame = requestAnimationFrame(() => {
        this.fillFrame = undefined;
        this.fillCheckAsked = false;
        this.deps.chart.current?.requestOlderIfNeeded();
        if (!this.fillCheckAsked) {
          this.completeOlderFill();
        }
      });
    };
    const chart = this.deps.chart.current;
    if (chart === null) {
      checkFill();
      return;
    }
    chart.afterBarsDrawn(checkFill);
  }

  /** Drops the frame the pane's fill was to be checked on, which a later draw, another read or a stop supersedes. */
  private cancelFillCheck(): void {
    this.fillCheckId = Symbol();
    this.drawAwaited = false;
    if (this.fillFrame === undefined) {
      return;
    }
    cancelAnimationFrame(this.fillFrame);
    this.fillFrame = undefined;
  }

  /**
   * Draws a live draw's bars through the chart's live update: the first replaces the newest bar drawn and the
   * rest follow it, so the chart's history grows by those bars instead of being replaced. The first draw of a
   * frame lands at once, and the draws that arrive before that frame paints coalesce into one update on it.
   */
  private drawLiveBars(bars: readonly RenderBar[]): void {
    if (this.liveBarFrame === undefined) {
      this.applyLiveBars(bars);
      // A host that paints no frame, as a rule test's, has no later frame to coalesce into.
      if (typeof requestAnimationFrame === 'function') {
        this.liveBarFrame = requestAnimationFrame(() => this.flushLiveBars());
      }
      return;
    }
    for (const bar of bars) {
      this.pendingLiveBars.set(bar.time, bar);
    }
  }

  /** Hands `bars` to the chart's live update, bar by bar, and records the last of them as the live candle. */
  private applyLiveBars(bars: readonly RenderBar[]): void {
    const { chart, session } = this.deps;
    if (!chart.current) {
      return;
    }
    let newest: Candle | undefined;
    for (const bar of bars) {
      newest = candleOfRenderBar(bar);
      chart.current.updateCandle(newest);
    }
    // A live draw carries a bar, so the last candle this draw updated the chart with is the newest one.
    session.latestCandleRef.current = newest;
    session.setLatestCandle(newest);
  }

  /** Draws the live bars the frame coalesced, so a burst of draws within one frame costs one chart update. */
  private flushLiveBars(): void {
    this.liveBarFrame = undefined;
    const bars = [...this.pendingLiveBars.values()];
    this.pendingLiveBars.clear();
    if (bars.length > 0) {
      this.applyLiveBars(bars);
    }
  }

  /** Drops the frame the coalesced live bars were to be drawn on, which a redrawn series or a stop supersedes. */
  private cancelLiveBars(): void {
    if (this.liveBarFrame !== undefined) {
      cancelAnimationFrame(this.liveBarFrame);
      this.liveBarFrame = undefined;
    }
    this.pendingLiveBars.clear();
  }

  /** Where the host's read ends: the newest instant the chart symbol is known to have reached. */
  private newestKnownMs(): number {
    return newestKnownInstantMs([
      this.newestTickMs,
      this.deps.brokerNowMs(),
      this.deps.session.latestCandleRef.current?.timeMs,
    ]);
  }
}
