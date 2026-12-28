// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { IPriceLine, ISeriesApi, SeriesAttachedParameter, Time } from 'lightweight-charts';
import type { RenderBar } from '../src/features/chart/engine/bars/renderBar';
import type {
  ChartIndicator,
  ChartIndicatorDefinition,
} from '../src/features/chart/engine/indicators/indicatorContract';
import type { IndicatorFrame } from '../src/features/chart/engine/indicators/indicatorFrame';
import type { IndicatorLayer } from '../src/features/chart/engine/indicators/indicatorLayer';
import { IndicatorRuntime } from '../src/features/chart/engine/indicators/indicatorRuntime';
import { readableLegendValueColor } from '../src/features/chart/engine/legend/legendColorContrast';
import { PriceAxisTagsPrimitive } from '../src/features/chart/engine/quotes/priceAxisTagsPrimitive';
import { PriceLineController } from '../src/features/chart/engine/quotes/priceLineController';
import type { ChartOverlayState } from '../src/features/chart/engine/surface/buildChartPlugins';
import {
  createChartPointerRouter,
  type ChartPointerRouterDeps,
} from '../src/features/chart/engine/trading/chartPointerRouter';
import { lightPalette, setActivePalette } from '../src/shared/theme/palette';

/** The axis width the fake chart holds, wide enough that no quote tick widens it. */
const SETTLED_AXIS_WIDTH = 60;
const PANE_HEIGHT = 400;
const FONT_SIZE = 11;
const FONT_FAMILY = 'sans-serif';

/** The fake paint clock: frames the primitive scheduled, each with the id it may be cancelled by. */
let frames: { id: number; run: FrameRequestCallback }[] = [];
let lastFrameId = 0;

beforeEach(() => {
  frames = [];
  lastFrameId = 0;
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback): number => {
    lastFrameId += 1;
    frames.push({ id: lastFrameId, run });
    return lastFrameId;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number): void => {
    frames = frames.filter((frame) => frame.id !== id);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  setActivePalette('dark');
});

/** Paints: the frames the primitive scheduled all run, and the clock is idle again afterwards. */
function paint(): void {
  const due = frames;
  frames = [];
  for (const frame of due) {
    frame.run(0);
  }
}

/** Attaches the tags to a fake chart whose price axis starts at the settled width; counts full repaints. */
function attachPriceTags(tags: PriceAxisTagsPrimitive, onRequestUpdate: () => void = () => undefined): void {
  const priceScale = {
    options: () => ({ minimumWidth: SETTLED_AXIS_WIDTH }),
    applyOptions: () => undefined,
    width: () => SETTLED_AXIS_WIDTH,
  };
  const series = {
    priceScale: () => priceScale,
    priceFormatter: () => ({ format: (price: number) => price.toFixed(4) }),
    priceToCoordinate: (price: number) => price,
  };
  const pane = { getSeries: () => [series], getHeight: () => PANE_HEIGHT };
  const chart = {
    panes: () => [pane],
    options: () => ({ layout: { fontSize: FONT_SIZE, fontFamily: FONT_FAMILY } }),
  };
  const params = { chart, series, requestUpdate: onRequestUpdate };
  tags.attached(params as unknown as SeriesAttachedParameter<Time>);
}

test('a settled axis width stops scheduling a post-paint read on every quote', () => {
  const tags = new PriceAxisTagsPrimitive();
  attachPriceTags(tags);

  tags.update({ ask: 1.1, bid: 1.09 });
  expect(frames.length).toBe(1);
  paint();
  expect(frames.length).toBe(0);

  tags.update({ ask: 1.1005, bid: 1.0905 });
  tags.update({ ask: 1.101, bid: 1.091 });

  expect(frames.length).toBe(0);
});

/** A fake price-line host: records every create, remove and in-place update by the line's id. */
interface PriceLineHost {
  readonly candles: ISeriesApi<'Candlestick'>;
  readonly created: string[];
  readonly removed: string[];
  readonly updated: string[];
}

function createPriceLineHost(): PriceLineHost {
  const created: string[] = [];
  const removed: string[] = [];
  const updated: string[] = [];
  const lineIds = new Map<IPriceLine, string>();
  const candles = {
    createPriceLine: (options: { readonly id: string } & Record<string, unknown>): IPriceLine => {
      created.push(options.id);
      let current: Record<string, unknown> = { ...options };
      const line = {
        options: () => current,
        applyOptions: (next: Record<string, unknown>) => {
          updated.push(options.id);
          current = { ...current, ...next };
        },
      } as unknown as IPriceLine;
      lineIds.set(line, options.id);
      return line;
    },
    removePriceLine: (line: IPriceLine) => {
      removed.push(lineIds.get(line) ?? 'unknown');
    },
  };
  return { candles: candles as unknown as ISeriesApi<'Candlestick'>, created, removed, updated };
}

/** The overlay state of a chart holding one open position, so a full sync also draws unrelated lines. */
function overlayStateWithPosition(): ChartOverlayState {
  return {
    positions: {
      positions: [{ id: '7', side: 'buy', volume: '1', entry: 1.1, stopLoss: 1.09, takeProfit: 1.12 }],
      orders: [],
      digits: 5,
      drag: null,
      hit: {},
    },
    staged: { order: null, digits: 5, hit: {} },
    priceLines: { digits: 5, hit: {} },
  };
}

test('setBidAsk answers unchanged prices and re-prices only the two quote lines in place', () => {
  const host = createPriceLineHost();
  const priceTags = {
    update: () => undefined,
    updateForPendingRepaint: () => undefined,
  } as unknown as PriceAxisTagsPrimitive;
  const lines = new PriceLineController(host.candles, overlayStateWithPosition(), priceTags);
  lines.sync();

  expect(lines.setBidAsk(1.1005, 1.0905)).toBe(true);
  const createdAfterFirstQuote = [...host.created];
  host.updated.length = 0;

  expect(lines.setBidAsk(1.101, 1.091)).toBe(true);
  expect(host.created).toStrictEqual(createdAfterFirstQuote);
  expect(host.removed).toStrictEqual([]);
  expect(host.updated).toStrictEqual(['bid-ask:ask', 'bid-ask:bid']);

  host.updated.length = 0;
  expect(lines.setBidAsk(1.101, 1.091)).toBe(false);
  expect(host.created).toStrictEqual(createdAfterFirstQuote);
  expect(host.removed).toStrictEqual([]);
  expect(host.updated).toStrictEqual([]);
});

test('the first quote asks the tags for one repaint, re-priced native lines ask for none, and labels alone ask once', () => {
  const host = createPriceLineHost();
  const priceTags = new PriceAxisTagsPrimitive();
  let fullRepaints = 0;
  attachPriceTags(priceTags, () => {
    fullRepaints += 1;
  });
  const lines = new PriceLineController(host.candles, overlayStateWithPosition(), priceTags);

  // First quote: `createPriceLine` only invalidates the source, so the tags must ask for one repaint
  // to place their labels on the frame that first shows the lines.
  expect(lines.setBidAsk(1.1005, 1.0905)).toBe(true);
  expect(host.created).toStrictEqual(['bid-ask:ask', 'bid-ask:bid']);
  expect(fullRepaints).toBe(1);

  // Re-pricing the existing lines through `applyOptions` repaints the axis view itself, so the tags ask for nothing.
  fullRepaints = 0;
  expect(lines.setBidAsk(1.101, 1.091)).toBe(true);
  expect(host.updated).toStrictEqual(['bid-ask:ask', 'bid-ask:bid']);
  expect(fullRepaints).toBe(0);

  // Labels alone: no native line repaints anything, so the tags must ask for their own repaint.
  lines.setBidAskAppearance({ mode: 'label', bid: '#dd4444', ask: '#22aa66' });
  fullRepaints = 0;
  expect(lines.setBidAsk(1.102, 1.092)).toBe(true);
  expect(fullRepaints).toBe(1);
});

const LIVE_BAR: RenderBar = { time: 1_700_000_000, open: 1.1, high: 1.11, low: 1.09, close: 1.105, volume: 10 };
const EMPTY_FRAME: IndicatorFrame = { plots: [], bars: [] };

class StubIndicator implements ChartIndicator {
  load(): IndicatorFrame {
    return EMPTY_FRAME;
  }
  update(): IndicatorFrame {
    return EMPTY_FRAME;
  }
}

const STUB_DEFINITION: ChartIndicatorDefinition = { id: 'stub', pane: 'overlay', indicatorClass: StubIndicator };

function runtimeWithListeners(changed: () => void, valuesChanged: () => void): IndicatorRuntime {
  const layer = {
    show: () => undefined,
    update: () => undefined,
    remove: () => undefined,
  } as unknown as IndicatorLayer;
  const priceSeries = {} as unknown as ISeriesApi<'Candlestick'>;
  return new IndicatorRuntime(
    layer,
    [STUB_DEFINITION],
    () => [LIVE_BAR],
    () => 'M1',
    changed,
    priceSeries,
    undefined,
    undefined,
    valuesChanged,
  );
}

test('a live bar notifies the values listener instead of the whole attached-state listener', () => {
  let changedCount = 0;
  let valuesCount = 0;
  const runtime = runtimeWithListeners(
    () => {
      changedCount += 1;
    },
    () => {
      valuesCount += 1;
    },
  );
  expect(runtime.attach('stub-1', 'stub', {})).toBe(true);
  changedCount = 0;

  runtime.barChanged(LIVE_BAR);

  expect(valuesCount).toBe(1);
  expect(changedCount).toBe(0);
});

/** A grey body unreadable on a white canvas, so the answer depends on the active palette's label colour. */
const UNREADABLE_ON_WHITE = '#cccccc';
const WHITE_CANVAS = '#ffffff';

test('readableLegendValueColor answers repeated ticks the same and follows the active theme', () => {
  setActivePalette('dark');
  const darkAnswer = readableLegendValueColor(UNREADABLE_ON_WHITE, WHITE_CANVAS, null);
  expect(readableLegendValueColor(UNREADABLE_ON_WHITE, WHITE_CANVAS, null)).toBe(darkAnswer);
  expect(darkAnswer).toBe(lightPalette.text);

  setActivePalette('light');
  expect(readableLegendValueColor(UNREADABLE_ON_WHITE, WHITE_CANVAS, null)).toBeNull();
  expect(readableLegendValueColor(UNREADABLE_ON_WHITE, WHITE_CANVAS, null)).toBeNull();

  setActivePalette('dark');
  expect(readableLegendValueColor(UNREADABLE_ON_WHITE, WHITE_CANVAS, null)).toBe(darkAnswer);
});

/** jsdom ships no layout observer: the pointer router only watches its host, and no case here resizes it. */
class InertResizeObserver {
  observe = (): void => undefined;
  unobserve = (): void => undefined;
  disconnect = (): void => undefined;
}

test('a window blur hides the chart pointer readout and detaching stops it', () => {
  vi.stubGlobal('ResizeObserver', InertResizeObserver);
  const hide = vi.fn();
  const router = createChartPointerRouter(document.createElement('div'), {
    chart: { current: { pointer: { hide }, refreshOverlays: () => undefined } },
    stagedOrderState: { current: {} },
    positionOverlayState: { current: { hoveredGroupId: null } },
    ticket: {},
    defaultToolId: 'cursor',
    onDefaultToolSelected: () => undefined,
  } as unknown as ChartPointerRouterDeps);
  const detach = router.attach();

  window.dispatchEvent(new Event('blur'));
  expect(hide).toHaveBeenCalledTimes(1);

  detach();
  window.dispatchEvent(new Event('blur'));
  expect(hide).toHaveBeenCalledTimes(1);
});
