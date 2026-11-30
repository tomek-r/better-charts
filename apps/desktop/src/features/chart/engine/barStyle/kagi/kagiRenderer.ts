import type { CustomBarItemData, PaneRendererCustomData, PriceToCoordinateConverter, Time } from 'lightweight-charts';
import type { DevicePixelRatios } from '../barBodyWidth';
import { CustomBarRenderer, type SeriesRenderingTarget, type VisibleBarIndices } from '../customBarRenderer';
import { KAGI_DEFAULT_OPTIONS, kagiStylePaint, type KagiOptions } from './kagiOptions';
import type { KagiPoint } from './kagiPoint';
import { kagiStrokes, openingStyleOf, type KagiStroke, type KagiStrokeStyle } from './kagiStrokes';

/** One straight piece of the line, in media pixels: where it runs and the style it is drawn in. */
interface KagiSegment {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly style: KagiStrokeStyle;
}

/** The line's strokes, together with the very points they were read from, so a later paint can reuse them. */
interface KagiStrokeMemo {
  readonly points: readonly KagiPoint[];
  readonly strokes: readonly KagiStroke[];
}

/** A pen: the colour and device width that a run of pieces is stroked with. */
interface KagiPen {
  readonly color: string;
  readonly width: number;
}

/** The thinnest a stroke can be drawn, so a one-pixel yin line never falls below a device pixel. */
const ONE_DEVICE_PIXEL = 1;

/** The pieces one stroke draws: the horizontal that joins it to the stroke before it, then its own line. */
function strokeSegments(
  index: number,
  bar: CustomBarItemData<Time, KagiPoint>,
  stroke: KagiStroke,
  barSpacing: number,
  priceConverter: PriceToCoordinateConverter,
): KagiSegment[] {
  const openY = priceConverter(stroke.open);
  const closeY = priceConverter(stroke.close);
  if (openY === null || closeY === null) {
    return [];
  }
  const segments: KagiSegment[] = [];
  const openStyle = openingStyleOf(stroke);
  if (index > 0) {
    // Two strokes turn at the price the later one opens at, which a horizontal one bar slot long runs along.
    segments.push({ x1: bar.x - barSpacing, y1: openY, x2: bar.x, y2: openY, style: openStyle });
  }
  const brokenY = stroke.brokenLevel === null ? null : priceConverter(stroke.brokenLevel);
  if (brokenY === null) {
    segments.push({ x1: bar.x, y1: openY, x2: bar.x, y2: closeY, style: stroke.style });
    return segments;
  }
  segments.push({ x1: bar.x, y1: openY, x2: bar.x, y2: brokenY, style: openStyle });
  segments.push({ x1: bar.x, y1: brokenY, x2: bar.x, y2: closeY, style: stroke.style });
  return segments;
}

/** The visible bars as the pieces the line draws, in the bars' own order. */
function kagiSegments(
  data: PaneRendererCustomData<Time, KagiPoint>,
  strokes: readonly KagiStroke[],
  visibleBars: VisibleBarIndices,
  priceConverter: PriceToCoordinateConverter,
): KagiSegment[] {
  const segments: KagiSegment[] = [];
  for (let index = visibleBars.from; index < visibleBars.to; index += 1) {
    const bar = data.bars[index];
    const stroke = strokes[index];
    if (bar !== undefined && stroke !== undefined) {
      segments.push(...strokeSegments(index, bar, stroke, data.barSpacing, priceConverter));
    }
  }
  return segments;
}

/** A stroke's centre on the device grid: an odd thickness sits on a half pixel, so both its edges land whole. */
function crispCentre(mediaValue: number, pixelRatio: number, deviceWidth: number): number {
  const scaled = mediaValue * pixelRatio;
  return deviceWidth % 2 === 0 ? Math.round(scaled) : Math.floor(scaled) + 0.5;
}

/** The colour and device width a piece is stroked with, scaled across its own direction. */
function penOf(options: KagiOptions, segment: KagiSegment, ratios: DevicePixelRatios): KagiPen {
  const paint = kagiStylePaint(options, segment.style);
  const across = segment.x1 === segment.x2 ? ratios.horizontalPixelRatio : ratios.verticalPixelRatio;
  return { color: paint.color, width: Math.max(ONE_DEVICE_PIXEL, Math.round(paint.width * across)) };
}

/** Traces one piece into the current path, its line centred on the device grid so it covers whole pixels. */
function traceSegment(
  context: CanvasRenderingContext2D,
  segment: KagiSegment,
  ratios: DevicePixelRatios,
  deviceWidth: number,
): void {
  if (segment.x1 === segment.x2) {
    const x = crispCentre(segment.x1, ratios.horizontalPixelRatio, deviceWidth);
    context.moveTo(x, segment.y1 * ratios.verticalPixelRatio);
    context.lineTo(x, segment.y2 * ratios.verticalPixelRatio);
    return;
  }
  const y = crispCentre(segment.y1, ratios.verticalPixelRatio, deviceWidth);
  context.moveTo(segment.x1 * ratios.horizontalPixelRatio, y);
  context.lineTo(segment.x2 * ratios.horizontalPixelRatio, y);
}

/**
 * Paints the pieces in the bars' order, stroking each run of neighbours that share a pen in one path: the run then
 * costs one state change and one draw call instead of one of each per piece, and traces the same geometry either way.
 */
function paintSegments(
  context: CanvasRenderingContext2D,
  options: KagiOptions,
  segments: readonly KagiSegment[],
  ratios: DevicePixelRatios,
): void {
  let pen: KagiPen | null = null;
  for (const segment of segments) {
    const next = penOf(options, segment, ratios);
    if (pen === null || next.color !== pen.color || next.width !== pen.width) {
      if (pen !== null) {
        context.stroke();
      }
      context.strokeStyle = next.color;
      context.lineWidth = next.width;
      context.beginPath();
      pen = next;
    }
    traceSegment(context, segment, ratios, next.width);
  }
  if (pen !== null) {
    context.stroke();
  }
}

/**
 * The custom series renderer of the Kagi line: one continuous stepped line, each bar a vertical stroke from its
 * open to its close in the bar's slot, joined to the stroke before it by a horizontal one slot long at the
 * turning price, drawn thick yang where the line broke a shoulder and thin yin where it broke a waist.
 */
export class KagiRenderer extends CustomBarRenderer<KagiPoint, KagiOptions> {
  protected override options: KagiOptions = KAGI_DEFAULT_OPTIONS;

  private strokeMemo: KagiStrokeMemo | null = null;

  protected drawVisibleBars(
    target: SeriesRenderingTarget,
    priceConverter: PriceToCoordinateConverter,
    data: PaneRendererCustomData<Time, KagiPoint>,
    visibleBars: VisibleBarIndices,
  ): void {
    // A stroke's style follows from every stroke before it, so the line is segmented on the whole chart's bars and
    // the result kept until one of those bars changes, rather than rescanned on every pan, zoom and hover.
    const strokes = this.strokesOf(data.bars);
    const segments = kagiSegments(data, strokes, visibleBars, priceConverter);
    if (segments.length === 0) {
      return;
    }
    target.useBitmapCoordinateSpace(({ context, horizontalPixelRatio, verticalPixelRatio }) => {
      context.save();
      const ratios: DevicePixelRatios = { horizontalPixelRatio, verticalPixelRatio };
      paintSegments(context, this.options, segments, ratios);
      context.restore();
    });
  }

  /**
   * The whole line's strokes, segmented again only when one of the bars hands over a new data object: the memo
   * keeps the very points it read, so a pan, a zoom or a hover finds every one of them unchanged and reuses them.
   */
  private strokesOf(bars: readonly CustomBarItemData<Time, KagiPoint>[]): readonly KagiStroke[] {
    const memo = this.strokeMemo;
    if (
      memo !== null &&
      memo.points.length === bars.length &&
      memo.points.every((point, index) => point === bars[index]?.originalData)
    ) {
      return memo.strokes;
    }
    const points = bars.map((bar) => bar.originalData);
    const strokes = kagiStrokes(points);
    this.strokeMemo = { points, strokes };
    return strokes;
  }
}
