import { expect, test } from '@playwright/test';
import type { SetStateAction } from 'react';
import {
  ChartTickBars,
  MAX_PANE_BARS,
  MIN_OLDER_CHUNK_BARS,
  newestKnownInstantMs,
  showTickBarsWindow,
  type ChartTickBarsDeps,
} from '../src/features/bridge/market/chartTickBars';
import type { ChartTickBarsPort, ChartTickBarsRequest } from '../src/features/bridge/market/chartTickBarsTransport';
import { HistoryViewportMode } from '../src/features/chart/engine/bars/historyViewportMode';
import type { RenderBar } from '../src/features/chart/engine/bars/renderBar';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import type {
  Candle,
  ChartTickBar,
  ChartTickBarsEvent,
  IndicatorTick,
  MarketSnapshot,
} from '../src/shared/bridge/types';
import { MS_PER_SECOND } from '../src/shared/time/units';

/**
 * The rules a tick interval's read draws by: which interval shows, which bars a read's window and its draws put
 * on the chart, when an opening read settles, what a stop drops, which instant a read reaches, how a live draw
 * replaces the bars on screen, and how the older bars the pane misses are asked for, filled and reported. The
 * cases are pure — the read runs against faked seams, with no page, chart or host behind them — so every rule is
 * asserted on its own result.
 */

/** The symbol the cases read and the tick interval of it, beside a second interval the same symbol builds. */
const READ_SYMBOL = 'EURUSD';
const READ_INTERVAL = 'T10';
const OTHER_INTERVAL = 'T100';
/** The symbol another read moves the chart to, whose reads must never stand in for the ones of `READ_SYMBOL`. */
const OTHER_SYMBOL = 'GBPUSD';

/** Ten o'clock UTC on a whole second, so every bar of these cases opens at an instant of its own. */
const OPENING_MS = Date.UTC(2024, 4, 14, 10, 0);
/** The bars the chart's pane holds at once, as its measurement reports them. */
const PANE_BARS = 200;
/** The instant the broker's clock reached while no live tick carried a newer one. */
const BROKER_NOW_MS = 900;
/** The chart error the read reports when its opening found no tick at all. */
const NO_TICKS_MESSAGE = 'No ticks were found for this interval.';
/** The chart error the read reports when the host refused the opening read it asked for. */
const UNREADABLE_MESSAGE = 'Tick bars could not be read.';
/** The chart error a read's window the chart could not draw is reported with. */
const RENDER_ERROR_MESSAGE = 'Tick bars could not be rendered.';
/** The older bars a pane the cases measure still misses, and the few it misses once a page took the rest. */
const MISSING_BARS = 10;
const MISSING_BARS_AFTER_PAGE = 4;
/** The bars an opening draws that size the older asks after it: over four hundred, so a quarter passes fifty. */
const WIDE_OPENING_BARS = 400;
/** The chunk a quarter of those four hundred bars asks for. */
const WIDE_CHUNK_BARS = 100;

/** One whole bar the host groups: ten ticks opening at 1.0850 and closing at `close`, the bar's own high. */
function hostBar(timeMs: number, close: string): ChartTickBar {
  return { timeMs, open: '1.0850', high: close, low: '1.0850', close, tickVolume: 10 };
}

/** One raw tick the host recorded at `timeMs`, its bid and ask a point apart. */
function tickOf(timeMs: number): IndicatorTick {
  return { timeMs, bid: '1.0850', ask: '1.0851', last: '1.0850', volume: 1 };
}

/** `count` whole bars a second apart from `OPENING_MS`, each closing above the one before it. */
function barsFromOpening(count: number): ChartTickBar[] {
  return Array.from({ length: count }, (_, index) =>
    hostBar(OPENING_MS + index * MS_PER_SECOND, (1.0851 + index * 0.0001).toFixed(4)),
  );
}

/** The candle a bar the host drew is: what a draw's own bars reach the chart as. */
function hostCandleOf(bar: ChartTickBar): Candle {
  return { ...bar, spread: 0, realVolume: 0 };
}

/** The candle a live bar updates the chart with: its prices back in the wire's decimal strings. */
function liveCandleOf(bar: ChartTickBar): Candle {
  return {
    timeMs: bar.timeMs,
    open: String(Number(bar.open)),
    high: String(Number(bar.high)),
    low: String(Number(bar.low)),
    close: String(Number(bar.close)),
    tickVolume: bar.tickVolume,
    spread: 0,
    realVolume: 0,
  };
}

/** The two bars an opening draw carries, and the one older bar a page before them carries. */
const OPENING_BARS: readonly ChartTickBar[] = [
  hostBar(OPENING_MS, '1.0851'),
  hostBar(OPENING_MS + MS_PER_SECOND, '1.0860'),
];
const OLDER_BARS: readonly ChartTickBar[] = [hostBar(OPENING_MS - MS_PER_SECOND, '1.0851')];
/** Three bars an opening draws, so a live draw can reach back past the newest bar drawn. */
const THREE_BARS: readonly ChartTickBar[] = barsFromOpening(3);
/** One bar the host grouped that the chart library refuses to draw: its low sits above its high. */
const UNDRAWABLE_BAR: ChartTickBar = {
  timeMs: OPENING_MS - MS_PER_SECOND,
  open: '1.0850',
  high: '1.0840',
  low: '1.0900',
  close: '1.0850',
  tickVolume: 10,
};
/** The live bar a quote's ticks build over the newest bar the opening drew. */
const LIVE_NEWEST_BAR = hostBar(OPENING_MS + MS_PER_SECOND, '1.0861');
/**
 * The newest candle the opening draw reports through the session: its window hands the whole series to the chart
 * and the newest candle of that series to the session along with it.
 */
const OPENING_NEWEST_CANDLE = hostCandleOf(OPENING_BARS[OPENING_BARS.length - 1]);

/** One draw the host publishes: `bars` of `interval` of `symbol`, `more` older bars behind them when it says. */
function drawOf(
  phase: ChartTickBarsEvent['phase'],
  bars: readonly ChartTickBar[],
  more: boolean,
  interval: string = READ_INTERVAL,
  symbol: string = READ_SYMBOL,
): ChartTickBarsEvent {
  return { symbol, interval, phase, bars: [...bars], more };
}

/** What a tick read's session was told: the snapshots, candles, errors and saved-bars flag written to it. */
interface SessionTold {
  readonly snapshots: MarketSnapshot[];
  readonly latestCandles: (Candle | undefined)[];
  readonly chartErrors: (string | undefined)[];
  readonly savedBarsShown: boolean[];
}

/** The value a setter's action carries: a read always hands its value over, never an update to apply. */
function settled<T>(action: SetStateAction<T>, previous: T): T {
  return typeof action === 'function' ? (action as (before: T) => T)(previous) : action;
}

/** The session seams a tick read's window moves, recording every write for a case to read back. */
function sessionOf(told: SessionTold): ChartTickBarsDeps['session'] {
  const lastSnapshot: MarketSnapshot = told.snapshots.at(-1) ?? { complete: false, candles: [] };
  return {
    mt5TimeframeRef: { current: '' },
    currentSymbol: { current: undefined },
    currentTimeframe: { current: undefined },
    dataKeyRef: { current: '' },
    latestCandleRef: { current: undefined },
    setLatestCandle: (action) => {
      told.latestCandles.push(settled(action, told.latestCandles.at(-1)));
    },
    setSnapshot: (action) => {
      told.snapshots.push(settled(action, lastSnapshot));
    },
    setSavedBarsShown: (action) => {
      told.savedBarsShown.push(settled(action, told.savedBarsShown.at(-1) ?? false));
    },
    setChartError: (action) => {
      told.chartErrors.push(settled(action, told.chartErrors.at(-1)));
    },
  };
}

/** What a case tells the seams to answer beyond the pane they describe. */
interface TickReadOptions {
  /** Whether the session waits on the opening read, as it does while a pick the read started is loading. */
  readonly waitsForOpening?: boolean;
  /** Whether the deps carry the fill's progress listener, as a read of a session that shows one does. */
  readonly reportsProgress?: boolean;
  /** Whether the pane asks for older bars when its fill check runs, as a scroll past the oldest bar does. */
  readonly paneAsksOlder?: boolean;
  /** The bars the chart's pane holds at once, which its opening read asks the host for. */
  readonly paneBars?: number;
}

/** The chart seams the read's rules reach, answered by the pane the case describes. */
interface TickReadChart {
  initialHistoryBars(): number;
  getData(): readonly RenderBar[];
  setSymbol(symbol: string): void;
  replaceHistory(candles: readonly Candle[]): boolean;
  resetView(): void;
  updateCandle(candle: Candle): void;
  olderBarsMissing(): number;
  baseBarsFor(bars: number): number;
  afterBarsDrawn(callback: () => void): void;
  requestOlderIfNeeded(): void;
  appendOlderHistory(candles: readonly Candle[], complete: boolean): void;
}

/** One older page the chart was handed, with the broker's own end-of-history signal it came with. */
interface OlderPage {
  readonly candles: readonly Candle[];
  readonly complete: boolean;
}

/** The seams a tick read's rules are driven through, and what they were told, for a case to read back. */
interface TickReadRig {
  readonly tickBars: ChartTickBars;
  /** The chart the read was given, which a case may take away as an unmounted surface does. */
  readonly chartRef: { current: ChartController | null };
  /** The session the read writes its selection, its candles and its errors through. */
  readonly session: ChartTickBarsDeps['session'];
  /** The requests the host's read was shown with, in order. */
  readonly shows: ChartTickBarsRequest[];
  /** The bars each older ask asked the host for, in order. */
  readonly olderAsks: number[];
  /** The errors the session was given, in order. */
  readonly chartErrors: (string | undefined)[];
  /** The windows the chart was handed, in order. */
  readonly snapshots: MarketSnapshot[];
  /** The newest candle the session was told of, per report. */
  readonly latestCandles: (Candle | undefined)[];
  /** The loaded shares the fill reported to its listener, in order. */
  readonly fillReports: (number | undefined)[];
  /** The candles the chart's live update was given, in order. */
  readonly liveUpdates: Candle[];
  /** The older pages the chart was handed, in order. */
  readonly olderPages: OlderPage[];
  /** How often each seam that answers once per read or per ask was reached. */
  readonly reached: { settles: number; stops: number; unsubscribes: number };
  /** The older bars the pane still misses, which a case moves as the pages it asks for land. */
  readonly pane: { missingBars: number; baseBars?: number };
  /** Whether the host refuses the reads it is given, as a read that failed does. */
  readonly refusal: { older: boolean; show: boolean };
  /** Publishes one draw to the listener the read subscribed, as the host does. */
  readonly publish: (draw: ChartTickBarsEvent) => void;
  /** Runs the fill checks the chart registered, as it does once the bars they wait for are laid out. */
  readonly layOutBars: () => void;
}

/** Builds the seams of one read: a host read answering at once, a pane and a session recording what they hear. */
function tickReadOf(options: TickReadOptions = {}): TickReadRig {
  const shows: ChartTickBarsRequest[] = [];
  const olderAsks: number[] = [];
  const liveUpdates: Candle[] = [];
  const olderPages: OlderPage[] = [];
  const told: SessionTold = { snapshots: [], latestCandles: [], chartErrors: [], savedBarsShown: [] };
  const fillReports: (number | undefined)[] = [];
  const reached = { settles: 0, stops: 0, unsubscribes: 0 };
  const pane: { missingBars: number; baseBars?: number } = { missingBars: 0 };
  const refusal = { older: false, show: false };
  const pendingChecks: (() => void)[] = [];
  let listener: ((draw: ChartTickBarsEvent) => void) | undefined;
  const settledOpening = (): void => {
    reached.settles += 1;
  };
  const host: ChartTickBarsPort = {
    show: (request) => {
      shows.push(request);
      return refusal.show ? Promise.reject(new Error('The read was refused.')) : Promise.resolve();
    },
    requestOlder: (olderBars) => {
      olderAsks.push(olderBars);
      return refusal.older ? Promise.reject(new Error('The older read was refused.')) : Promise.resolve();
    },
    stop: () => {
      reached.stops += 1;
      return Promise.resolve();
    },
    subscribe: (onDraw) => {
      listener = onDraw;
      return () => {
        reached.unsubscribes += 1;
      };
    },
  };
  const reportProgress = (progress: number | undefined): void => {
    fillReports.push(progress);
  };
  const deps: ChartTickBarsDeps = {
    chart: { current: null },
    session: sessionOf(told),
    bars: host,
    priceBasis: () => null,
    brokerNowMs: () => BROKER_NOW_MS,
    ...(options.waitsForOpening === true ? { onOpeningSettled: settledOpening } : {}),
    ...(options.reportsProgress === false ? {} : { onOlderBarsProgress: reportProgress }),
  };
  const tickBars = new ChartTickBars(deps);
  // Only the chart's seams the read reaches are faked: the controller itself needs a mounted surface.
  const chart: TickReadChart = {
    initialHistoryBars: () => options.paneBars ?? PANE_BARS,
    getData: () => [],
    setSymbol: () => undefined,
    replaceHistory: () => true,
    resetView: () => undefined,
    updateCandle: (candle) => {
      liveUpdates.push(candle);
    },
    olderBarsMissing: () => pane.missingBars,
    baseBarsFor: (bars) => pane.baseBars ?? bars,
    afterBarsDrawn: (callback) => {
      pendingChecks.push(callback);
    },
    requestOlderIfNeeded: () => {
      if (options.paneAsksOlder !== false) {
        tickBars.requestOlderTicks();
      }
    },
    appendOlderHistory: (candles, complete) => {
      olderPages.push({ candles: [...candles], complete });
    },
  };
  deps.chart.current = chart as unknown as ChartController;
  const publish = (draw: ChartTickBarsEvent): void => {
    if (listener === undefined) {
      throw new Error('The read subscribed to no draw before the host published one.');
    }
    listener(draw);
  };
  const layOutBars = (): void => {
    for (const check of pendingChecks.splice(0)) {
      check();
    }
  };
  return {
    tickBars,
    chartRef: deps.chart,
    session: deps.session,
    shows,
    olderAsks,
    chartErrors: told.chartErrors,
    snapshots: told.snapshots,
    latestCandles: told.latestCandles,
    fillReports,
    liveUpdates,
    olderPages,
    reached,
    pane,
    refusal,
    publish,
    layOutBars,
  };
}

/**
 * Opens the read on bars and re-shows it on an opening that found no tick: the pane keeps the bars it drew, and
 * the read's paging stands open with no draw awaited, as it does once a draw's bars are laid out.
 */
function openForPaging(rig: TickReadRig, openingBars: readonly ChartTickBar[] = OPENING_BARS): void {
  rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);
  rig.publish(drawOf('opening', openingBars, false));
  rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);
  rig.publish(drawOf('opening', [], false));
}

/** Opens the read on a pane that misses `missingBars` older bars, with its paging open to a scroll's ask. */
function openPagingRead(missingBars: number, options: TickReadOptions = {}): TickReadRig {
  const rig = tickReadOf(options);
  rig.pane.missingBars = missingBars;
  openForPaging(rig);
  return rig;
}

/**
 * Opens the read on `count` bars of its own beside one the chart library refuses to draw, over a pane that
 * misses `missingBars` older ones: the refused bar counts for nothing in the bars drawn or the asks sized by them.
 */
function openPagingReadOfBars(count: number, missingBars: number): TickReadRig {
  const rig = tickReadOf();
  rig.pane.missingBars = missingBars;
  openForPaging(rig, [UNDRAWABLE_BAR, ...barsFromOpening(count)]);
  return rig;
}

/** The pane one fill check case opens on, and whether the chart lays the older page's bars out. */
interface FillCheckOptions extends TickReadOptions {
  readonly missingBars: number;
  readonly laysOut: boolean;
}

/**
 * Publishes one older page of bars, with the pane missing `missingBars` older bars once it landed, and runs the
 * fill check the page asks for.
 */
function olderPageLands(rig: TickReadRig, frames: AnimationFrames, missingBars: number): void {
  rig.pane.missingBars = missingBars;
  rig.publish(drawOf('older', OLDER_BARS, true));
  rig.layOutBars();
  frames.runFrames();
}

/** Asks for one chunk of the older bars, hands a page back, and lays it out only if the case says so. */
function oneFillCheckOf(options: FillCheckOptions): TickReadRig {
  const rig = tickReadOf(options);
  rig.pane.missingBars = options.missingBars;
  openForPaging(rig);
  withAnimationFrames((frames) => {
    rig.tickBars.requestOlderTicks();
    rig.publish(drawOf('older', OLDER_BARS, true));
    if (options.laysOut) {
      rig.layOutBars();
    }
    frames.runFrames();
  });
  return rig;
}

/** The animation frames a fill check asks for, which the case runs when it says: a Node test paints none. */
interface AnimationFrames {
  /** Runs every frame asked for since the last call, as a browser paints the next one. */
  readonly runFrames: () => void;
}

/**
 * Lends the read the browser's animation frames while `run` runs, so the frame a fill check asks for can be
 * asked for and then run by the case, and puts back whatever the globals held before.
 */
function withAnimationFrames(run: (frames: AnimationFrames) => void): void {
  const pending: (() => void)[] = [];
  const globals = globalThis as { requestAnimationFrame?: unknown; cancelAnimationFrame?: unknown };
  const browserFrames = { request: globals.requestAnimationFrame, cancel: globals.cancelAnimationFrame };
  globals.requestAnimationFrame = (callback: (timeMs: number) => void): number => {
    pending.push(() => callback(0));
    return pending.length;
  };
  globals.cancelAnimationFrame = (handle: number): void => {
    pending[handle - 1] = () => undefined;
  };
  try {
    run({
      runFrames: () => {
        for (const frame of pending.splice(0)) {
          frame();
        }
      },
    });
  } finally {
    globals.requestAnimationFrame = browserFrames.request;
    globals.cancelAnimationFrame = browserFrames.cancel;
  }
}

/** The bars a chart holds before a read's window replaces them with the read's own. */
const SHOWN_BARS: readonly RenderBar[] = [
  { time: OPENING_MS / MS_PER_SECOND, open: 1.085, high: 1.0851, low: 1.085, close: 1.0851, volume: 10 },
];

/** The snapshot a window case puts on screen: one bar of the read's own symbol and interval. */
const WINDOW_SNAPSHOT: MarketSnapshot = {
  symbol: READ_SYMBOL,
  timeframe: READ_INTERVAL,
  complete: true,
  candles: [hostCandleOf(hostBar(OPENING_MS, '1.0851'))],
};

/** One history a window handed the chart, with the viewport it asked the chart to keep. */
interface PlacedHistory {
  readonly candles: readonly Candle[];
  readonly viewportMode: HistoryViewportMode | undefined;
}

/** What a window told the chart whose history it replaced. */
interface WindowChartTold {
  readonly histories: PlacedHistory[];
  readonly symbols: string[];
  resets: number;
}

/** What kind of chart a window goes on: a mounted one, none at all, or one refusing the history it is handed. */
type WindowChartKind = 'mounted' | 'absent' | 'refusing';

/** A chart answering the seams a read's window reaches, refusing the history it is handed when the case says. */
function windowChartOf(refusing: boolean, shownBars: readonly RenderBar[], told: WindowChartTold): ChartController {
  const chart = {
    getData: () => shownBars,
    setSymbol: (symbol: string) => {
      told.symbols.push(symbol);
    },
    replaceHistory: (candles: readonly Candle[], options?: { viewportMode?: HistoryViewportMode }) => {
      if (refusing) {
        throw new Error('The chart refused the history it was handed.');
      }
      told.histories.push({ candles, viewportMode: options?.viewportMode });
      return true;
    },
    resetView: () => {
      told.resets += 1;
    },
  };
  return chart as unknown as ChartController;
}

/**
 * Puts a read's window on screen over a chart holding `shownBars` bars of `shownSymbol`, or over no chart at all,
 * or over one refusing the history, and answers what the window told the chart and the session.
 */
function windowOf(
  kind: WindowChartKind,
  shownBars: readonly RenderBar[],
  shownSymbol: string | undefined,
): { readonly told: SessionTold; readonly chart: WindowChartTold } {
  const told: SessionTold = { snapshots: [], latestCandles: [], chartErrors: [], savedBarsShown: [] };
  const session = sessionOf(told);
  session.currentSymbol.current = shownSymbol;
  const chart: WindowChartTold = { histories: [], symbols: [], resets: 0 };
  const controller = kind === 'absent' ? null : windowChartOf(kind === 'refusing', shownBars, chart);
  showTickBarsWindow({ chart: { current: controller }, session }, WINDOW_SNAPSHOT);
  return { told, chart };
}

test('an interval shows from its pick until the read is dropped', () => {
  const rig = tickReadOf();

  expect(rig.tickBars.isShowing(READ_SYMBOL, READ_INTERVAL)).toBe(false);

  rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);

  expect(rig.tickBars.isShowing(READ_SYMBOL, READ_INTERVAL)).toBe(true);
  expect(rig.tickBars.isShowing('GBPUSD', READ_INTERVAL)).toBe(false);
  expect(rig.tickBars.isShowing(READ_SYMBOL, OTHER_INTERVAL)).toBe(false);
  rig.tickBars.stop();
  expect(rig.tickBars.isShowing(READ_SYMBOL, READ_INTERVAL)).toBe(false);
});

test('an opening that found no tick reports it and leaves its interval pickable again', () => {
  const rig = tickReadOf();

  rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);
  rig.publish(drawOf('opening', [], false));

  expect(rig.chartErrors).toEqual([NO_TICKS_MESSAGE]);
  expect(rig.tickBars.isShowing(READ_SYMBOL, READ_INTERVAL)).toBe(false);
});

test('a read does not take the bars another interval of its symbol drew for its own', () => {
  const rig = tickReadOf();
  rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);
  rig.publish(drawOf('opening', OPENING_BARS, false));

  expect(rig.tickBars.isShowing(READ_SYMBOL, READ_INTERVAL)).toBe(true);

  rig.tickBars.show(READ_SYMBOL, OTHER_INTERVAL);
  rig.publish(drawOf('opening', [], false, OTHER_INTERVAL));

  expect(rig.tickBars.isShowing(READ_SYMBOL, OTHER_INTERVAL)).toBe(false);
  expect(rig.tickBars.isShowing(READ_SYMBOL, READ_INTERVAL)).toBe(false);
});

test('an opening read settles once, for the listener that waits on it', () => {
  const rig = tickReadOf({ waitsForOpening: true });

  rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);
  expect(rig.reached.settles).toBe(0);
  rig.publish(drawOf('opening', OPENING_BARS, false));
  expect(rig.reached.settles).toBe(1);

  rig.tickBars.stop();

  expect(rig.reached.settles).toBe(1);
});

test('an opening read settles for deps that carry no opening listener', () => {
  const rig = tickReadOf();

  rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);

  expect(() => rig.publish(drawOf('opening', OPENING_BARS, false))).not.toThrow();
  expect(rig.tickBars.isShowing(READ_SYMBOL, READ_INTERVAL)).toBe(true);
});

test('a stop settles the opening read that was still waiting for its draw', () => {
  const rig = tickReadOf({ waitsForOpening: true });

  rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);
  rig.tickBars.stop();

  expect(rig.reached.settles).toBe(1);
});

test('a stop drops the read, its bars and the listener the host publishes to', () => {
  const rig = tickReadOf();
  rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);
  rig.publish(drawOf('opening', OPENING_BARS, false));

  rig.tickBars.stop();

  expect(rig.reached.stops).toBe(1);
  expect(rig.reached.unsubscribes).toBe(1);
  expect(rig.tickBars.isShowing(READ_SYMBOL, READ_INTERVAL)).toBe(false);
});

test('a stop on a read that never subscribed drops only the host read', () => {
  const rig = tickReadOf();

  expect(() => rig.tickBars.stop()).not.toThrow();
  expect(rig.reached.stops).toBe(1);
});

test('a read reaches the newest instant a live tick carried, never an older one', () => {
  const rig = tickReadOf();

  rig.tickBars.noteNewestTick(tickOf(5_000));
  rig.tickBars.noteNewestTick(tickOf(3_000));
  rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);

  expect(rig.shows).toHaveLength(1);
  expect(rig.shows[0].newestMs).toBe(5_000);
});

test('a tick the wire carried no instant for leaves the newest instant standing', () => {
  const rig = tickReadOf();

  rig.tickBars.noteNewestTick(tickOf(5_000));
  rig.tickBars.noteNewestTick(tickOf(Number.NaN));
  rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);

  expect(rig.shows[0].newestMs).toBe(5_000);
});

test('an older ask takes a chunk of the bars the pane misses and reports the share it loaded', () => {
  const rig = openPagingRead(MISSING_BARS);

  rig.tickBars.requestOlderTicks();

  expect(rig.olderAsks).toEqual([MIN_OLDER_CHUNK_BARS]);
  expect(rig.fillReports).toEqual([0]);
});

test('a pane that misses no older bar reports no fill', () => {
  const rig = openPagingRead(0);

  rig.tickBars.requestOlderTicks();

  expect(rig.olderAsks).toEqual([MIN_OLDER_CHUNK_BARS]);
  expect(rig.fillReports).toEqual([]);
});

test('a fill reports the share each ask loaded, never less than the share before', () => {
  const rig = openPagingRead(MISSING_BARS);

  withAnimationFrames((frames) => {
    rig.tickBars.requestOlderTicks();
    // The older page the ask drew carries the pane past four of the ten bars it missed.
    olderPageLands(rig, frames, MISSING_BARS_AFTER_PAGE);
  });

  expect(rig.olderAsks).toEqual([MIN_OLDER_CHUNK_BARS, MIN_OLDER_CHUNK_BARS]);
  expect(rig.fillReports).toEqual([0, 0.6]);
});

test('a refused older ask ends its fill and leaves the next scroll free to ask again', async () => {
  const rig = openPagingRead(MISSING_BARS);
  rig.refusal.older = true;

  rig.tickBars.requestOlderTicks();
  // The refusal reaches the read's catch in the microtask the refused ask queues.
  await Promise.resolve();

  expect(rig.fillReports).toEqual([0, undefined]);
  rig.refusal.older = false;
  rig.tickBars.requestOlderTicks();

  expect(rig.olderAsks).toEqual([MIN_OLDER_CHUNK_BARS, MIN_OLDER_CHUNK_BARS]);
});

test('a re-shown read forgets the older ask that was still on its way', () => {
  const rig = openPagingRead(MISSING_BARS);
  rig.tickBars.requestOlderTicks();

  rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);
  rig.publish(drawOf('opening', [], false));
  rig.tickBars.requestOlderTicks();

  expect(rig.olderAsks).toEqual([MIN_OLDER_CHUNK_BARS, MIN_OLDER_CHUNK_BARS]);
});

test('a stop ends the fill the older asks were reporting', () => {
  const rig = openPagingRead(MISSING_BARS);
  rig.tickBars.requestOlderTicks();

  rig.tickBars.stop();

  expect(rig.fillReports).toEqual([0, undefined]);
});

test.describe('the window a read puts on screen', () => {
  test('a window over the same symbol’s bars keeps the view the pane had', () => {
    const { told, chart } = windowOf('mounted', SHOWN_BARS, READ_SYMBOL);

    expect(chart.histories).toEqual([
      { candles: WINDOW_SNAPSHOT.candles, viewportMode: HistoryViewportMode.BarsFromEnd },
    ]);
    expect(chart.symbols).toEqual([READ_SYMBOL]);
    expect(told.snapshots).toEqual([WINDOW_SNAPSHOT]);
    expect(chart.resets).toBe(0);
  });

  test('a window over an empty chart of the same symbol starts the view from the default', () => {
    const { chart } = windowOf('mounted', [], READ_SYMBOL);

    expect(chart.histories).toEqual([{ candles: WINDOW_SNAPSHOT.candles, viewportMode: HistoryViewportMode.Reset }]);
  });

  test('a window over another symbol’s bars starts the view from the default', () => {
    const { chart } = windowOf('mounted', SHOWN_BARS, OTHER_SYMBOL);

    expect(chart.histories[0].viewportMode).toBe(HistoryViewportMode.Reset);
  });

  test('a window with no chart to draw on still records its bars in the session', () => {
    const { told } = windowOf('absent', SHOWN_BARS, READ_SYMBOL);

    expect(told.snapshots).toEqual([WINDOW_SNAPSHOT]);
    expect(told.savedBarsShown).toEqual([false]);
  });

  test('a window the chart refuses is reported as a render error, with no snapshot taken', () => {
    const { told } = windowOf('refusing', SHOWN_BARS, READ_SYMBOL);

    expect(told.chartErrors).toEqual([RENDER_ERROR_MESSAGE]);
    expect(told.snapshots).toEqual([]);
  });
});

test.describe('the instants a read reaches', () => {
  test('newestKnownInstantMs takes the newest instant above zero and counts a missing one as none', () => {
    const beforeMs = Date.now();

    expect(newestKnownInstantMs([5_000, 3_000, undefined, 0])).toBe(5_000);
    expect(newestKnownInstantMs([undefined, 0, -1])).toBeGreaterThanOrEqual(beforeMs);
    expect(newestKnownInstantMs([])).toBeGreaterThanOrEqual(beforeMs);
  });
});

test.describe('the reads a pick starts', () => {
  test('the opening read asks the host for just the bars its pane shows, within the host’s own bound', () => {
    const askedPaneBars = (paneBars: number): number | undefined => {
      const rig = tickReadOf({ paneBars });
      rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);
      return rig.shows[0].paneBars;
    };

    expect(askedPaneBars(PANE_BARS)).toBe(PANE_BARS);
    expect(askedPaneBars(0)).toBe(1);
    expect(askedPaneBars(MAX_PANE_BARS * 2)).toBe(MAX_PANE_BARS);
  });

  test('a read of a tick interval asks the host to group its ticks, and no other pick asks at all', () => {
    const rig = tickReadOf();

    rig.tickBars.show('', READ_INTERVAL);
    rig.tickBars.show(READ_SYMBOL, 'M5');
    expect(rig.shows).toEqual([]);

    rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);
    expect(rig.shows).toHaveLength(1);
    expect(rig.shows[0].grouping).toEqual({ kind: 'ticks', ticksPerBar: 10 });
  });

  test('a read whose host refuses it settles its opening and reports what it could not read', async () => {
    const rig = tickReadOf({ waitsForOpening: true });
    rig.refusal.show = true;

    rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);
    // The refusal reaches the read's catch in the microtask the refused read queues.
    await Promise.resolve();

    expect(rig.chartErrors).toEqual([UNREADABLE_MESSAGE]);
    expect(rig.reached.settles).toBe(1);
    expect(rig.tickBars.isShowing(READ_SYMBOL, READ_INTERVAL)).toBe(false);
  });

  test('a restart reads the interval on screen again, and a read with nothing on screen nothing', () => {
    const idle = tickReadOf();
    idle.tickBars.restart();

    const shown = tickReadOf();
    shown.tickBars.show(READ_SYMBOL, READ_INTERVAL);
    shown.tickBars.restart();

    expect(idle.shows).toEqual([]);
    expect(shown.shows.map((request) => request.interval)).toEqual([READ_INTERVAL, READ_INTERVAL]);
  });

  test('a read that never opened settles nothing when it stops', () => {
    const rig = tickReadOf({ waitsForOpening: true });

    rig.tickBars.stop();

    expect(rig.reached.settles).toBe(0);
  });
});

test.describe('the draws a read takes', () => {
  test('an opening draw puts the host’s bars on the chart as candles of no spread and no real volume', () => {
    const rig = tickReadOf();

    rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);
    rig.publish(drawOf('opening', OPENING_BARS, false));

    expect(rig.snapshots).toEqual([
      {
        symbol: READ_SYMBOL,
        timeframe: READ_INTERVAL,
        complete: true,
        candles: OPENING_BARS.map(hostCandleOf),
      },
    ]);
  });

  test('a draw that names another interval of the symbol is not taken for the read in flight', () => {
    const rig = tickReadOf();
    rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);

    rig.publish(drawOf('opening', OPENING_BARS, false, OTHER_INTERVAL));

    expect(rig.snapshots).toEqual([]);
    expect(rig.chartErrors).toEqual([]);
  });

  test('a rebuilt draw replaces the series on screen and frees the older ask it answered', () => {
    const rig = openPagingRead(MISSING_BARS);
    rig.tickBars.requestOlderTicks();

    withAnimationFrames(() => {
      rig.publish(drawOf('rebuilt', THREE_BARS, true));
      rig.layOutBars();
    });
    expect(rig.snapshots.map((snapshot) => snapshot.candles)).toEqual([
      OPENING_BARS.map(hostCandleOf),
      THREE_BARS.map(hostCandleOf),
    ]);

    rig.tickBars.requestOlderTicks();

    expect(rig.olderAsks).toEqual([MIN_OLDER_CHUNK_BARS, MIN_OLDER_CHUNK_BARS]);
  });

  test('a rebuilt draw that found no older bar ends its fill and leaves the read free to ask again', () => {
    const rig = openPagingRead(MISSING_BARS);
    rig.tickBars.requestOlderTicks();

    rig.publish(drawOf('rebuilt', [], true));
    rig.tickBars.requestOlderTicks();

    // The rebuilt draw ends the fill of the ask it answered, and the next ask starts a fill of its own from zero.
    expect(rig.fillReports).toEqual([0, undefined, 0]);
    expect(rig.olderAsks).toEqual([MIN_OLDER_CHUNK_BARS, MIN_OLDER_CHUNK_BARS]);
  });

  test('a live draw replaces the newest bar drawn through the chart’s own live update', () => {
    const rig = tickReadOf();
    rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);
    rig.publish(drawOf('opening', OPENING_BARS, false));

    rig.publish(drawOf('live', [LIVE_NEWEST_BAR], false));

    const candle = liveCandleOf(LIVE_NEWEST_BAR);
    expect(rig.liveUpdates).toEqual([candle]);
    expect(rig.session.latestCandleRef.current).toEqual(candle);
    expect(rig.latestCandles).toEqual([OPENING_NEWEST_CANDLE, candle]);
    // The live draw grew the series in place instead of replacing it on the chart.
    expect(rig.snapshots).toHaveLength(1);
  });

  test('a live draw of several bars updates each in turn and records only its newest candle', () => {
    const rig = tickReadOf();
    rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);
    rig.publish(drawOf('opening', THREE_BARS, false));
    const revisedNewest = hostBar(OPENING_MS + 2 * MS_PER_SECOND, '1.0890');
    const followingBar = hostBar(OPENING_MS + 3 * MS_PER_SECOND, '1.0900');

    // Two bars over the one newest bar drawn reach back no further than the chart's own live update takes.
    rig.publish(drawOf('live', [revisedNewest, followingBar], false));

    const openingNewestCandle = hostCandleOf(THREE_BARS[THREE_BARS.length - 1]);
    const newestLiveCandle = liveCandleOf(followingBar);

    expect(rig.liveUpdates).toEqual([liveCandleOf(revisedNewest), newestLiveCandle]);
    expect(rig.latestCandles).toEqual([openingNewestCandle, newestLiveCandle]);
    expect(rig.session.latestCandleRef.current).toEqual(newestLiveCandle);
    // The two bars grew the series in place, so the chart was handed no history of its own.
    expect(rig.snapshots).toHaveLength(1);
  });

  test('a live draw that reached back past the newest bar redraws the whole series', () => {
    const rig = tickReadOf();
    rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);
    rig.publish(drawOf('opening', THREE_BARS, false));
    const live = drawOf('live', [THREE_BARS[1], hostBar(OPENING_MS + 2 * MS_PER_SECOND, '1.0875')], false);

    rig.publish(live);

    expect(rig.liveUpdates).toEqual([]);
    expect(rig.snapshots.at(-1)).toEqual({
      symbol: READ_SYMBOL,
      timeframe: READ_INTERVAL,
      complete: true,
      candles: [liveCandleOf(THREE_BARS[0]), ...live.bars.map(hostCandleOf)],
    });
  });

  test('a live draw with no bars leaves the bars on screen and the newest candle as they stand', () => {
    const rig = tickReadOf();
    rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);
    rig.publish(drawOf('opening', OPENING_BARS, false));

    rig.publish(drawOf('live', [], false));

    expect(rig.liveUpdates).toEqual([]);
    expect(rig.latestCandles).toEqual([OPENING_NEWEST_CANDLE]);
    expect(rig.session.latestCandleRef.current).toEqual(OPENING_NEWEST_CANDLE);
    expect(rig.snapshots).toHaveLength(1);
  });

  test('a live draw with no chart to update touches no bar and reports no newest candle', () => {
    const rig = tickReadOf();
    rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);
    rig.publish(drawOf('opening', OPENING_BARS, false));

    rig.chartRef.current = null;
    rig.publish(drawOf('live', [LIVE_NEWEST_BAR], false));

    expect(rig.liveUpdates).toEqual([]);
    expect(rig.latestCandles).toEqual([OPENING_NEWEST_CANDLE]);
    expect(rig.session.latestCandleRef.current).toEqual(OPENING_NEWEST_CANDLE);
  });

  test('a live draw for an interval whose bars are not on screen changes nothing', () => {
    const rig = openPagingRead(MISSING_BARS);
    rig.tickBars.show(READ_SYMBOL, OTHER_INTERVAL);

    rig.publish(drawOf('live', [LIVE_NEWEST_BAR], false, OTHER_INTERVAL));

    expect(rig.liveUpdates).toEqual([]);
    expect(rig.snapshots).toHaveLength(1);
  });

  test('a live draw before the read drew any bar changes nothing', () => {
    const rig = tickReadOf();
    rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);

    rig.publish(drawOf('live', [LIVE_NEWEST_BAR], false));

    expect(rig.liveUpdates).toEqual([]);
  });

  test('a read of another symbol drops the bars on screen at once', () => {
    const rig = tickReadOf();
    rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);
    rig.publish(drawOf('opening', OPENING_BARS, false));

    rig.tickBars.show(OTHER_SYMBOL, READ_INTERVAL);
    rig.publish(drawOf('live', [LIVE_NEWEST_BAR], false));

    expect(rig.liveUpdates).toEqual([]);
    expect(rig.snapshots).toHaveLength(1);
  });

  test('one symbol’s bars stand for another interval of it, while another symbol’s go at once', () => {
    const sameSymbol = openPagingRead(MISSING_BARS);
    sameSymbol.tickBars.show(READ_SYMBOL, OTHER_INTERVAL);
    sameSymbol.publish(drawOf('opening', [], false, OTHER_INTERVAL));
    sameSymbol.tickBars.requestOlderTicks();

    const otherSymbol = openPagingRead(MISSING_BARS);
    otherSymbol.tickBars.show(OTHER_SYMBOL, READ_INTERVAL);
    otherSymbol.publish(drawOf('opening', [], false, READ_INTERVAL, OTHER_SYMBOL));
    otherSymbol.tickBars.requestOlderTicks();

    expect(sameSymbol.olderAsks).toEqual([MIN_OLDER_CHUNK_BARS]);
    expect(otherSymbol.olderAsks).toEqual([]);
  });
});

test.describe('the older bars a read asks for', () => {
  test('an older ask takes a quarter of the bars drawn, and never more than the pane misses', () => {
    const wide = openPagingReadOfBars(WIDE_OPENING_BARS, WIDE_OPENING_BARS);
    wide.tickBars.requestOlderTicks();

    const chartType = openPagingReadOfBars(WIDE_OPENING_BARS, MISSING_BARS);
    chartType.pane.baseBars = WIDE_OPENING_BARS;
    chartType.tickBars.requestOlderTicks();

    expect(wide.olderAsks).toEqual([WIDE_CHUNK_BARS]);
    expect(chartType.olderAsks).toEqual([WIDE_CHUNK_BARS]);
  });

  test('an older ask with no chart to measure takes the fewest bars a chunk can, and reports no fill', () => {
    const rig = openPagingRead(MISSING_BARS);
    rig.chartRef.current = null;

    rig.tickBars.requestOlderTicks();

    expect(rig.olderAsks).toEqual([MIN_OLDER_CHUNK_BARS]);
    expect(rig.fillReports).toEqual([]);
  });

  test('an older ask is refused while the read drew no bar, is opening, or still lays bars out', () => {
    const fresh = tickReadOf();
    fresh.tickBars.requestOlderTicks();

    const opening = openPagingRead(MISSING_BARS);
    opening.tickBars.show(READ_SYMBOL, READ_INTERVAL);
    opening.tickBars.requestOlderTicks();

    const layingOut = openPagingRead(MISSING_BARS);
    layingOut.publish(drawOf('rebuilt', OPENING_BARS, true));
    layingOut.tickBars.requestOlderTicks();

    expect(fresh.olderAsks).toEqual([]);
    expect(opening.olderAsks).toEqual([]);
    expect(layingOut.olderAsks).toEqual([]);
  });

  test('an older ask the opening draw asked for waits until its bars are drawn', () => {
    const rig = tickReadOf();
    rig.pane.missingBars = MISSING_BARS;
    rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);

    rig.publish(drawOf('opening', OPENING_BARS, true));
    rig.tickBars.requestOlderTicks();

    expect(rig.olderAsks).toEqual([]);
  });

  test('one older ask at a time: the ask in flight keeps the next scroll waiting', () => {
    const rig = openPagingRead(MISSING_BARS);

    rig.tickBars.requestOlderTicks();
    rig.tickBars.requestOlderTicks();

    expect(rig.olderAsks).toEqual([MIN_OLDER_CHUNK_BARS]);
  });

  test('a read whose host holds nothing older asks for no older bars and reports no fill', () => {
    const rig = tickReadOf({ paneAsksOlder: false });
    rig.pane.missingBars = MISSING_BARS;
    rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);
    rig.publish(drawOf('opening', OPENING_BARS, false));
    rig.layOutBars();

    rig.tickBars.requestOlderTicks();

    expect(rig.olderAsks).toEqual([]);
    expect(rig.fillReports).toEqual([]);
  });

  test('an older draw that answers an ask the read never made changes nothing', () => {
    const rig = tickReadOf();
    rig.tickBars.show(READ_SYMBOL, READ_INTERVAL);

    rig.publish(drawOf('older', OLDER_BARS, true));

    expect(rig.snapshots).toEqual([]);
    expect(rig.olderPages).toEqual([]);
  });

  test('an older page of bars joins the bars drawn, so the next ask sizes from them', () => {
    const rig = openPagingReadOfBars(WIDE_OPENING_BARS, WIDE_OPENING_BARS);

    withAnimationFrames((frames) => {
      rig.tickBars.requestOlderTicks();
      olderPageLands(rig, frames, WIDE_OPENING_BARS);
    });

    // The page joins the four hundred bars drawn, so the next chunk is a quarter of four hundred and one.
    expect(rig.olderAsks).toEqual([WIDE_CHUNK_BARS, 101]);
  });

  test('a live draw keeps the bars drawn in front of it, so the next ask still sizes from them', () => {
    const rig = openPagingReadOfBars(WIDE_OPENING_BARS, WIDE_OPENING_BARS);

    rig.publish(drawOf('live', [hostBar(OPENING_MS + WIDE_OPENING_BARS * MS_PER_SECOND, '1.0855')], false));
    rig.tickBars.requestOlderTicks();

    // The live bar follows the four hundred drawn, so the chunk is a quarter of four hundred and one.
    expect(rig.olderAsks).toEqual([101]);
  });

  test('an older draw with no bars and no chart ends the fill without the chart’s paging', () => {
    const rig = openPagingRead(MISSING_BARS);
    rig.chartRef.current = null;

    rig.publish(drawOf('older', [], true));
    rig.tickBars.requestOlderTicks();

    expect(rig.olderAsks).toEqual([MIN_OLDER_CHUNK_BARS]);
  });
});

test.describe('the fill a read reports', () => {
  test('a fill completes with 1 once the host holds no older bar, and ends when the read stops', () => {
    const rig = openPagingRead(MISSING_BARS);
    rig.tickBars.requestOlderTicks();

    rig.publish(drawOf('older', OLDER_BARS, false));
    rig.layOutBars();

    expect(rig.fillReports).toEqual([0, 1]);
    rig.tickBars.stop();
    expect(rig.fillReports).toEqual([0, 1, undefined]);
  });

  test('a completed fill leaves nothing of itself for the fill after it', () => {
    const rig = openPagingRead(MISSING_BARS);

    withAnimationFrames((frames) => {
      rig.tickBars.requestOlderTicks();
      // The page the ask drew carries the pane past four of the ten bars it missed: a loaded share of 0.6.
      olderPageLands(rig, frames, MISSING_BARS_AFTER_PAGE);
      // The host has nothing older: its answer completes the fill, and the next scroll starts a fill of its own.
      rig.publish(drawOf('older', [], true));
      olderPageLands(rig, frames, MISSING_BARS);
    });

    expect(rig.fillReports).toEqual([0, 0.6, 1, 0]);
    expect(rig.olderPages).toEqual([
      { candles: OLDER_BARS.map(hostCandleOf), complete: true },
      { candles: [], complete: false },
      { candles: OLDER_BARS.map(hostCandleOf), complete: true },
    ]);
  });

  test('a fill the read stops ends unfinished, and the fill after it starts from zero', () => {
    const rig = openPagingRead(MISSING_BARS);

    withAnimationFrames((frames) => {
      rig.tickBars.requestOlderTicks();
      olderPageLands(rig, frames, MISSING_BARS_AFTER_PAGE);
    });
    rig.tickBars.stop();
    rig.pane.missingBars = MISSING_BARS;
    openForPaging(rig);
    rig.tickBars.requestOlderTicks();

    expect(rig.fillReports).toEqual([0, 0.6, undefined, 0]);
  });

  test('a read whose deps carry no progress listener runs its fill without failing', () => {
    const rig = openPagingRead(MISSING_BARS, { reportsProgress: false });

    expect(() => {
      rig.tickBars.requestOlderTicks();
      rig.publish(drawOf('older', [], true));
      rig.tickBars.stop();
    }).not.toThrow();
    expect(rig.fillReports).toEqual([]);
  });

  test('a fill check the next draw superseded leaves the fill to the check that replaced it', () => {
    const rig = openPagingRead(MISSING_BARS);

    withAnimationFrames(() => {
      rig.tickBars.requestOlderTicks();
      rig.publish(drawOf('rebuilt', OPENING_BARS, false));
      rig.publish(drawOf('older', OLDER_BARS, true));
      rig.layOutBars();
    });

    expect(rig.fillReports).toEqual([0]);
  });

  test('a pane that asks for no more bars completes the fill its check waited on', () => {
    const rig = oneFillCheckOf({ missingBars: MISSING_BARS, laysOut: true, paneAsksOlder: false });

    expect(rig.fillReports).toEqual([0, 1]);
  });

  test('a fill check waits for the chart to lay the bars out before the pane is asked', () => {
    const rig = oneFillCheckOf({ missingBars: MISSING_BARS, laysOut: false, paneAsksOlder: false });

    expect(rig.fillReports).toEqual([0]);
  });

  test('a fill check with no chart asks the pane at once and completes the fill it finds', () => {
    const rig = tickReadOf({ paneAsksOlder: false });
    rig.pane.missingBars = MISSING_BARS;
    openForPaging(rig);

    withAnimationFrames((frames) => {
      rig.tickBars.requestOlderTicks();
      rig.chartRef.current = null;
      rig.publish(drawOf('older', OLDER_BARS, true));
      frames.runFrames();
    });

    expect(rig.fillReports).toEqual([0, 1]);
  });

  test('a read that moves on drops the frame the fill check before it asked for', () => {
    const rig = openPagingRead(MISSING_BARS);

    withAnimationFrames((frames) => {
      rig.tickBars.requestOlderTicks();
      rig.publish(drawOf('older', OLDER_BARS, true));
      rig.layOutBars();
      // The read is shown again before the frame the fill check asked for is painted.
      openForPaging(rig);
      frames.runFrames();
    });

    expect(rig.olderAsks).toEqual([MIN_OLDER_CHUNK_BARS]);
  });
});
