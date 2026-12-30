import type { ChartOverlayState } from '../surface/buildChartPlugins';
import type { QuoteLinesSnapshot } from './priceLineController';

export interface QuoteOverlaySource {
  host: HTMLElement;
  paneSize: () => { width: number; height: number };
  axisWidth: () => number;
  priceToY: (price: number) => number | null;
  overlayState: ChartOverlayState;
  quoteLines: () => QuoteLinesSnapshot;
  paintAxisTags: (context: CanvasRenderingContext2D, paneHeight: number) => void;
  pointerPriceLabelBox: () => { x: number; y: number; width: number; height: number } | null;
}

export interface TradingClipRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface CanvasSize {
  cssWidth: number;
  cssHeight: number;
  dpr: number;
}

interface HitCircle {
  x: number;
  y: number;
  r: number;
}

interface PaintedQuoteLine {
  y: number;
  color: string;
}

const CLIP_PADDING = 1;

export function collectTradingClipRects(overlayState: ChartOverlayState): TradingClipRect[] {
  const rects: TradingClipRect[] = [];
  const addBox = (box: TradingClipRect): void => {
    rects.push({
      x: box.x - CLIP_PADDING,
      y: box.y - CLIP_PADDING,
      w: box.w + CLIP_PADDING * 2,
      h: box.h + CLIP_PADDING * 2,
    });
  };
  const addCircle = (circle: HitCircle): void => {
    addBox({ x: circle.x - circle.r, y: circle.y - circle.r, w: circle.r * 2, h: circle.r * 2 });
  };
  const addBoxes = (boxes: ReadonlyArray<TradingClipRect> | undefined): void => {
    if (boxes === undefined) {
      return;
    }
    for (const box of boxes) {
      addBox(box);
    }
  };
  const addCircles = (circles: ReadonlyArray<HitCircle> | undefined): void => {
    if (circles === undefined) {
      return;
    }
    for (const circle of circles) {
      addCircle(circle);
    }
  };

  const staged = overlayState.staged.hit;
  addBoxes(staged.labels);
  if (staged.entryCancel !== undefined) {
    addCircle(staged.entryCancel);
  }
  if (staged.slHandle !== undefined) {
    addBox(staged.slHandle);
  }
  if (staged.slCancel !== undefined) {
    addCircle(staged.slCancel);
  }
  if (staged.tpHandle !== undefined) {
    addBox(staged.tpHandle);
  }
  if (staged.tpCancel !== undefined) {
    addCircle(staged.tpCancel);
  }

  const positions = overlayState.positions.hit;
  addBoxes(positions.labels);
  addBoxes(positions.slHandles);
  addBoxes(positions.tpHandles);
  addCircles(positions.posCloses);
  addCircles(positions.posPartials);
  addCircles(positions.posReverses);
  addCircles(positions.orderCancels);
  addCircles(positions.slClears);
  addCircles(positions.tpClears);
  return rects;
}

function createOverlayCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  // A fresh canvas defaults to a 300x150 bitmap, which would look like a price-axis canvas.
  canvas.width = 0;
  canvas.height = 0;
  canvas.style.position = 'absolute';
  canvas.style.top = '0';
  canvas.style.left = '0';
  canvas.style.pointerEvents = 'none';
  canvas.style.zIndex = '1';
  return canvas;
}

function syncCanvasSize(
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
  size: CanvasSize,
  cssWidth: number,
  cssHeight: number,
  dpr: number,
): void {
  if (size.cssWidth !== cssWidth || size.cssHeight !== cssHeight || size.dpr !== dpr) {
    size.cssWidth = cssWidth;
    size.cssHeight = cssHeight;
    size.dpr = dpr;
    canvas.width = Math.round(cssWidth * dpr);
    canvas.height = Math.round(cssHeight * dpr);
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;
  }
  // A canvas emptied and restored behind this cache comes back with its transform reset.
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function clearPaintedCanvas(canvas: HTMLCanvasElement, size: CanvasSize): void {
  if (size.cssWidth <= 0 || size.cssHeight <= 0) {
    return;
  }
  const context = canvas.getContext('2d');
  if (context === null) {
    return;
  }
  context.clearRect(0, 0, size.cssWidth, size.cssHeight);
}

export class QuoteOverlayCanvas {
  private readonly source: QuoteOverlaySource;
  private readonly linesCanvas: HTMLCanvasElement;
  private readonly axisCanvas: HTMLCanvasElement;
  private readonly linesSize: CanvasSize = { cssWidth: 0, cssHeight: 0, dpr: 0 };
  private readonly axisSize: CanvasSize = { cssWidth: 0, cssHeight: 0, dpr: 0 };
  private paintFrame = 0;
  private destroyed = false;

  constructor(source: QuoteOverlaySource) {
    this.source = source;
    this.linesCanvas = createOverlayCanvas();
    this.axisCanvas = createOverlayCanvas();
    source.host.append(this.linesCanvas, this.axisCanvas);
  }

  schedulePaint(): void {
    if (this.destroyed || this.paintFrame !== 0) {
      return;
    }
    this.paintFrame = window.requestAnimationFrame(() => {
      this.paintFrame = 0;
      this.paintNow();
    });
  }

  paintNow(): void {
    if (this.destroyed) {
      return;
    }
    if (this.paintFrame !== 0) {
      window.cancelAnimationFrame(this.paintFrame);
      this.paintFrame = 0;
    }
    const pane = this.source.paneSize();
    const axisWidth = Math.max(0, Math.round(this.source.axisWidth()));
    const dpr = window.devicePixelRatio || 1;
    if (pane.width <= 0 || pane.height <= 0) {
      clearPaintedCanvas(this.linesCanvas, this.linesSize);
      clearPaintedCanvas(this.axisCanvas, this.axisSize);
      this.source.overlayState.priceLines.hit = {};
      return;
    }
    this.paintLines(pane.width, pane.height, dpr);
    this.paintAxis(pane.width, pane.height, axisWidth, dpr);
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    if (this.paintFrame !== 0) {
      window.cancelAnimationFrame(this.paintFrame);
      this.paintFrame = 0;
    }
    this.linesCanvas.remove();
    this.axisCanvas.remove();
  }

  private paintLines(width: number, height: number, dpr: number): void {
    const lines = this.source.quoteLines();
    const askY = this.quoteY(lines.ask, height);
    const bidY = this.quoteY(lines.bid, height);
    const lastY = this.quoteY(lines.last, height);
    this.source.overlayState.priceLines.hit = { askY, bidY };
    const context = this.linesCanvas.getContext('2d');
    if (context === null) {
      return;
    }
    syncCanvasSize(this.linesCanvas, context, this.linesSize, width, height, dpr);
    context.clearRect(0, 0, width, height);
    const painted: PaintedQuoteLine[] = [];
    if (lines.visible) {
      this.pushQuoteLine(painted, askY, lines.askColor);
      this.pushQuoteLine(painted, bidY, lines.bidColor);
    }
    // The last price keeps its own line whatever the Bid and ask setting does with the pair.
    this.pushQuoteLine(painted, lastY, lines.lastColor);
    if (painted.length > 0) {
      this.strokeQuoteLines(context, width, height, painted);
    }
  }

  /** Adds one quote line to the ones to stroke, when its price has a coordinate on the canvas. */
  private pushQuoteLine(painted: PaintedQuoteLine[], y: number | undefined, color: string): void {
    if (y !== undefined) {
      painted.push({ y, color });
    }
  }

  private paintAxis(width: number, height: number, axisWidth: number, dpr: number): void {
    this.axisCanvas.style.left = `${width}px`;
    const context = this.axisCanvas.getContext('2d');
    if (context === null) {
      return;
    }
    syncCanvasSize(this.axisCanvas, context, this.axisSize, axisWidth, height, dpr);
    context.clearRect(0, 0, axisWidth, height);
    if (axisWidth <= 0) {
      return;
    }
    this.source.paintAxisTags(context, height);
    const box = this.source.pointerPriceLabelBox();
    if (box !== null) {
      context.clearRect(Math.floor(box.x), Math.floor(box.y), Math.ceil(box.width), Math.ceil(box.height));
    }
  }

  private quoteY(price: number | undefined, height: number): number | undefined {
    if (price === undefined) {
      return undefined;
    }
    const y = this.source.priceToY(price);
    if (y === null || Number.isNaN(y)) {
      return undefined;
    }
    return Math.min(Math.max(y, 0), height);
  }

  private strokeQuoteLines(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
    lines: readonly PaintedQuoteLine[],
  ): void {
    const clipRects = collectTradingClipRects(this.source.overlayState);
    context.save();
    if (clipRects.length > 0) {
      context.beginPath();
      context.rect(0, 0, width, height);
      for (const clip of clipRects) {
        context.rect(clip.x, clip.y, clip.w, clip.h);
      }
      context.clip('evenodd');
    }
    context.lineWidth = 1;
    context.setLineDash([4, 4]);
    for (const line of lines) {
      const y = Math.floor(line.y) + 0.5;
      context.strokeStyle = line.color;
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(width, y);
      context.stroke();
    }
    context.restore();
  }
}

/**
 * The chart hookups the overlay paints through, kept structural so this module imports no controller,
 * primitive or readouts type and stays free of import cycles.
 */
export interface QuoteOverlayTargets {
  priceLines: { setOnQuoteOverlay: (onQuoteLines: (() => void) | undefined) => void };
  priceTags: {
    setOnChartPaint: (onChartPaint: (() => void) | undefined) => void;
    hasVisibleTags: () => boolean;
  };
  readouts: { connectQuoteOverlay: (onQuoteLines: () => void, hasVisibleTags: () => boolean) => void };
}

/** The targets `detachQuoteOverlay` unhooks: the overlay's own teardown asks nothing of the readouts. */
export type QuoteOverlayDetachTargets = Pick<QuoteOverlayTargets, 'priceLines' | 'priceTags'>;

/**
 * Builds the canvas from the chart's own pieces and hooks it to the Bid/Ask price lines, the axis tags and
 * the readouts, so a chart wires all of them with one call.
 */
export function attachQuoteOverlay(
  source: ConstructorParameters<typeof QuoteOverlayCanvas>[0],
  targets: QuoteOverlayTargets,
): QuoteOverlayCanvas {
  const overlay = new QuoteOverlayCanvas(source);
  targets.priceLines.setOnQuoteOverlay(() => overlay.schedulePaint());
  targets.priceTags.setOnChartPaint(() => overlay.paintNow());
  targets.readouts.connectQuoteOverlay(
    () => overlay.schedulePaint(),
    () => targets.priceTags.hasVisibleTags(),
  );
  return overlay;
}

/** Unhooks the overlay's callbacks and destroys it, leaving nothing of it on the price lines or the tags. */
export function detachQuoteOverlay(overlay: QuoteOverlayCanvas, targets: QuoteOverlayDetachTargets): void {
  targets.priceLines.setOnQuoteOverlay(undefined);
  targets.priceTags.setOnChartPaint(undefined);
  overlay.destroy();
}
