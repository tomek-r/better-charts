import { dashPatternOf } from '../../../shared/canvas/dashPatterns';
import { palette } from '../../../shared/theme/palette';
import { formatPointPrice } from '../../chart/engine/drawings/drawingRecord';
import type { ChartDrawingPaintTarget, ChartDrawTarget } from '../../chart/engine/tools/toolContract';
import { clipLineToRect, type PanePoint, type PaneSegment } from './lineGeometry';
import type { LineDrawStyle, TextHorizontalAlign, TextVerticalAlign } from './lineSettingsSchemas';

/**
 * The canvas work the geometric drawings share: a segment in its stored style, a crisp one-pixel
 * horizontal or vertical line, the handles a selected drawing shows, a filled polygon, the text a
 * line carries, the style options a line paints on itself — its middle point, its anchors' price labels
 * and an arrowhead on either end — and the price-axis tags of a selected drawing's anchors.
 *
 * Everything paints in pane CSS px on the target's media-space context, except the orthogonal line,
 * which snaps to the canvas' device pixels. Each function saves and restores what it sets, so no
 * caller inherits a style, a dash or a transform.
 */

/**
 * A box in pane CSS px, e.g. where the `+ Add text` cue was painted and can be pressed. `x` and `y` are the
 * top-left of the box before it is turned, and `angle` is the rotation it was painted at in radians, so a
 * press is matched in the cue's own frame; a cue painted upright leaves the angle out. `fontSize` is the
 * text size the box was measured at, so an editor opened on it types at the size the text is painted at.
 */
export interface TextHitBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly angle?: number;
  readonly fontSize?: number;
}

/** The text a selected drawing offers while it has none of its own. */
export const ADD_TEXT_CUE = '+ Add text';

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

const TEXT_MASK_RADIUS = 4;
const TEXT_MASK_PADDING_X = 8;
const TEXT_MASK_PADDING_Y = 4;
/** A line of text takes 1.25 times its font size, which leaves the lines of a multi-line text apart. */
const TEXT_LINE_HEIGHT_FACTOR = 1.25;
/** How far a text aligned to an end of its line sits inside that end, at most a quarter of the line. */
const TEXT_EDGE_INSET = 12;
/**
 * How far a text aligned to the top or the bottom of its line clears the line by, in pane CSS px. A drawing
 * whose own geometry states the gap its text stands clear by takes this off the point it hands over.
 */
export const TEXT_ALIGN_CLEARANCE = 6;
const TEXT_MASK_COLOR = palette.panel;
const ADD_TEXT_COLOR = palette.muted;

const AXIS_TAG_FONT_SIZE = 11;
const AXIS_TAG_PADDING_X = 4;
const AXIS_TAG_PADDING_Y = 2;
const AXIS_TAG_RADIUS = 2;

const FULL_CIRCLE_RADIANS = Math.PI * 2;
const HALF_TURN_RADIANS = Math.PI;
const QUARTER_TURN_RADIANS = HALF_TURN_RADIANS / 2;
/** The angle an upright label is written at: no turn at all. */
const UPRIGHT_TEXT_ANGLE = 0;

/** The canvas font of a drawing's text, at the size, weight and slant its settings ask for. */
export function textFont(fontSize: number, bold: boolean, italic: boolean): string {
  return `${italic ? 'italic ' : ''}${bold ? '700' : '400'} ${fontSize}px system-ui, sans-serif`;
}

/** How a tag's text is written: the canvas font itself, and the height of the box that holds the text. */
interface TagFont {
  readonly css: string;
  readonly boxHeight: number;
}

/** A tag's font at one size, its box standing on the tag's own padding above and below the text. */
function tagFontOf(size: number): TagFont {
  return { css: textFont(size, false, false), boxHeight: size + AXIS_TAG_PADDING_Y * 2 };
}

/** The font every tag on an axis is written in: the tag style at its own size. */
const AXIS_TAG_FONT = tagFontOf(AXIS_TAG_FONT_SIZE);

/** Whether every coordinate the caller handed in can be painted; an off-scale price is NaN. */
function allFinite(...values: number[]): boolean {
  return values.every(Number.isFinite);
}

/** The point halfway between two pane points, in pane CSS px. */
export function midpointOf(from: PanePoint, to: PanePoint): PanePoint {
  return { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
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
 * A polyline in its stored style, with every off-scale price breaking the line there rather than
 * dragging it to NaN: each unbroken stretch on the pane strokes on its own.
 */
export function strokePolyline(
  ctx: CanvasRenderingContext2D,
  points: readonly PanePoint[],
  style: LineDrawStyle,
): void {
  if (!style.visible) {
    return;
  }
  for (const stretch of paneStretchesOf(points)) {
    if (stretch.length > 1) {
      strokeConnectedPoints(ctx, stretch, style);
    }
  }
}

/**
 * Points stroked in the given style with every point joined to the one after it, so a run of them reads as one
 * line; no points paints nothing.
 */
export function strokeConnectedPoints(
  ctx: CanvasRenderingContext2D,
  points: readonly PanePoint[],
  style: LineDrawStyle,
): void {
  const [first, ...rest] = points;
  if (first === undefined) {
    return;
  }
  ctx.save();
  applyLineStyle(ctx, style);
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (const point of rest) {
    ctx.lineTo(point.x, point.y);
  }
  ctx.stroke();
  ctx.restore();
}

/** Every stretch of a polyline whose points all sit on the pane. */
function paneStretchesOf(points: readonly PanePoint[]): PanePoint[][] {
  const stretches: PanePoint[][] = [];
  let stretch: PanePoint[] = [];
  for (const point of points) {
    if (isOnPane(point)) {
      stretch.push(point);
      continue;
    }
    if (stretch.length > 0) {
      stretches.push(stretch);
    }
    stretch = [];
  }
  if (stretch.length > 0) {
    stretches.push(stretch);
  }
  return stretches;
}

/** Whether a point has a pixel to paint: an off-scale price has none. */
function isOnPane(point: PanePoint): boolean {
  return allFinite(point.x, point.y);
}

/**
 * One segment in its stored style, cut to a rect and reached past its ends by its own switches. Returns the
 * clipped segment it painted, or null while the rect cannot place any of it, so a caller that paints nothing
 * more along the line can stop there.
 */
export function drawClippedStyledSegment(
  ctx: CanvasRenderingContext2D,
  rect: { readonly width: number; readonly height: number },
  segment: PaneSegment,
  style: LineDrawStyle,
  extendLeft: boolean,
  extendRight: boolean,
): PaneSegment | null {
  const clipped = clipLineToRect(segment.x1, segment.y1, segment.x2, segment.y2, rect, extendLeft, extendRight);
  if (clipped === null) {
    return null;
  }
  drawStyledSegment(ctx, clipped.x1, clipped.y1, clipped.x2, clipped.y2, style);
  return clipped;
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
 * one pixel wide at any pixel ratio. The crosshair's axes paint their dashes from the same runs.
 */
export function dashRuns(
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

/**
 * The middle point of a line, painted for as long as the drawing is shown whether it is selected or not: a
 * disc in the line's own colour, at the radius of a round handle, where a drag moves the whole line from.
 */
export function drawMiddlePointDot(ctx: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  if (!allFinite(x, y)) {
    return;
  }
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, HANDLE_RADIUS, 0, FULL_CIRCLE_RADIANS);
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

/** How long an end arrowhead is, as a multiple of the line's width, and the shortest one painted. */
const ARROW_LENGTH_PER_WIDTH = 6;
const ARROW_MIN_LENGTH = 8;
/** How far an arrowhead's back corners spread from its axis, as a share of its length. */
const ARROW_SPREAD_SHARE = 0.4;

/**
 * An arrowhead at one end of a line: a triangle filled in the line's colour and sized by its width, its tip
 * on the anchor and its back corners turned towards the rest of the line, so it points away from the drawing.
 * A tip with nothing to point away from paints nothing, as its direction is then undefined.
 */
export function drawLineEndArrow(
  ctx: CanvasRenderingContext2D,
  tip: { readonly x: number; readonly y: number },
  awayFrom: { readonly x: number; readonly y: number },
  style: LineDrawStyle,
): void {
  const reach = Math.hypot(tip.x - awayFrom.x, tip.y - awayFrom.y);
  if (reach === 0) {
    return;
  }
  const unitX = (tip.x - awayFrom.x) / reach;
  const unitY = (tip.y - awayFrom.y) / reach;
  const length = Math.max(ARROW_MIN_LENGTH, style.width * ARROW_LENGTH_PER_WIDTH);
  const spread = length * ARROW_SPREAD_SHARE;
  const tailX = tip.x - unitX * length;
  const tailY = tip.y - unitY * length;
  drawFillPolygon(
    ctx,
    [
      tip,
      { x: tailX - unitY * spread, y: tailY + unitX * spread },
      { x: tailX + unitY * spread, y: tailY - unitX * spread },
    ],
    style.color,
  );
}
/**
 * How a line's label reads: turned to the line's own angle, so the label of a vertical line reads bottom to top,
 * or left upright to be written across the line.
 */
export type LineTextOrientation = 'alongLine' | 'upright';

/** How a line's text is painted, past the colour and size every label names. */
interface AngledTextOptions {
  readonly color: string;
  readonly fontSize: number;
  readonly selected?: boolean;
  /** Whether the label is written bold; omitted reads as regular weight. */
  readonly bold?: boolean;
  /** Whether the label is written italic; omitted reads as upright. */
  readonly italic?: boolean;
  /** Where the label sits against the line: over it, above it or below it. */
  readonly vAlign?: 'top' | 'middle' | 'bottom';
  /** Where the label sits along the line: on its middle, or a short inset inside one of its ends. */
  readonly hAlign?: 'left' | 'center' | 'right';
  /** How the label reads; omitted turns it to the line's own angle, as every drawing without the choice does. */
  readonly orientation?: LineTextOrientation;
}

/** A label as its painter reads it: every option resolved to what the canvas is told. */
interface AngledTextPaint {
  readonly color: string;
  readonly fontSize: number;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly vAlign: TextVerticalAlign;
  readonly hAlign: TextHorizontalAlign;
  readonly orientation: LineTextOrientation;
}

/** The line's two ends in the order its text reads, left to right. */
interface ReadableEnds {
  readonly leftEnd: { readonly x: number; readonly y: number };
  readonly rightEnd: { readonly x: number; readonly y: number };
}

/** Where one text's frame sits on its line, and how its lines are aligned inside that frame. */
interface TextPlacement {
  /** The point the text is turned about, in pane CSS px. */
  readonly x: number;
  readonly y: number;
  /** The canvas alignment its lines are written at, which is also where they start from its own x. */
  readonly textAlign: 'left' | 'center' | 'right';
  /** How far the block's centre sits from the anchor along the text's own x. */
  readonly centerX: number;
  /** How far the block's centre sits from the anchor along the text's own y. */
  readonly centerY: number;
}

/**
 * The text a line carries, turned to the line's screen angle so it reads along the line, in the colour, size,
 * weight, slant and alignment its settings ask for. A line pointing left is flipped a half turn, keeping the
 * text upright and left to right, and a panel-coloured mask behind each written line keeps it legible over the
 * bars. A text centred on the line sits on its midpoint; one aligned to an end sits a short inset inside that
 * end, and one aligned to the top or the bottom clears the line. A text asked for upright is written across the
 * line with no turn at all, which is where the alignments then take their plain screen meaning.
 *
 * A selected line with no text offers the `+ Add text` cue instead, centred on the line's midpoint, and answers
 * the box it covers in pane CSS px together with its angle and text size, which is what a press on the cue is
 * matched against; a line with text answers none.
 */
export function drawAngledLineText(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  text: string,
  options: AngledTextOptions,
): { hitBox?: TextHitBox } {
  const label = text.trim();
  if (label !== '') {
    const hitBox = paintAngledText(ctx, x1, y1, x2, y2, label, textPaintOf(options));
    return options.selected === true && hitBox !== undefined ? { hitBox } : {};
  }
  if (options.selected !== true) {
    return {};
  }
  // The cue is not the label: it reads in the muted colour, upright and centred, whatever the label asks for.
  const cuePaint: AngledTextPaint = {
    ...textPaintOf(options),
    color: ADD_TEXT_COLOR,
    bold: false,
    italic: false,
    vAlign: 'middle',
    hAlign: 'center',
  };
  const hitBox = paintAngledText(ctx, x1, y1, x2, y2, ADD_TEXT_CUE, cuePaint);
  return hitBox === undefined ? {} : { hitBox };
}

/** The paint a line's label asks for, with an unset weight, slant, alignment or orientation reading as its default. */
function textPaintOf(options: AngledTextOptions): AngledTextPaint {
  return {
    color: options.color,
    fontSize: options.fontSize,
    bold: options.bold === true,
    italic: options.italic === true,
    vAlign: options.vAlign ?? 'middle',
    hAlign: options.hAlign ?? 'center',
    orientation: options.orientation ?? 'alongLine',
  };
}

/**
 * A text's lines laid out in the frame its alignment asks for, turned to the line's readable angle, each over
 * the panel-coloured mask of its own line. A line break stacks the text's lines on each other, a line height
 * apart, and the block as a whole is placed against the line. The box the block covers is answered in pane CSS
 * px together with its angle and text size, so a press on it is matched in the text's own frame; a line whose
 * ends name no point paints nothing.
 */
function paintAngledText(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  text: string,
  paint: AngledTextPaint,
): TextHitBox | undefined {
  const angle = textAngleOf(paint, x1, y1, x2, y2);
  const ends = readableEndsOf(x1, y1, x2, y2, angle);
  if (ends === undefined) {
    return undefined;
  }
  ctx.save();
  ctx.font = textFont(paint.fontSize, paint.bold, paint.italic);
  // Splitting on the line break: a text of one line is the whole text, and one of none still has a line.
  const lines = text.split('\n');
  const lineHeight = paint.fontSize * TEXT_LINE_HEIGHT_FACTOR;
  const textWidth = Math.max(...lines.map((line) => ctx.measureText(line).width));
  const textHeight = lineHeight * lines.length;
  const placement = textPlacementOf(ends, angle, textWidth, textHeight, paint);
  if (!allFinite(placement.x, placement.y)) {
    ctx.restore();
    return undefined;
  }
  ctx.translate(placement.x, placement.y);
  ctx.rotate(angle);
  ctx.textAlign = placement.textAlign;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = paint.color;
  lines.forEach((line, index) => {
    // Each baseline sits in the middle of its own line, so a line's mask covers the line it belongs to. The mask
    // keeps its panel colour to itself, so the line written over it is written in the text colour set above.
    const lineY = placement.centerY - textHeight / 2 + lineHeight * (index + 0.5);
    paintLineMask(ctx, line, lineHeight, lineY, placement.textAlign);
    ctx.fillText(line, 0, lineY);
  });
  ctx.restore();
  return cueHitBox(textCenterOf(placement, angle), textWidth, textHeight, angle, paint.fontSize);
}

/** The line's two ends in the order its text reads: along its readable angle, left to right. */
function readableEndsOf(x1: number, y1: number, x2: number, y2: number, angle: number): ReadableEnds | undefined {
  if (!allFinite(x1, y1, x2, y2)) {
    return undefined;
  }
  const forward = (x2 - x1) * Math.cos(angle) + (y2 - y1) * Math.sin(angle) >= 0;
  return forward
    ? { leftEnd: { x: x1, y: y1 }, rightEnd: { x: x2, y: y2 } }
    : { leftEnd: { x: x2, y: y2 }, rightEnd: { x: x1, y: y1 } };
}

/**
 * Where a text's frame sits on its line: the point it is turned about, the canvas alignment its lines are
 * written at, and its centre in that frame. A centred text turns about the line's midpoint; one aligned to an
 * end starts or ends a short inset inside that end, and its centre then follows half its width that way. A text
 * aligned to the top or the bottom of the line clears it by half its height and a small gap.
 */
function textPlacementOf(
  { leftEnd, rightEnd }: ReadableEnds,
  angle: number,
  textWidth: number,
  textHeight: number,
  { hAlign, vAlign }: AngledTextPaint,
): TextPlacement {
  const centerY = verticalOffsetOf(vAlign, textHeight);
  if (hAlign === 'center') {
    return {
      x: (leftEnd.x + rightEnd.x) / 2,
      y: (leftEnd.y + rightEnd.y) / 2,
      textAlign: 'center',
      centerX: 0,
      centerY,
    };
  }
  // An end-aligned text sits a short inset inside its end, shorter still on a short line, so it clears the anchor.
  const inset = Math.min(TEXT_EDGE_INSET, Math.hypot(rightEnd.x - leftEnd.x, rightEnd.y - leftEnd.y) / 4);
  const direction = hAlign === 'left' ? 1 : -1;
  const end = hAlign === 'left' ? leftEnd : rightEnd;
  return {
    x: end.x + direction * inset * Math.cos(angle),
    y: end.y + direction * inset * Math.sin(angle),
    textAlign: hAlign,
    centerX: (direction * textWidth) / 2,
    centerY,
  };
}

/** How far a text's block sits above or below its line, from the vertical alignment it asks for. */
function verticalOffsetOf(vAlign: TextVerticalAlign, textHeight: number): number {
  if (vAlign === 'top') {
    return -(textHeight / 2 + TEXT_ALIGN_CLEARANCE);
  }
  if (vAlign === 'bottom') {
    return textHeight / 2 + TEXT_ALIGN_CLEARANCE;
  }
  return 0;
}

/** The point the whole block of text is centred on, in pane CSS px: its frame's centre turned onto the line. */
function textCenterOf(placement: TextPlacement, angle: number): { x: number; y: number } {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: placement.x + placement.centerX * cos - placement.centerY * sin,
    y: placement.y + placement.centerX * sin + placement.centerY * cos,
  };
}

/**
 * The panel-coloured mask behind one line of a text, and nothing at all for a line with no text on it or for
 * one that sits outside the block the text was measured over, so the mask covers the writing rather than the
 * chart behind it. Each line carries its own box, never one mask over the whole block, and the fill it paints
 * in is restored, so the line written over it keeps the colour the text was given.
 */
function paintLineMask(
  ctx: CanvasRenderingContext2D,
  line: string,
  lineHeight: number,
  lineY: number,
  textAlign: TextPlacement['textAlign'],
): void {
  if (line.trim() === '' || Math.abs(lineY) > lineHeight / 2 + TEXT_MASK_PADDING_Y) {
    return;
  }
  const lineWidth = ctx.measureText(line).width;
  const lineCenterX = lineCenterOf(textAlign, lineWidth);
  // The mask is filled in the panel colour, saved and restored around the fill so that colour never becomes the
  // one the caller's next `fillText` writes the line with.
  ctx.save();
  paintTextMask(ctx, lineCenterX - lineWidth / 2, lineY - lineHeight / 2, lineWidth, lineHeight);
  ctx.restore();
}

/** Where one line of a text is centred in the text's own frame, from the alignment its lines are written at. */
function lineCenterOf(textAlign: TextPlacement['textAlign'], lineWidth: number): number {
  if (textAlign === 'left') {
    return lineWidth / 2;
  }
  return textAlign === 'right' ? -lineWidth / 2 : 0;
}

/** The box a text covers: its own size and padding, turned by the angle it was painted at. */
function cueHitBox(
  center: { x: number; y: number },
  textWidth: number,
  textHeight: number,
  angle: number,
  fontSize: number,
): TextHitBox {
  const width = textWidth + TEXT_MASK_PADDING_X * 2;
  const height = textHeight + TEXT_MASK_PADDING_Y * 2;
  return { x: center.x - width / 2, y: center.y - height / 2, width, height, angle, fontSize };
}

/** The screen angle of the line in radians, flipped a half turn whenever the line points left. */
function readableTextAngle(x1: number, y1: number, x2: number, y2: number): number {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  // An upright line is turned to -90°, so its text reads bottom to top as TradingView writes it.
  if (angle >= QUARTER_TURN_RADIANS) {
    return angle - HALF_TURN_RADIANS;
  }
  if (angle < -QUARTER_TURN_RADIANS) {
    return angle + HALF_TURN_RADIANS;
  }
  return angle;
}

/**
 * The angle a label is written at: the line's own readable angle, or no turn at all while the label reads upright
 * across the line, which keeps a vertical line's text left to right.
 */
function textAngleOf({ orientation }: AngledTextPaint, x1: number, y1: number, x2: number, y2: number): number {
  return orientation === 'upright' ? UPRIGHT_TEXT_ANGLE : readableTextAngle(x1, y1, x2, y2);
}

/** Fills a panel-coloured rounded mask behind one line of a text, in the text's own frame. */
function paintTextMask(ctx: CanvasRenderingContext2D, left: number, top: number, width: number, height: number): void {
  ctx.beginPath();
  ctx.roundRect(
    left - TEXT_MASK_PADDING_X,
    top - TEXT_MASK_PADDING_Y,
    width + TEXT_MASK_PADDING_X * 2,
    height + TEXT_MASK_PADDING_Y * 2,
    TEXT_MASK_RADIUS,
  );
  ctx.fillStyle = TEXT_MASK_COLOR;
  ctx.fill();
}

/**
 * A box's corner radii, in the canvas' top-left, top-right, bottom-right and bottom-left order. Mutable
 * because `roundRect` takes a plain array of them.
 */
type TagCorners = [number, number, number, number];

/**
 * One tag to paint, on an axis or beside an anchor: the text it holds and the colour it takes, in a box as
 * tall as its own font's tag height and as wide as its text needs, at the left edge and top the caller gives it.
 */
interface TagBox {
  readonly accentColor: string;
  readonly text: string;
  readonly corners: TagCorners;
  readonly font: TagFont;
  readonly left: number;
  readonly top: number;
  readonly width: number;
}

/** The top edge of the time axis, which is where every time tag hangs from. */
const TIME_TAG_TOP = 0;

/** The corners a tag squares against the edge of the axis it hangs from, and rounds on its far side. */
const PRICE_TAG_CORNERS: TagCorners = [0, AXIS_TAG_RADIUS, AXIS_TAG_RADIUS, 0];
const TIME_TAG_CORNERS: TagCorners = [0, 0, AXIS_TAG_RADIUS, AXIS_TAG_RADIUS];

/**
 * The price-axis tags of a selected drawing's anchors: one accent box per anchor price, at the axis'
 * left edge with the price written in it, so the price of every grabbed anchor is readable without a
 * crosshair. The engine hands this pass a context shifted by the pane width, so pane x still applies
 * and the axis starts at the pane's right edge. A price the scale cannot place, or one whose box would
 * leave the axis, paints nothing; duplicated prices share one tag.
 */
export function drawPriceAxisAnchorTags(
  target: ChartDrawTarget,
  prices: readonly number[],
  accentColor: string,
  digits?: number,
): void {
  if (target.layer.surface !== 'priceAxis' || target.layer.depth !== 'belowTradingOverlays') {
    return;
  }
  const { context, viewport } = target;
  const axisLeft = viewport.chartRect.width;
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
    const text = formatPointPrice(price, digits);
    paintTagBox(context, {
      accentColor,
      text,
      corners: PRICE_TAG_CORNERS,
      font: AXIS_TAG_FONT,
      left: axisLeft,
      top: Math.round(y - AXIS_TAG_FONT.boxHeight / 2),
      width: tagBoxWidthOf(context, text, AXIS_TAG_FONT),
    });
  }
}

/** One drawing's time as its tag on the time axis writes it: the pane x it sits at, and the text to write. */
export interface TimeAxisTag {
  readonly x: number;
  readonly text: string;
}

/**
 * The time-axis tags of the drawings that mark an instant: one box per tag, holding the time written the way
 * the axis writes it. The engine hands this pass the time axis as it is, and the axis is as wide as the pane,
 * so pane x applies as it is; a tag is centred on its x and held inside the axis, so one near an edge stays
 * readable instead of leaving the axis.
 */
export function drawTimeAxisAnchorTags(
  target: ChartDrawTarget,
  tags: readonly TimeAxisTag[],
  accentColor: string,
): void {
  if (target.layer.surface !== 'timeAxis' || target.layer.depth !== 'belowTradingOverlays') {
    return;
  }
  const { context, viewport } = target;
  const axisWidth = viewport.chartRect.width;
  for (const { x, text } of tags) {
    if (!Number.isFinite(x)) {
      continue;
    }
    const width = tagBoxWidthOf(context, text, AXIS_TAG_FONT);
    paintTagBox(context, {
      accentColor,
      text,
      corners: TIME_TAG_CORNERS,
      font: AXIS_TAG_FONT,
      left: clampInsideAxis(x - width / 2, width, axisWidth),
      top: TIME_TAG_TOP,
      width,
    });
  }
}

/** The width a tag's box needs around its text: the text in the tag's font, plus the shared padding. */
function tagBoxWidthOf(ctx: CanvasRenderingContext2D, text: string, font: TagFont): number {
  ctx.save();
  ctx.font = font.css;
  const width = Math.ceil(ctx.measureText(text).width) + AXIS_TAG_PADDING_X * 2;
  ctx.restore();
  return width;
}

/** A tag's left edge, centred on x and held between the axis' edges so the box never paints off the axis. */
function clampInsideAxis(left: number, width: number, axisWidth: number): number {
  return Math.max(0, Math.min(left, axisWidth - width));
}

/** Paints one tag: its rounded box in the given colour, its text centred inside it. */
function paintTagBox(ctx: CanvasRenderingContext2D, tag: TagBox): void {
  const { left, top, width, font } = tag;
  const { boxHeight } = font;
  ctx.save();
  ctx.font = font.css;
  ctx.beginPath();
  ctx.roundRect(left, top, width, boxHeight, tag.corners);
  ctx.fillStyle = tag.accentColor;
  ctx.fill();
  ctx.fillStyle = palette.textBright;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(tag.text, left + width / 2, top + boxHeight / 2);
  ctx.restore();
}

/** How far a price label stands clear of the anchor it names, in pane CSS px. */
const ANCHOR_PRICE_LABEL_GAP = 4;

/** The corners of a price label written beside an anchor: rounded on every side, clear of the pane's edges. */
const ANCHOR_PRICE_LABEL_CORNERS: TagCorners = [AXIS_TAG_RADIUS, AXIS_TAG_RADIUS, AXIS_TAG_RADIUS, AXIS_TAG_RADIUS];

/**
 * One anchor of a line whose price is written beside it: where the anchor sits in pane CSS px, the price it
 * holds, and the side of the anchor the label takes, so the two labels of a line do not cover each other.
 */
export interface AnchorPriceLabel {
  readonly x: number;
  readonly y: number;
  readonly price: number;
  readonly side: 'above' | 'below';
}

/**
 * The prices of a line's anchors, each written in the tag style beside its own anchor, above or below it,
 * and never on an axis. An anchor the scale cannot place, or a price it cannot write, paints nothing. A
 * drawing that writes its prices at a size of its own names it; without one the tag size applies.
 */
export function drawAnchorPriceLabels(
  ctx: CanvasRenderingContext2D,
  labels: readonly AnchorPriceLabel[],
  accentColor: string,
  fontSize?: number,
  digits?: number,
): void {
  const font = tagFontOf(fontSize ?? AXIS_TAG_FONT_SIZE);
  for (const label of labels) {
    paintAnchorPriceLabel(ctx, label, accentColor, font, digits);
  }
}

/** One anchor's price in a tag beside that anchor, standing clear of it by a small gap. */
function paintAnchorPriceLabel(
  ctx: CanvasRenderingContext2D,
  label: AnchorPriceLabel,
  accentColor: string,
  font: TagFont,
  digits?: number,
): void {
  const { x, y, price, side } = label;
  if (!allFinite(x, y, price)) {
    return;
  }
  const text = formatPointPrice(price, digits);
  const width = tagBoxWidthOf(ctx, text, font);
  paintTagBox(ctx, {
    accentColor,
    text,
    corners: ANCHOR_PRICE_LABEL_CORNERS,
    font,
    left: x - width / 2,
    top: side === 'above' ? y - ANCHOR_PRICE_LABEL_GAP - font.boxHeight : y + ANCHOR_PRICE_LABEL_GAP,
    width,
  });
}
