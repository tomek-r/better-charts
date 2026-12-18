import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import type { GeometricAnchor } from '../geometry/anchorPoint';
import {
  drawAnchorPriceLabels,
  drawLineEndArrow,
  drawMiddlePointDot,
  type AnchorPriceLabel,
} from '../geometry/canvasDraw';
import type { PanePoint } from '../geometry/lineGeometry';
import type { LineDrawStyle } from '../geometry/lineSettingsSchemas';
import type { GeometricDrawingContext } from '../geometry/pointDrawingTool';
import {
  LEFT_END_INPUT_ID,
  readLineEnd,
  readSwitch,
  RIGHT_END_INPUT_ID,
  SHOW_MIDDLE_POINT_INPUT_ID,
  SHOW_PRICE_LABELS_INPUT_ID,
} from './lineSettings';

/**
 * The Style options a line drawn between two points carries on the line itself, as TradingView paints them:
 * the middle point a drag moves the whole line from, each anchor's price written beside it, and the
 * arrowheads its Left end and Right end choices ask for. Everything here paints while the drawing is shown,
 * whether it is selected or not, and none of it depends on how far the line reaches past its anchors.
 */

/** The pane geometry of a two-point line: both anchors, the style it paints in and how far it reaches. */
export interface TwoPointLineGeometry {
  readonly p1: PanePoint;
  readonly p2: PanePoint;
  readonly style: LineDrawStyle;
  readonly extendLeft: boolean;
  readonly extendRight: boolean;
}

/** The two anchors of a two-point line, in the order its ends read them. */
interface LineEnds {
  readonly left: PanePoint;
  readonly right: PanePoint;
}

/**
 * The Style options one shown two-point line paints on itself: the arrowheads its end choices ask for, then
 * its middle point and the prices of its anchors, which read on top of them.
 */
export function paintLineStyleOptions(
  ctx: CanvasRenderingContext2D,
  context: GeometricDrawingContext,
  line: TwoPointLineGeometry,
): void {
  paintEndArrows(ctx, line, context.settings);
  paintMiddlePoint(ctx, line, context.settings);
  paintAnchorPrices(ctx, line, context);
}

/** The point halfway between the line's two anchors, which is where its middle point sits. */
export function middlePointOf({ p1, p2 }: TwoPointLineGeometry): PanePoint {
  return { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
}

/** An arrowhead at each end whose choice is an arrow, drawn on the anchor so extension leaves it in place. */
function paintEndArrows(ctx: CanvasRenderingContext2D, line: TwoPointLineGeometry, settings: SettingValues): void {
  const { left, right } = endsOf(line);
  if (readLineEnd(settings, LEFT_END_INPUT_ID) === 'arrow') {
    drawLineEndArrow(ctx, left, right, line.style);
  }
  if (readLineEnd(settings, RIGHT_END_INPUT_ID) === 'arrow') {
    drawLineEndArrow(ctx, right, left, line.style);
  }
}

/**
 * The line's two anchors in TradingView's order: the one with the smaller pane x is the left end, whichever
 * anchor the gesture placed first, and the other is the right end.
 */
function endsOf(line: TwoPointLineGeometry): LineEnds {
  return line.p1.x <= line.p2.x ? { left: line.p1, right: line.p2 } : { left: line.p2, right: line.p1 };
}

/** The middle point of the line, painted while the drawing's Middle point switch is on. */
function paintMiddlePoint(ctx: CanvasRenderingContext2D, line: TwoPointLineGeometry, settings: SettingValues): void {
  if (!readSwitch(settings, SHOW_MIDDLE_POINT_INPUT_ID)) {
    return;
  }
  const middle = middlePointOf(line);
  drawMiddlePointDot(ctx, middle.x, middle.y, line.style.color);
}

/** Each anchor's price written beside it, while the drawing's Price labels switch is on. */
function paintAnchorPrices(
  ctx: CanvasRenderingContext2D,
  line: TwoPointLineGeometry,
  context: GeometricDrawingContext,
): void {
  if (!readSwitch(context.settings, SHOW_PRICE_LABELS_INPUT_ID)) {
    return;
  }
  const prices = anchorPricesOf(context.anchors);
  if (prices === null) {
    return;
  }
  drawAnchorPriceLabels(
    ctx,
    [priceLabelOf(line.p1, line.p2, prices[0]), priceLabelOf(line.p2, line.p1, prices[1])],
    line.style.color,
    undefined,
    context.host.panes?.ownDigits(),
  );
}

/** The prices the line's two anchors hold, in anchor order, or null while either of them holds none. */
function anchorPricesOf(anchors: readonly GeometricAnchor[]): readonly [number, number] | null {
  const [first, second] = anchors;
  if (first === undefined || second === undefined || !('price' in first) || !('price' in second)) {
    return null;
  }
  if (!Number.isFinite(first.price) || !Number.isFinite(second.price)) {
    return null;
  }
  return [first.price, second.price];
}

/** One anchor's price label: above the anchor while it is the higher end, below it while it is the lower. */
function priceLabelOf(anchor: PanePoint, other: PanePoint, price: number): AnchorPriceLabel {
  return { x: anchor.x, y: anchor.y, price, side: anchor.y <= other.y ? 'above' : 'below' };
}
