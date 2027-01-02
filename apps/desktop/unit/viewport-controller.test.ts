import { afterEach, expect, test, vi } from 'vitest';
import { ViewportController } from '../src/features/chart/engine/viewport/viewportController';

const PANE_WIDTH = 170;
const BAR_SPACING = 10;
const BAR_COUNT = 27;

type LogicalRange = { from: number; to: number };
type FrameCallback = (timeMs: number) => void;
type ControllerArgs = ConstructorParameters<typeof ViewportController>;

interface FakeTimeScale {
  width(): number;
  options(): { barSpacing: number };
  getVisibleLogicalRange(): LogicalRange;
  setVisibleLogicalRange(range: LogicalRange): void;
  subscribeVisibleLogicalRangeChange(handler: () => void): void;
  unsubscribeVisibleLogicalRangeChange(handler: () => void): void;
}

interface FakeElement {
  addEventListener(type: string, listener: () => void, options: unknown): void;
  removeEventListener(type: string, listener: () => void, options: unknown): void;
}

interface FakeChart {
  timeScale(): FakeTimeScale;
  chartElement(): FakeElement;
  /** What the library does when it paints a new range: it answers that range and tells its subscribers. */
  paintRange(range: LogicalRange): void;
}

interface FrameQueue {
  /** Runs every callback queued so far, as one painted frame does. */
  run(): void;
}

interface WatchedViewport {
  chart: FakeChart;
  controller: ViewportController;
  reported: boolean[];
  frames: FrameQueue;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderBars(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    time: index * 60,
    open: 1,
    high: 1.5,
    low: 0.5,
    close: 1,
  }));
}

function createFakeChart(): FakeChart {
  let visible: LogicalRange = { from: 0, to: 0 };
  let subscriber: (() => void) | null = null;
  const element: FakeElement = {
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  return {
    timeScale: () => ({
      width: () => PANE_WIDTH,
      options: () => ({ barSpacing: BAR_SPACING }),
      getVisibleLogicalRange: () => visible,
      setVisibleLogicalRange: (range) => {
        visible = range;
      },
      subscribeVisibleLogicalRangeChange: (handler) => {
        subscriber = handler;
      },
      unsubscribeVisibleLogicalRangeChange: (handler) => {
        if (subscriber === handler) {
          subscriber = null;
        }
      },
    }),
    chartElement: () => element,
    paintRange: (range) => {
      visible = range;
      subscriber?.();
    },
  };
}

function stubFrames(): FrameQueue {
  const callbacks = new Map<number, FrameCallback>();
  let nextId = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameCallback): number => {
    nextId += 1;
    callbacks.set(nextId, callback);
    return nextId;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number): void => {
    callbacks.delete(id);
  });
  return {
    run: () => {
      const queued = [...callbacks.values()];
      callbacks.clear();
      for (const callback of queued) {
        callback(0);
      }
    },
  };
}

function createController(chart: FakeChart, isDisposed: () => boolean): ViewportController {
  // Only the time scale is exercised; the deferred helper rebuild stops at a data set without a last bar.
  const parts: unknown[] = [
    chart,
    {},
    { setData: () => undefined },
    { bars: renderBars(BAR_COUNT), lastBar: () => null },
    isDisposed,
  ];
  return new ViewportController(...(parts as unknown as ControllerArgs));
}

function watchViewport(isDisposed: () => boolean): WatchedViewport {
  const frames = stubFrames();
  const chart = createFakeChart();
  const controller = createController(chart, isDisposed);
  controller.start();
  const reported: boolean[] = [];
  controller.onViewportChanged = () => {
    reported.push(controller.isBeforeHistory());
  };
  return { chart, controller, reported, frames };
}

test('a scroll past the oldest bar that lands with a queued write is reported once the write has landed', () => {
  const { chart, controller, reported, frames } = watchViewport(() => false);

  controller.anchorAfterPrepend({ from: 10, to: 26 }, 5);
  chart.paintRange({ from: -2, to: 14 });
  frames.run();

  expect(reported[reported.length - 1]).toBe(true);
});

test('a destroyed chart reports no view after its queued write', () => {
  let disposed = false;
  const { chart, controller, reported, frames } = watchViewport(() => disposed);

  controller.anchorAfterPrepend({ from: 10, to: 26 }, 5);
  chart.paintRange({ from: -2, to: 14 });
  const reportsBeforeDestroy = reported.length;
  disposed = true;
  controller.destroy();
  frames.run();

  expect(reported).toHaveLength(reportsBeforeDestroy);
});
