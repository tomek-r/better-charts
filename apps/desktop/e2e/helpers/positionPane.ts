import type { PanePoint } from '../../src/features/tools/geometry/lineGeometry';
import { MS_PER_SECOND } from '../../src/shared/time/units';

/** The pane both tool specs work on: bars twenty pixels apart over a 600×400 pane, prices 0 to 400. */
export const PANE_WIDTH_PX = 600;
export const PANE_HEIGHT_PX = 400;
export const SLOT_WIDTH_PX = 20;

/** The two decimals the chart shows its prices with. */
export const PRICE_PRECISION = 2;

/** One whole day in seconds: a series of bars this long is a daily one. */
export const SECONDS_PER_DAY = 86_400;

/** The width one character measures at in a recording canvas, in pane CSS px. */
const CHARACTER_WIDTH_PX = 5;

/** One bar a spec's host draws: the instant it prints at and the range it spans. */
export interface PaneBar {
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
}

/** The box a host's chart covers in the pane, in pane CSS px. */
export interface PaneRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The bars a spec's host draws: the series itself, its bar length and the instant its first bar sits at. */
export interface PaneSeries {
  readonly bars: readonly PaneBar[];
  readonly intervalSeconds: number;
  readonly firstBarSeconds: number;
}

/** Where a price sits on a host's pane: the pane y of a price, and the price of a pane y. */
export interface PanePriceAxis {
  readonly priceToY: (price: number) => number;
  readonly yToPrice: (y: number) => number;
}

/**
 * The price mapping of the pane both tool specs work on: prices span 0 to its height, so a price sits that many
 * pixels above the pane's bottom edge.
 */
export const PANE_PRICE_AXIS: PanePriceAxis = {
  priceToY: (price: number) => PANE_HEIGHT_PX - price,
  yToPrice: (y: number) => PANE_HEIGHT_PX - y,
};

/** Where a price sits on the pane both tool specs work on. */
export function paneY(price: number): number {
  return PANE_PRICE_AXIS.priceToY(price);
}

/** The half of a chart host both tool specs build alike: the bar series it draws and the pane it maps it on. */
export interface PaneHostAxes {
  readonly barSeries: {
    readonly bars: readonly PaneBar[];
    readonly timeframe: string;
    readonly intervalSeconds: number;
    readonly pricePrecision: number;
    readonly lastBar: () => PaneBar | undefined;
  };
  readonly geometry: {
    readonly viewport: () => { readonly chartRect: PaneRect };
    readonly fractionalSlotAt: (x: number) => number;
    readonly slotAt: (x: number) => number;
    readonly timeToX: (timeMs: number) => number;
    readonly priceToY: (price: number) => number;
    readonly yToPrice: (y: number) => number;
  };
}

/** The timeframe a fake chart names a series of bars `intervalSeconds` long: a minute, or a day from a day on. */
function timeframeOf(intervalSeconds: number): string {
  if (intervalSeconds >= SECONDS_PER_DAY) {
    return 'D1';
  }
  return 'M1';
}

/** The bar series and the pane mapping a tool spec's host answers its tool with. */
export function paneHostAxesOf(series: PaneSeries, priceAxis: PanePriceAxis): PaneHostAxes {
  const { bars, intervalSeconds, firstBarSeconds } = series;
  return {
    barSeries: {
      bars,
      timeframe: timeframeOf(intervalSeconds),
      intervalSeconds,
      pricePrecision: PRICE_PRECISION,
      lastBar: () => bars[bars.length - 1],
    },
    geometry: {
      viewport: () => ({ chartRect: { x: 0, y: 0, width: PANE_WIDTH_PX, height: PANE_HEIGHT_PX } }),
      fractionalSlotAt: (x: number) => x / SLOT_WIDTH_PX,
      slotAt: (x: number) => Math.floor(x / SLOT_WIDTH_PX),
      timeToX: (timeMs: number) => ((timeMs / MS_PER_SECOND - firstBarSeconds) / intervalSeconds) * SLOT_WIDTH_PX,
      priceToY: priceAxis.priceToY,
      yToPrice: priceAxis.yToPrice,
    },
  };
}

/** A text one paint wrote: what it says, where and in what colour. */
export interface PaintedText {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly color: string;
}

/** A box one paint filled: where it covers the pane and in what colour. */
export interface PaintedBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly color: string;
}

/** A stroked path one paint drew: the points it passed through and the style it was stroked in. */
export interface PaintedPath {
  readonly points: readonly PanePoint[];
  readonly color: string;
  readonly width: number;
  readonly dash: readonly number[];
}

/** A filled shape one paint drew: its vertices and the colour it filled in. */
export interface PaintedShape {
  readonly points: readonly PanePoint[];
  readonly color: string;
}

/** What a recording canvas kept of one paint. */
export interface RecordedPaint {
  readonly context: CanvasRenderingContext2D;
  readonly texts: PaintedText[];
  readonly boxes: PaintedBox[];
  readonly paths: PaintedPath[];
  readonly shapes: PaintedShape[];
}

/** A canvas context that measures every character alike and records the paths, boxes and texts a paint writes. */
export function recordingCanvas(): RecordedPaint {
  const texts: PaintedText[] = [];
  const boxes: PaintedBox[] = [];
  const paths: PaintedPath[] = [];
  const shapes: PaintedShape[] = [];
  let fillStyle = '';
  let strokeStyle = '';
  let lineWidth = 0;
  let dash: readonly number[] = [];
  let path: PanePoint[] = [];
  let pendingBox: { left: number; top: number; width: number; height: number } | null = null;
  const context = {
    save: () => undefined,
    restore: () => undefined,
    beginPath: () => {
      path = [];
      pendingBox = null;
    },
    moveTo: (x: number, y: number) => {
      path.push({ x, y });
    },
    lineTo: (x: number, y: number) => {
      path.push({ x, y });
    },
    closePath: () => undefined,
    roundRect: (left: number, top: number, width: number, height: number) => {
      pendingBox = { left, top, width, height };
    },
    fill: () => {
      if (pendingBox !== null) {
        boxes.push({ ...pendingBox, color: fillStyle });
        pendingBox = null;
        return;
      }
      shapes.push({ points: [...path], color: fillStyle });
    },
    stroke: () => {
      paths.push({ points: [...path], color: strokeStyle, width: lineWidth, dash: [...dash] });
    },
    fillText: (text: string, x: number, y: number) => {
      texts.push({ text, x, y, color: fillStyle });
    },
    measureText: (text: string) => ({ width: text.length * CHARACTER_WIDTH_PX }),
    setLineDash: (pattern: number[]) => {
      dash = pattern;
    },
    get fillStyle() {
      return fillStyle;
    },
    set fillStyle(value: string) {
      fillStyle = value;
    },
    get strokeStyle() {
      return strokeStyle;
    },
    set strokeStyle(value: string) {
      strokeStyle = value;
    },
    get lineWidth() {
      return lineWidth;
    },
    set lineWidth(value: number) {
      lineWidth = value;
    },
  } as unknown as CanvasRenderingContext2D;
  return { context, texts, boxes, paths, shapes };
}
