// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { ChartOverlayState } from '../src/features/chart/engine/surface/buildChartPlugins';
import {
  QuoteOverlayCanvas,
  collectTradingClipRects,
  type QuoteOverlaySource,
} from '../src/features/chart/engine/quotes/quoteOverlayCanvas';

interface StrokeRecord {
  readonly y: number;
  readonly endX: number;
  readonly color: string;
  readonly dash: readonly number[];
  readonly lineWidth: number;
}

interface RectRecord {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface AxisPaintCall {
  readonly context: unknown;
  readonly paneHeight: number;
}

interface FakeContext {
  strokeStyle: string;
  lineWidth: number;
  readonly strokes: StrokeRecord[];
  readonly clears: RectRecord[];
  readonly rects: RectRecord[];
  readonly clipRules: Array<CanvasFillRule | undefined>;
  readonly transforms: number[][];
  setTransform: (...values: number[]) => void;
  clearRect: (x: number, y: number, w: number, h: number) => void;
  save: () => void;
  restore: () => void;
  beginPath: () => void;
  rect: (x: number, y: number, w: number, h: number) => void;
  clip: (rule?: CanvasFillRule) => void;
  setLineDash: (segments: number[]) => void;
  moveTo: (x: number, y: number) => void;
  lineTo: (x: number, y: number) => void;
  stroke: () => void;
}

interface MountedOverlay {
  readonly host: HTMLDivElement;
  readonly overlayState: ChartOverlayState;
  readonly overlay: QuoteOverlayCanvas;
  readonly linesCanvas: HTMLCanvasElement;
  readonly axisCanvas: HTMLCanvasElement;
  readonly lines: FakeContext;
  readonly axis: FakeContext;
  readonly axisPaintCalls: AxisPaintCall[];
}

const realRequestAnimationFrame = window.requestAnimationFrame.bind(window);
const realCancelAnimationFrame = window.cancelAnimationFrame.bind(window);

function createFakeContext(): FakeContext {
  let pathStart = { x: 0, y: 0 };
  let pathEnd = { x: 0, y: 0 };
  let dash: number[] = [];
  const context: FakeContext = {
    strokeStyle: '',
    lineWidth: 0,
    strokes: [],
    clears: [],
    rects: [],
    clipRules: [],
    transforms: [],
    setTransform: (...values: number[]): void => {
      context.transforms.push(values);
    },
    clearRect: (x: number, y: number, w: number, h: number): void => {
      context.clears.push({ x, y, w, h });
    },
    save: (): void => undefined,
    restore: (): void => undefined,
    beginPath: (): void => undefined,
    rect: (x: number, y: number, w: number, h: number): void => {
      context.rects.push({ x, y, w, h });
    },
    clip: (rule?: CanvasFillRule): void => {
      context.clipRules.push(rule);
    },
    setLineDash: (segments: number[]): void => {
      dash = [...segments];
    },
    moveTo: (x: number, y: number): void => {
      pathStart = { x, y };
    },
    lineTo: (x: number, y: number): void => {
      pathEnd = { x, y };
    },
    stroke: (): void => {
      context.strokes.push({
        y: pathStart.y,
        endX: pathEnd.x,
        color: context.strokeStyle,
        dash: [...dash],
        lineWidth: context.lineWidth,
      });
    },
  };
  return context;
}

type TradingHitShapes = Readonly<Record<string, unknown>>;

function overlayStateWithTradingHits(stagedHit: TradingHitShapes, positionsHit: TradingHitShapes): ChartOverlayState {
  return {
    priceLines: { hit: {} },
    staged: { hit: stagedHit },
    positions: { hit: positionsHit },
  } as unknown as ChartOverlayState;
}

function emptyOverlayState(): ChartOverlayState {
  return overlayStateWithTradingHits({}, {});
}

function canvasAt(host: HTMLElement, index: number): HTMLCanvasElement {
  const canvas = host.querySelectorAll('canvas').item(index);
  if (canvas === null) {
    throw new Error(`expected an overlay canvas at ${index}`);
  }
  return canvas;
}

function stubContext(canvas: HTMLCanvasElement): FakeContext {
  const context = createFakeContext();
  const nativeContext = context as unknown as CanvasRenderingContext2D;
  Object.defineProperty(canvas, 'getContext', { value: () => nativeContext });
  return context;
}

function countBitmapResets(canvas: HTMLCanvasElement): () => number {
  let resets = 0;
  const sizes: Array<'width' | 'height'> = ['width', 'height'];
  for (const size of sizes) {
    let value = canvas[size];
    Object.defineProperty(canvas, size, {
      configurable: true,
      get: () => value,
      set: (next: number) => {
        value = next;
        resets += 1;
      },
    });
  }
  return () => resets;
}

function mountOverlay(overrides: Partial<QuoteOverlaySource> = {}): MountedOverlay {
  const host = document.createElement('div');
  document.body.append(host);
  const overlayState = overrides.overlayState ?? emptyOverlayState();
  const axisPaintCalls: AxisPaintCall[] = [];
  const overlay = new QuoteOverlayCanvas({
    host,
    paneSize: () => ({ width: 400, height: 300 }),
    axisWidth: () => 60,
    priceToY: (price) => 300 - price,
    overlayState,
    quoteLines: () => ({ visible: true, ask: 280, bid: 270, askColor: '#f00', bidColor: '#0f0', lastColor: '#00f' }),
    paintAxisTags: (context, paneHeight) => {
      axisPaintCalls.push({ context, paneHeight });
    },
    pointerPriceLabelBox: () => null,
    ...overrides,
  });
  const linesCanvas = canvasAt(host, 0);
  const axisCanvas = canvasAt(host, 1);
  return {
    host,
    overlayState,
    overlay,
    linesCanvas,
    axisCanvas,
    lines: stubContext(linesCanvas),
    axis: stubContext(axisCanvas),
    axisPaintCalls,
  };
}

afterEach(() => {
  window.requestAnimationFrame = realRequestAnimationFrame;
  window.cancelAnimationFrame = realCancelAnimationFrame;
  document.body.replaceChildren();
});

describe('collectTradingClipRects', () => {
  it('gathers staged and position hit rects and circles, each padded by one pixel', () => {
    const overlayState = overlayStateWithTradingHits(
      {
        labels: [{ x: 10, y: 20, w: 30, h: 40 }],
        entryCancel: { x: 100, y: 100, r: 5 },
        slHandle: { x: 1, y: 2, w: 3, h: 4 },
        tpCancel: { x: 50, y: 60, r: 2 },
      },
      {
        slHandles: [{ x: 200, y: 200, w: 8, h: 8 }],
        posCloses: [{ x: 20, y: 30, r: 4 }],
        tpClears: [{ x: 5, y: 5, r: 1 }],
      },
    );
    expect(collectTradingClipRects(overlayState)).toEqual([
      { x: 9, y: 19, w: 32, h: 42 },
      { x: 94, y: 94, w: 12, h: 12 },
      { x: 0, y: 1, w: 5, h: 6 },
      { x: 47, y: 57, w: 6, h: 6 },
      { x: 199, y: 199, w: 10, h: 10 },
      { x: 15, y: 25, w: 10, h: 10 },
      { x: 3, y: 3, w: 4, h: 4 },
    ]);
  });

  it('answers nothing when no trading hit is set', () => {
    expect(collectTradingClipRects(emptyOverlayState())).toEqual([]);
  });
});

describe('QuoteOverlayCanvas', () => {
  it('paints dashed Bid/Ask lines and records where they hit', () => {
    const mounted = mountOverlay();
    mounted.overlay.paintNow();
    expect(mounted.lines.strokes).toEqual([
      { y: 20.5, endX: 400, color: '#f00', dash: [4, 4], lineWidth: 1 },
      { y: 30.5, endX: 400, color: '#0f0', dash: [4, 4], lineWidth: 1 },
    ]);
    expect(mounted.overlayState.priceLines.hit).toEqual({ askY: 20, bidY: 30 });
    expect(mounted.lines.clipRules).toEqual([]);
    expect(mounted.linesCanvas.width).toBe(400);
    expect(mounted.linesCanvas.height).toBe(300);
    expect(mounted.linesCanvas.style.width).toBe('400px');
    expect(mounted.linesCanvas.style.height).toBe('300px');
    expect(mounted.lines.transforms).toEqual([[1, 0, 0, 1, 0, 0]]);
  });

  it('draws the last price on its own line while the Bid and Ask lines are hidden', () => {
    const mounted = mountOverlay({
      quoteLines: () => ({
        visible: false,
        ask: 280,
        bid: 270,
        last: 250,
        askColor: '#f00',
        bidColor: '#0f0',
        lastColor: '#00f',
      }),
    });
    mounted.overlay.paintNow();
    expect(mounted.lines.strokes).toEqual([{ y: 50.5, endX: 400, color: '#00f', dash: [4, 4], lineWidth: 1 }]);
  });

  it('clips the quote lines out of the trading hit shapes with an even-odd rule', () => {
    const overlayState = overlayStateWithTradingHits(
      { labels: [{ x: 10, y: 20, w: 30, h: 40 }] },
      { posCloses: [{ x: 100, y: 100, r: 5 }] },
    );
    const mounted = mountOverlay({ overlayState });
    mounted.overlay.paintNow();
    expect(mounted.lines.clipRules).toEqual(['evenodd']);
    expect(mounted.lines.rects).toEqual([
      { x: 0, y: 0, w: 400, h: 300 },
      { x: 9, y: 19, w: 32, h: 42 },
      { x: 94, y: 94, w: 12, h: 12 },
    ]);
    expect(mounted.lines.strokes).toHaveLength(2);
  });

  it('paints the axis tags on the axis canvas and clears the pointer price pill out of it', () => {
    const mounted = mountOverlay({
      pointerPriceLabelBox: () => ({ x: 4.4, y: 10.2, width: 50.6, height: 20.1 }),
    });
    mounted.overlay.paintNow();
    expect(mounted.axisCanvas.width).toBe(60);
    expect(mounted.axisCanvas.height).toBe(300);
    expect(mounted.axisCanvas.style.left).toBe('400px');
    expect(mounted.axisPaintCalls).toEqual([{ context: mounted.axis, paneHeight: 300 }]);
    expect(mounted.axis.clears).toEqual([
      { x: 0, y: 0, w: 60, h: 300 },
      { x: 4, y: 10, w: 51, h: 21 },
    ]);
  });

  it('clears both canvases and forgets the line hits when the pane has no size', () => {
    let size = { width: 400, height: 300 };
    const mounted = mountOverlay({ paneSize: () => size });
    mounted.overlay.paintNow();
    size = { width: 0, height: 300 };
    mounted.overlay.paintNow();
    expect(mounted.overlayState.priceLines.hit).toEqual({});
    expect(mounted.lines.clears).toEqual([
      { x: 0, y: 0, w: 400, h: 300 },
      { x: 0, y: 0, w: 400, h: 300 },
    ]);
    expect(mounted.axis.clears).toEqual([
      { x: 0, y: 0, w: 60, h: 300 },
      { x: 0, y: 0, w: 60, h: 300 },
    ]);
  });

  it('keeps the canvas bitmaps when the pane size, axis width and DPR are unchanged', () => {
    const mounted = mountOverlay();
    const linesResets = countBitmapResets(mounted.linesCanvas);
    const axisResets = countBitmapResets(mounted.axisCanvas);
    mounted.overlay.paintNow();
    mounted.overlay.paintNow();
    expect(linesResets()).toBe(2);
    expect(axisResets()).toBe(2);
    expect(mounted.lines.clears).toHaveLength(2);
  });

  it('coalesces repaint requests into one animation frame', () => {
    const frames: FrameRequestCallback[] = [];
    window.requestAnimationFrame = (callback) => {
      frames.push(callback);
      return frames.length;
    };
    const mounted = mountOverlay();
    mounted.overlay.schedulePaint();
    mounted.overlay.schedulePaint();
    expect(frames).toHaveLength(1);
    for (const frame of frames) {
      frame(0);
    }
    expect(mounted.lines.clears).toHaveLength(1);
    mounted.overlay.schedulePaint();
    expect(frames).toHaveLength(2);
  });

  it('cancels the pending frame and removes its canvases on destroy', () => {
    const frames: FrameRequestCallback[] = [];
    const cancelled: number[] = [];
    window.requestAnimationFrame = (callback) => {
      frames.push(callback);
      return 7;
    };
    window.cancelAnimationFrame = (frame) => {
      cancelled.push(frame);
    };
    const mounted = mountOverlay();
    mounted.overlay.schedulePaint();
    mounted.overlay.destroy();
    expect(cancelled).toEqual([7]);
    expect(mounted.host.querySelectorAll('canvas')).toHaveLength(0);
    mounted.overlay.schedulePaint();
    expect(frames).toHaveLength(1);
    expect(cancelled).toEqual([7]);
  });
});
