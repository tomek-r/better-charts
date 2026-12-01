import { dashPatternOf } from '../../../shared/canvas/dashPatterns';
import { palette } from '../../../shared/theme/palette';
import { formatPointPrice } from '../../chart/engine/drawings/drawingRecord';
import type { ChartDrawingPaintTarget, ChartDrawTarget } from '../../chart/engine/tools/toolContract';
import type { LineDrawStyle } from './lineSettingsSchemas';

/**
 * The canvas work the geometric drawings share: a segment in its stored style, a crisp one-pixel
 * horizontal or vertical line, the handles a selected drawing shows, a filled polygon, the text a
 * line carries and the price-axis tags of a selected drawing's anchors.
 *
 * Everything paints in pane CSS px on the target's media-space context, except the orthogonal line,
 * which snaps to the canvas' device pixels. Each function saves and restores what it sets, so no
 * caller inherits a style, a dash or a transform.
 */

/** A box in pane CSS px, e.g. where the `+ Add text` cue was painted and can be pressed. */
export interface TextHitBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The text a selected drawing offers while it has none of its own. */
const ADD_TEXT_CUE = '+ Add text';

/** Radius of a round handle, in pane CSS px. */
const HANDLE_RADIUS = 4.5;
/** Half the side of a square handle: an 8×8 box. */
const HANDLE_SQUARE_HALF = 4;
const HANDLE_SQUARE_RADIUS = 2;
/** How far the translucent hover halo reaches past the handle's centre. */
const HANDLE_HALO_RADIUS = 8;
const HANDLE_HALO_ALPHA = 0.22;
const HANDLE_LINE_WIDTH = 1;
const HANDLE_FILL = palette.panel;

const TEXT_MASK_RADIUS = 2;
const TEXT_MASK_PADDING_X = 3;
const TEXT_MASK_PADDING_Y = 1;
const TEXT_MASK_COLOR = palette.panel;
const ADD_TEXT_COLOR = palette.muted;

const AXIS_TAG_FONT_SIZE = 11;
const AXIS_TAG_FONT = `400 ${AXIS_TAG_FONT_SIZE}px system-ui, sans-serif`;
const AXIS_TAG_PADDING_X = 4;
const AXIS_TAG_PADDING_Y = 2;
const AXIS_TAG_RADIUS = 2;

const FULL_CIRCLE_RADIANS = Math.PI * 2;
const HALF_TURN_RADIANS = Math.PI;
const QUARTER_TURN_RADIANS = HALF_TURN_RADIANS / 2;

/** The canvas font of a drawing's text, at the size its settings ask for. */
function textFont(fontSize: number): string {
  return `400 ${fontSize}px system-ui, sans-serif`;
}

/** Whether every coordinate the caller handed in can be painted; an off-scale price is NaN. */
function allFinite(...values: number[]): boolean {
  return values.every(Number.isFinite);
}

/** Strokes and dashes in the colour, width and pattern one `line` style stores. */
export function applyLineStyle(ctx: CanvasRenderingContext2D, style: LineDrawStyle): void {
  const pattern = dashPatternOf(style.style);
  ctx.strokeStyle = style.color;
  ctx.lineWidth = style.width;
  ctx.setLineDash(pattern === undefined ? [] : [...pattern]);
}

/** One segment in its stored style; a hidden line paints nothing at all. */
export function drawStyledSegment(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  style: LineDrawStyle,
): void {
  if (!style.visible || !allFinite(x1, y1, x2, y2)) {
    return;
  }
  ctx.save();
  applyLineStyle(ctx, style);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

/**
 * A horizontal or vertical line on the canvas' device pixels, so a one-pixel line is one pixel and
 * not two at half alpha. `pos` is the y of a horizontal line and the x of a vertical one; `from` and
 * `to` are the two ends along the other axis, both in pane CSS px. The dashes are rounded to whole
 * device pixels too, so a dashed line keeps its rhythm at every pixel ratio.
 */
export function drawCrispOrthogonalLine(
  target: ChartDrawTarget | ChartDrawingPaintTarget,
  orientation: 'horizontal' | 'vertical',
  pos: number,
  from: number,
  to: number,
  style: LineDrawStyle,
): void {
  if (!style.visible || !allFinite(pos, from, to)) {
    return;
  }
  const horizontal = orientation === 'horizontal';
  const acrossRatio = horizontal ? target.bitmap.verticalPixelRatio : target.bitmap.horizontalPixelRatio;
  const alongRatio = horizontal ? target.bitmap.horizontalPixelRatio : target.bitmap.verticalPixelRatio;
  const thickness = Math.max(1, Math.round(style.width * acrossRatio));
  const acrossStart = Math.round(pos * acrossRatio - thickness / 2);
  const firstAlong = Math.round(Math.min(from, to) * alongRatio);
  const length = Math.round(Math.max(from, to) * alongRatio) - firstAlong;
  if (length <= 0) {
    return;
  }
  const runs = dashRuns(length, dashPatternOf(style.style), alongRatio);
  target.bitmap.withContext((context) => {
    context.fillStyle = style.color;
    for (const { start, run } of runs) {
      if (horizontal) {
        context.fillRect(firstAlong + start, acrossStart, run, thickness);
      } else {
        context.fillRect(acrossStart, firstAlong + start, thickness, run);
      }
    }
  });
}

/**
 * The runs a dashed straight line is painted in, along the line, in device pixels. A solid line is
 * one run of the whole length; every run is rounded to a whole device pixel, so a one-pixel dot stays
 * one pixel wide at any pixel ratio.
 */
function dashRuns(
  length: number,
  pattern: readonly number[] | undefined,
  ratio: number,
): Array<{ start: number; run: number }> {
  if (pattern === undefined) {
    return [{ start: 0, run: length }];
  }
  const runs: Array<{ start: number; run: number }> = [];
  let offset = 0;
  let index = 0;
  while (offset < length) {
    const step = Math.max(1, Math.round(pattern[index % pattern.length] * ratio));
    if (index % 2 === 0) {
      runs.push({ start: offset, run: Math.min(step, length - offset) });
    }
    offset += step;
    index += 1;
  }
  return runs;
}

/** One selection handle as a round grip; a hovered one gains a soft halo in its own stroke colour. */
export function drawHandleCircle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  strokeColor: string,
  hovered = false,
): void {
  paintHandleHalo(ctx, x, y, strokeColor, hovered);
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, HANDLE_RADIUS, 0, FULL_CIRCLE_RADIANS);
  ctx.fillStyle = HANDLE_FILL;
  ctx.fill();
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = HANDLE_LINE_WIDTH;
  ctx.stroke();
  ctx.restore();
}

/** One selection handle as a small rounded square, for the anchors a drag moves in one axis. */
export function drawHandleSquare(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  strokeColor: string,
  hovered = false,
): void {
  paintHandleHalo(ctx, x, y, strokeColor, hovered);
  const side = HANDLE_SQUARE_HALF * 2;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x - HANDLE_SQUARE_HALF, y - HANDLE_SQUARE_HALF, side, side, HANDLE_SQUARE_RADIUS);
  ctx.fillStyle = HANDLE_FILL;
  ctx.fill();
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = HANDLE_LINE_WIDTH;
  ctx.stroke();
  ctx.restore();
}

/** A translucent disc under a hovered handle, in the handle's own colour, so it reads as reachable. */
function paintHandleHalo(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  strokeColor: string,
  hovered: boolean,
): void {
  if (!hovered) {
    return;
  }
  ctx.save();
  ctx.globalAlpha = HANDLE_HALO_ALPHA;
  ctx.fillStyle = strokeColor;
  ctx.beginPath();
  ctx.arc(x, y, HANDLE_HALO_RADIUS, 0, FULL_CIRCLE_RADIANS);
  ctx.fill();
  ctx.restore();
}

/** A closed shape filled in one colour, e.g. the body of a triangle or the band of a channel. */
export function drawFillPolygon(
  ctx: CanvasRenderingContext2D,
  vertices: readonly { x: number; y: number }[],
  color: string,
): void {
  if (vertices.length < 3 || vertices.some(({ x, y }) => !allFinite(x, y))) {
    return;
  }
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(vertices[0].x, vertices[0].y);
  for (const { x, y } of vertices.slice(1)) {
    ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

/**
 * The text a line carries, centred on the line's midpoint and turned to the line's screen angle, so
 * it reads along the line. A line pointing left is flipped a half turn, keeping the text upright and
 * left to right, and a panel-coloured mask behind it keeps it legible over the price bars.
 *
 * A selected line with no text offers the `+ Add text` cue instead, and answers the box it covers in
 * pane CSS px, which is what a press on the cue is matched against; a line with text answers none.
 */
export function drawAngledLineText(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  text: string,
  options: { color: string; fontSize: number; selected?: boolean },
): { hitBox?: TextHitBox } {
  const label = text.trim();
  if (label !== '') {
    paintAngledText(ctx, x1, y1, x2, y2, label, options);
    return {};
  }
  if (options.selected !== true) {
    return {};
  }
  const hitBox = paintAddTextCue(ctx, x1, y1, x2, y2, options.fontSize);
  return hitBox === undefined ? {} : { hitBox };
}

/** The label of a line, turned to the line's readable angle and centred on its midpoint. */
function paintAngledText(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  label: string,
  options: { color: string; fontSize: number },
): void {
  const middle = midpoint(x1, y1, x2, y2);
  if (middle === undefined) {
    return;
  }
  ctx.save();
  ctx.translate(middle.x, middle.y);
  ctx.rotate(readableTextAngle(x1, y1, x2, y2));
  ctx.font = textFont(options.fontSize);
  paintTextMask(ctx, ctx.measureText(label).width, options.fontSize);
  ctx.fillStyle = options.color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 0, 0);
  ctx.restore();
}

/** The `+ Add text` cue a selected empty line offers, centred on the line's midpoint. */
function paintAddTextCue(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  fontSize: number,
): TextHitBox | undefined {
  const middle = midpoint(x1, y1, x2, y2);
  if (middle === undefined) {
    return undefined;
  }
  ctx.save();
  ctx.translate(middle.x, middle.y);
  ctx.font = textFont(fontSize);
  const textWidth = ctx.measureText(ADD_TEXT_CUE).width;
  paintTextMask(ctx, textWidth, fontSize);
  ctx.fillStyle = ADD_TEXT_COLOR;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(ADD_TEXT_CUE, 0, 0);
  ctx.restore();
  const width = textWidth + TEXT_MASK_PADDING_X * 2;
  const height = fontSize + TEXT_MASK_PADDING_Y * 2;
  return { x: middle.x - width / 2, y: middle.y - height / 2, width, height };
}

/** The point halfway along the line, or undefined while the line's ends name no point. */
function midpoint(x1: number, y1: number, x2: number, y2: number): { x: number; y: number } | undefined {
  const x = (x1 + x2) / 2;
  const y = (y1 + y2) / 2;
  return allFinite(x, y) ? { x, y } : undefined;
}

/** The screen angle of the line in radians, flipped a half turn whenever the line points left. */
function readableTextAngle(x1: number, y1: number, x2: number, y2: number): number {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  if (angle > QUARTER_TURN_RADIANS) {
    return angle - HALF_TURN_RADIANS;
  }
  if (angle <= -QUARTER_TURN_RADIANS) {
    return angle + HALF_TURN_RADIANS;
  }
  return angle;
}

/** Fills the panel-coloured mask behind a text, centred on the text's own box. */
function paintTextMask(ctx: CanvasRenderingContext2D, width: number, fontSize: number): void {
  const halfWidth = width / 2 + TEXT_MASK_PADDING_X;
  const halfHeight = fontSize / 2 + TEXT_MASK_PADDING_Y;
  ctx.beginPath();
  ctx.roundRect(-halfWidth, -halfHeight, halfWidth * 2, halfHeight * 2, TEXT_MASK_RADIUS);
  ctx.fillStyle = TEXT_MASK_COLOR;
  ctx.fill();
}

/**
 * The price-axis tags of a selected drawing's anchors: one accent box per anchor price, at the axis'
 * left edge with the price written in it, so the price of every grabbed anchor is readable without a
 * crosshair. The engine hands this pass a context shifted by the pane width, so pane x still applies
 * and the axis starts at the pane's right edge. A price the scale cannot place, or one whose box would
 * leave the axis, paints nothing; duplicated prices share one tag.
 */
export function drawPriceAxisAnchorTags(target: ChartDrawTarget, prices: readonly number[], accentColor: string): void {
  if (target.layer.surface !== 'priceAxis' || target.layer.depth !== 'belowTradingOverlays') {
    return;
  }
  const { context, viewport } = target;
  const paneWidth = viewport.chartRect.width;
  const paneHeight = viewport.chartRect.height;
  const tagged = new Set<number>();
  for (const price of prices) {
    if (!Number.isFinite(price) || tagged.has(price)) {
      continue;
    }
    const y = viewport.priceToY(price);
    if (!Number.isFinite(y) || y < 0 || y > paneHeight) {
      continue;
    }
    tagged.add(price);
    paintAxisTag(context, paneWidth, y, formatPointPrice(price), accentColor);
  }
}

/** One anchor tag: an accent box at the axis' left edge, the anchor price written inside it. */
function paintAxisTag(
  ctx: CanvasRenderingContext2D,
  axisLeft: number,
  y: number,
  text: string,
  accentColor: string,
): void {
  ctx.save();
  ctx.font = AXIS_TAG_FONT;
  const width = Math.ceil(ctx.measureText(text).width) + AXIS_TAG_PADDING_X * 2;
  const height = AXIS_TAG_FONT_SIZE + AXIS_TAG_PADDING_Y * 2;
  const top = Math.round(y - height / 2);
  ctx.beginPath();
  ctx.roundRect(axisLeft, top, width, height, [0, AXIS_TAG_RADIUS, AXIS_TAG_RADIUS, 0]);
  ctx.fillStyle = accentColor;
  ctx.fill();
  ctx.fillStyle = palette.textBright;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, axisLeft + width / 2, top + height / 2);
  ctx.restore();
}
