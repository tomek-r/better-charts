import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { PanePoint, PaneSize } from '../geometry/lineGeometry';
import type { GeometricDrawingContext } from '../geometry/pointDrawingTool';
import {
  heldInsidePane,
  labelCardRowHeight,
  measureLabelCard,
  paintLabelCard,
  setLabelCardFont,
  type LabelCardBox,
  type LabelCardSize,
} from '../geometry/labelCard';
import { readLabelColor, readLabelFontSize, readRangeLabelBackgroundStyle } from './rangeSettings';

/**
 * The card a range writes its measures in: every row stacked in one rounded box, centred on the middle of the
 * range and standing clear of the second anchor on the side away from the first, then held inside the pane so
 * a range at the pane's edge keeps its card readable. A range with no row to show paints no card at all.
 */

/** How far the card stands clear of the second anchor, in pane CSS px. */
const LABEL_GAP_PX = 10;

/** The two ends of a range in pane CSS px, in the order the user picked them. */
export interface RangeAnchorPoints {
  readonly first: PanePoint;
  readonly second: PanePoint;
}

/** Paints the card of one range, and nothing at all while it has no row to show. */
export function paintRangeLabel(
  target: ChartDrawingPaintTarget,
  context: GeometricDrawingContext,
  rows: readonly string[],
  anchors: RangeAnchorPoints,
): void {
  if (rows.length === 0) {
    return;
  }
  const ctx = target.context;
  const fontSize = readLabelFontSize(context.settings);
  const rowHeight = labelCardRowHeight(fontSize);
  ctx.save();
  setLabelCardFont(ctx, fontSize);
  const size = measureLabelCard(ctx, rows, rowHeight);
  const pane = context.host.geometry.viewport().chartRect;
  paintLabelCard(ctx, rangeCardBox(anchors, size, pane), rowHeight, {
    rows,
    color: readLabelColor(context.settings),
    background: readRangeLabelBackgroundStyle(context.settings),
  });
  ctx.restore();
}

/**
 * The box a range's card covers: centred on the middle of the range and standing clear of the second
 * anchor above or below it, then held inside the pane.
 */
function rangeCardBox(anchors: RangeAnchorPoints, size: LabelCardSize, pane: PaneSize): LabelCardBox {
  const left = (anchors.first.x + anchors.second.x) / 2 - size.width / 2;
  // The second anchor is higher on the pane when its y is the smaller one, and the card goes above it.
  const above = anchors.second.y < anchors.first.y;
  const top = above ? anchors.second.y - LABEL_GAP_PX - size.height : anchors.second.y + LABEL_GAP_PX;
  return {
    left: heldInsidePane(left, size.width, pane.width),
    top: heldInsidePane(top, size.height, pane.height),
    ...size,
  };
}
