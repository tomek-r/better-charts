import { expect } from '@playwright/test';
import type { MarketDataPort } from '../../src/features/bridge/marketDataPort';
import type { ChartTool, ChartToolHost } from '../../src/features/chart/engine/tools/toolContract';
import type { ChartToolPlugin } from '../../src/features/tools/chartToolPlugin';
import { anchorFromPointer, type GeometricAnchor } from '../../src/features/tools/geometry/anchorPoint';
import type { PanePoint } from '../../src/features/tools/geometry/lineGeometry';

/** The symbol every fake host reports. */
export const FAKE_SYMBOL = 'DEMO.TEST';
/** Pane x of one bar slot: a click at `slot * SLOT_WIDTH_PX` lands on that bar. */
export const SLOT_WIDTH_PX = 10;

/** A whole minute, like every real bar time: a drawing's window is aligned to whole minutes. */
const FIRST_BAR_SECONDS = 1_020;
const BAR_SECONDS = 60;
const BAR_COUNT = 10;
const PANE_WIDTH = 600;
const PANE_HEIGHT = 400;

/** The bar series a fake host starts with: specs may replace `bars`, `timeframe` and `intervalSeconds`. */
export interface FakeBarSeries {
  bars: Array<{ time: number }>;
  timeframe: string;
  intervalSeconds: number;
}

/** A chart host for Node-run specs: fixed geometry, a recording market, and the two drawing callbacks. */
export interface FakeToolHost {
  host: ChartToolHost;
  barSeries: FakeBarSeries;
  /** The ids the tool reported through `drawingPlaced`, in order. */
  placedIds: string[];
  /** The messages the tool surfaced through `notifyError`, in order. */
  errors: string[];
  /** How many times the tool reported a user edit through `drawingsChanged`. */
  changeCount(): number;
  repaintCount(): number;
  /** The quote time the tool sees; undefined means no quote has arrived. */
  setQuoteTime(timeMs: number | undefined): void;
  /** Whether the host answers that Shift is held, which the host starts without. */
  setShiftHeld(held: boolean): void;
}

/** Ten one-minute bars from 1_020 s: the series every fake host starts with. */
export function oneMinuteBars(): Array<{ time: number }> {
  return Array.from({ length: BAR_COUNT }, (_, index) => ({ time: FIRST_BAR_SECONDS + index * BAR_SECONDS }));
}

export function createFakeToolHost(marketDataPort: MarketDataPort): FakeToolHost {
  const barSeries: FakeBarSeries = { bars: oneMinuteBars(), timeframe: 'M1', intervalSeconds: BAR_SECONDS };
  const placedIds: string[] = [];
  const errors: string[] = [];
  let changes = 0;
  let repaints = 0;
  let quoteTimeMs: number | undefined;
  let shiftHeld = false;
  const host = {
    barSeries,
    geometry: {
      viewport: () => ({ chartRect: { x: 0, y: 0, width: PANE_WIDTH, height: PANE_HEIGHT } }),
      slotAt: (x: number) => Math.floor(x / SLOT_WIDTH_PX),
      timeToX: (timeMs: number) => ((timeMs / 1000 - FIRST_BAR_SECONDS) / BAR_SECONDS) * SLOT_WIDTH_PX,
      priceToY: () => Number.NaN,
      yToPrice: () => Number.NaN,
    },
    currentMarket: {
      symbol: () => FAKE_SYMBOL,
      quote: () => (quoteTimeMs === undefined ? undefined : { symbol: FAKE_SYMBOL, timeMs: quoteTimeMs }),
    },
    marketDataPort,
    requestRepaint: () => {
      repaints += 1;
    },
    returnToDefaultTool: () => undefined,
    notifyError: (message: string) => {
      errors.push(message);
    },
    drawingShownOnTimeframe: () => true,
    drawingPlaced: (drawingId: string) => {
      placedIds.push(drawingId);
    },
    drawingsChanged: () => {
      changes += 1;
    },
    isShiftHeld: () => shiftHeld,
  } as unknown as ChartToolHost;
  return {
    host,
    barSeries,
    placedIds,
    errors,
    changeCount: () => changes,
    repaintCount: () => repaints,
    setQuoteTime: (timeMs) => {
      quoteTimeMs = timeMs;
    },
    setShiftHeld: (held) => {
      shiftHeld = held;
    },
  };
}

/**
 * A host that actually maps a pointer to a time and a price, for the specs that only build a tool and paint
 * its preview: four M1 bars twenty pixels apart over a 600×400 pane, so anchor 1080 ms sits at x = 20 and
 * price 300 sits at y = 100. Every callback a preview does not reach for is an inert no-op.
 */
export function createPreviewToolHost(): ChartToolHost {
  return {
    barSeries: {
      bars: [{ time: 1020 }, { time: 1080 }, { time: 1140 }, { time: 1200 }],
      timeframe: 'M1',
      intervalSeconds: 60,
    },
    geometry: {
      viewport: () => ({ chartRect: { x: 0, y: 0, width: 600, height: 400 } }),
      timeToX: (ms: number) => ((ms / 1000 - 1020) / 60) * 20,
      xToTime: (x: number) => (1020 + (x / 20) * 60) * 1000,
      priceToY: (p: number) => 400 - p,
      yToPrice: (y: number) => 400 - y,
      slotAt: (x: number) => Math.round(x / 20),
    },
    requestRepaint: () => undefined,
    returnToDefaultTool: () => undefined,
    drawingPlaced: () => undefined,
    drawingsChanged: () => undefined,
    // A chart that has not received a quote yet, so a measure in ticks writes nothing.
    currentMarket: { symbol: () => undefined, quote: () => undefined },
    // Shift is let go: a spec that holds it spreads this host with its own `isShiftHeld`.
    isShiftHeld: () => false,
  } as unknown as ChartToolHost;
}

/** The pane point a preview case clicks its first anchor at: the preview host's 1080 s bar, at price 300. */
const FIRST_ANCHOR_PRESS = { x: 20, y: 100 };

/** Where the pointer moves next: the preview host's last bar, a hundred of price below the first anchor. */
const PREVIEW_HOVER_POINT = { x: 60, y: 200 };

/**
 * A tool of `plugin` with its first anchor clicked and the pointer moved on, so its draw previews the first
 * segment of the drawing it has yet to place.
 */
export function createHalfPlacedTool(plugin: ChartToolPlugin): ChartTool {
  const tool = new plugin.toolClass(createPreviewToolHost());
  tool.pointerDown?.(FIRST_ANCHOR_PRESS.x, FIRST_ANCHOR_PRESS.y, 'startNewDrawing');
  tool.pointerUp?.('released');
  tool.pointerHover?.(PREVIEW_HOVER_POINT.x, PREVIEW_HOVER_POINT.y);
  return tool;
}

/** The time and price anchor a host's pane maps a point to, failing loudly while it maps none. */
export function anchorAt(host: ChartToolHost, point: PanePoint): GeometricAnchor {
  const anchor = anchorFromPointer(host, point.x, point.y, 'timePrice');
  if (anchor === null) {
    throw new Error('The host maps no time and price anchor at that pane point.');
  }
  return anchor;
}

/** Checks that each plugin builds a working tool from a bare chart host. */
export function expectEachPluginBuildsItsTool(
  plugins: readonly ChartToolPlugin<string>[],
  host: () => ChartToolHost,
): void {
  for (const plugin of plugins) {
    const tool = new plugin.toolClass(host());
    expect(typeof tool.pointerDown).toBe('function');
    expect(tool.drawings).toBeDefined();
  }
}
