import { tickGroupingOf, type TickGrouping } from '../../../shared/bridge/chartIntervals';
import type {
  Candle,
  ChartTickBar,
  ChartTickBarsEvent,
  IndicatorTick,
  MarketSnapshot,
} from '../../../shared/bridge/types';
import { toRenderBar, type RenderBar } from '../../chart/engine/bars/renderBar';
import { foldGroupingOf, foldTick, type TickBarTimeline } from '../../chart/engine/bars/tickBarTimeline';
import type { ChartController } from '../../chart/engine/surface/chartController';
import type { BridgeSessionState } from '../useBridgeSession';
import { applyAcceptedSnapshot, snapshotViewportMode } from './applyAcceptedSnapshot';
import type { ChartTickBarsPort } from './chartTickBarsTransport';
import { MS_PER_SECOND } from '../../../shared/time/units';

/**
 * The bars a tick chart opens with: one pane, as the host's own read fills it
 * (`chart_tick_read::INITIAL_TICK_BARS`).
 */
export const INITIAL_TICK_BARS = 500;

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
  /** The newest instant the bridge has reported for the feed; the desktop clock until it reports one. */
  readonly brokerNowMs: () => number;
  /** The tick size the bridge reported for `symbol`, which a range's bars are measured in; unset while unknown. */
  readonly tickSizeOf: (symbol: string) => number | undefined;
  /**
   * Called once the opening read settles — its draw taken, its read refused or the read stopped — so what waits for
   * it can stop waiting, whatever the read found.
   */
  readonly onOpeningSettled?: () => void;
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
  const known = instants.filter((instant): instant is number => instant !== undefined && instant > 0);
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

/** The symbol and interval a read draws, which is what tells one read from another. */
type ChartRead = { readonly symbol: string; readonly interval: string };

/** Whether `read` is the read of `interval` of `symbol`. */
function isReadOf(read: ChartRead | null, symbol: string, interval: string): boolean {
  return read !== null && read.symbol === symbol && read.interval === interval;
}

/** The chart error a tick read that found no tick at all ends its pick with. */
const NO_TICKS_MESSAGE = 'No ticks were found for this interval.';

/** Only the count of these prices is read: a full count closes the forming bar. */
function formingPricesOf(newestBar: RenderBar | undefined, grouping: TickGrouping | undefined): number[] {
  if (newestBar === undefined || grouping === undefined || grouping.kind !== 'ticks') {
    return [];
  }
  if (newestBar.volume >= grouping.ticksPerBar) {
    return [];
  }
  const formingPrice = newestBar.close;
  return Array.from({ length: newestBar.volume }, () => formingPrice);
}

/**
 * The chart's bars while a tick-built interval is shown: the interval's bars as the host groups them
 * from the symbol's raw ticks, drawn one pane at a time and then one page of older bars per scroll
 * past the oldest bar.
 *
 * The host reads the ticks, sizes its windows around the rate the page before showed, holds the bars
 * short of a group and stops at a pane; the chart only draws what each draw brings. Quotes are
 * sampled, not lossless (see docs/CURRENT_STATE.md), so a forming bar holds the ticks that reached the
 * app rather than every tick the broker saw.
 */
export class ChartTickBars {
  private timeline: TickBarTimeline | null = null;
  private drawing: ChartRead | null = null;
  /**
   * The read whose bars the timeline holds: the opening draw that drew them names it, so the bars another
   * interval's read left on screen are not taken for this read's own.
   */
  private drawnRead: ChartRead | null = null;
  /** Whether an opening read is on its way: set by show, cleared by its opening draw or a failed show. */
  private openingPending = false;
  /** Whether an older draw is on its way: one scroll asks one page, and its draw answers it. */
  private olderPending = false;
  /** Set once the host holds nothing older: no scroll asks it for another page. */
  private readEnded = false;
  /** The newest instant a live tick carried, which a later read must not look past. */
  private newestTickMs = 0;
  private unsubscribe: (() => void) | undefined;

  constructor(private readonly deps: ChartTickBarsDeps) {}

  /**
   * Draws `interval`'s bars of `symbol` from the host's read, replacing any read in flight. The same symbol's
   * bars keep drawing live ticks until the new read's opening draw replaces them; another symbol's bars go at
   * once, because the new symbol's quotes must not fold into them.
   */
  show(symbol: string, interval: string): void {
    const grouping = tickGroupingOf(interval);
    if (!symbol || grouping === undefined) {
      return;
    }
    this.dropBarsOfAnotherSymbol(symbol);
    // The shown timeframe, and so the grouping live ticks fold with, moves on with the opening draw
    // alone: keeping the bars on screen is what keeps the chart drawing them until then.
    this.resetPaging();
    this.drawing = { symbol, interval };
    this.openingPending = true;
    this.unsubscribe ??= this.deps.bars.subscribe((draw) => this.takeDraw(draw));
    void this.deps.bars.show({ symbol, interval, grouping, newestMs: this.newestKnownMs() }).catch(() => {
      this.settleOpening();
      this.deps.session.setChartError('Tick bars could not be read.');
    });
  }

  /** Reads the bars before the oldest one on screen, which is what a scroll past it asks for. */
  requestOlderTicks(): void {
    // While an opening is pending, the read in flight is about to be replaced: an older page of it would
    // be drawn by a read that is gone.
    if (this.timeline === null || this.openingPending || this.olderPending || this.readEnded) {
      return;
    }
    this.olderPending = true;
    // A refused ask draws nothing, so the next scroll may ask again.
    void this.deps.bars.requestOlder().catch(() => {
      this.olderPending = false;
    });
  }

  /** Folds a live quote into the forming bar of the tick interval on screen, when one is shown. */
  addTick(tick: IndicatorTick): void {
    if (tick.timeMs > this.newestTickMs) {
      this.newestTickMs = tick.timeMs;
    }
    const symbol = this.deps.session.currentSymbol.current;
    const grouping = tickGroupingOf(this.deps.session.currentTimeframe.current);
    // A range grouping measures its bars in the symbol's tick size, which the interval itself does not carry.
    const foldGrouping =
      symbol === undefined || grouping === undefined
        ? undefined
        : foldGroupingOf(grouping, this.deps.tickSizeOf(symbol));
    if (foldGrouping === undefined || this.timeline === null) {
      return;
    }
    const previousBarCount = this.timeline.bars.length;
    const next = foldTick(this.timeline, tick, foldGrouping);
    if (next === this.timeline) {
      return;
    }
    this.timeline = next;
    this.drawBarsFrom(Math.max(0, previousBarCount - 1));
  }

  /** Drops the host's read and the bars it drew, so the chart stops taking this interval's bars. */
  stop(): void {
    this.timeline = null;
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
    return this.openingPending || (this.timeline !== null && isReadOf(this.drawnRead, symbol, interval));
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
    this.olderPending = false;
    this.readEnded = false;
  }

  /** Drops the bars on screen when they belong to another symbol, whose quotes they must never take. */
  private dropBarsOfAnotherSymbol(symbol: string): void {
    if (this.drawnRead === null || this.drawnRead.symbol === symbol) {
      return;
    }
    this.timeline = null;
    this.drawnRead = null;
  }

  /** Takes one draw of the host's read, unless the chart moved on to another symbol or interval. */
  private takeDraw(draw: ChartTickBarsEvent): void {
    if (!isReadOf(this.drawing, draw.symbol, draw.interval)) {
      return;
    }
    if (draw.phase === 'rebuilt') {
      this.takeRebuiltDraw(draw);
      return;
    }
    if (draw.phase === 'older') {
      this.takeOlderDraw(draw);
      return;
    }
    this.takeOpeningDraw(draw);
  }

  /** Draws the pane the host opened with, or reports a chart error when its read found no tick. */
  private takeOpeningDraw(draw: ChartTickBarsEvent): void {
    const drawing = this.drawing;
    if (drawing === null) {
      return;
    }
    this.drawWholeSeries(drawing, draw);
    this.settleOpening();
  }

  /**
   * Takes the whole series a range read rebuilt after an older page: the draw answers the scroll that asked
   * for it, and its series reaches further back than the bars on screen, so it replaces them.
   */
  private takeRebuiltDraw(draw: ChartTickBarsEvent): void {
    const drawing = this.drawing;
    this.olderPending = false;
    if (drawing === null) {
      return;
    }
    this.drawWholeSeries(drawing, draw);
  }

  /**
   * Draws `draw`'s bars as the read's whole series, which both an opening draw and a rebuilt one carry: the
   * chart replaces its history with them and keeps its distance from the newest bar. A draw that found no
   * whole bar leaves the bars on screen, and the read as open as it was for paging.
   */
  private drawWholeSeries(read: ChartRead, draw: ChartTickBarsEvent): void {
    const candles = draw.bars.map(candleOfHostBar);
    const bars = renderBarsOf(candles);
    if (bars.length === 0) {
      // An opening with no bar found no tick at all; a rebuilt draw with none leaves the bars on screen.
      if (draw.phase === 'opening') {
        this.deps.session.setChartError(NO_TICKS_MESSAGE);
      }
      return;
    }
    // The paging follows the draw before the chart takes it: a carried viewport can ask for older bars inside
    // the replacement, and a read that reached the end of the feed has no page to answer it.
    this.readEnded = !draw.more;
    // A newest bar short of its interval's whole group keeps the ticks it drew as the forming bar, which
    // the live ticks complete; a bar holding a whole group lets the next tick open one of its own.
    const newestBar = bars[bars.length - 1];
    this.timeline = { bars, formingPrices: formingPricesOf(newestBar, tickGroupingOf(read.interval)) };
    this.drawnRead = read;
    showTickBarsWindow(this.deps, { symbol: read.symbol, timeframe: read.interval, complete: true, candles });
  }

  /** Puts the bars of the page a scroll asked for in front of the chart's, or ends its paging. */
  private takeOlderDraw(draw: ChartTickBarsEvent): void {
    const timeline = this.timeline;
    this.olderPending = false;
    if (timeline === null) {
      return;
    }
    const candles = draw.bars.map(candleOfHostBar);
    this.readEnded = !draw.more;
    if (candles.length === 0) {
      // Nothing older is left: the chart's paging learns there is no more history.
      this.deps.chart.current?.appendOlderHistory([], false);
      return;
    }
    this.timeline = { bars: [...renderBarsOf(candles), ...timeline.bars], formingPrices: timeline.formingPrices };
    this.deps.chart.current?.appendOlderHistory(candles, draw.more);
  }

  /**
   * Draws the bars a fold changed: the previously newest bar, which a range break closes on its edge, and every bar
   * the fold appended, fillers included. They go in order, so the chart replaces the first and appends the rest, and
   * the newest becomes the latest candle.
   */
  private drawBarsFrom(firstIndex: number): void {
    const bars = this.timeline?.bars ?? [];
    const newest = bars[bars.length - 1];
    const { chart, session } = this.deps;
    const liveChart = chart.current;
    if (newest === undefined || liveChart === null) {
      return;
    }
    for (const bar of bars.slice(Math.max(0, firstIndex))) {
      liveChart.updateCandle(candleOfRenderBar(bar));
    }
    const newestCandle = candleOfRenderBar(newest);
    session.latestCandleRef.current = newestCandle;
    session.setLatestCandle(newestCandle);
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
