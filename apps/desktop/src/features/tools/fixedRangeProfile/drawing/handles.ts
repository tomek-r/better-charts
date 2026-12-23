import type { RenderViewport } from '../../../chart/engine/surface/overlayRenderer';
import type { ChartToolGeometry } from '../../../chart/engine/tools/toolContract';
import { DASHED_LINE_PATTERN } from '../../../../shared/canvas/dashPatterns';
import { palette } from '../../../../shared/theme/palette';
import type { PlacedFixedRangeProfile, RangeBoundary } from '../fixedRangeProfileRange';

/** How close to a handle a press or a hit test counts as that handle, in pane CSS px. */
const HANDLE_HIT_PX = 7;
/** Radius of a handle circle, in pane CSS px. */
const HANDLE_RADIUS_PX = 4;

/**
 * The pane x of the two selection handles. The loading band spans exactly these: `state.range.toMs`
 * is the request end clipped to the live edge, so it stops at the newest bar when the handle sits
 * on a future slot.
 */
export interface HandleEdges {
  fromX: number;
  toX: number;
}

/** The boundaries of a range that have a handle: the ones the user can grab and drag. */
export type HandledBoundaries = readonly RangeBoundary[];

/** The pane x of both handles of one range: what a hit test and the two boundary lines measure against. */
export function handleXsFor(geometry: ChartToolGeometry, range: PlacedFixedRangeProfile): HandleEdges {
  return { fromX: geometry.timeToX(range.fromMs), toX: geometry.timeToX(range.lastSlotOpenMs) };
}

/** Which boundary a press at pane x would drag, null when x is on no handle the kind gives. */
export function boundaryAtX(handles: HandleEdges, x: number, boundaries: HandledBoundaries): RangeBoundary | null {
  return boundaries.find((side) => Math.abs(x - handleX(handles, side)) <= HANDLE_HIT_PX) ?? null;
}

/**
 * The dashed boundary lines and the handle circles of the boundaries the kind gives, painted at the given
 * pane x. A committed drawing paints them only while selected, a half-placed range while its second click
 * is still pending.
 */
export function drawHandles(
  ctx: CanvasRenderingContext2D,
  viewport: RenderViewport,
  handles: HandleEdges,
  boundaries: HandledBoundaries,
): void {
  const { height } = viewport.chartRect;
  ctx.strokeStyle = palette.textLabel;
  ctx.lineWidth = 1;
  ctx.setLineDash(DASHED_LINE_PATTERN);
  for (const side of boundaries) {
    drawHandle(ctx, height, handleX(handles, side));
  }
  ctx.setLineDash([]);
}

/** The pane x of one boundary's handle. */
function handleX(handles: HandleEdges, side: RangeBoundary): number {
  return side === 'from' ? handles.fromX : handles.toX;
}

/** One dashed boundary line and its handle circle. */
function drawHandle(ctx: CanvasRenderingContext2D, height: number, x: number): void {
  ctx.beginPath();
  ctx.moveTo(x, 0);
  ctx.lineTo(x, height);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.arc(x, height / 2, HANDLE_RADIUS_PX, 0, Math.PI * 2);
  ctx.fillStyle = palette.panel;
  ctx.fill();
  ctx.stroke();
  ctx.setLineDash(DASHED_LINE_PATTERN);
}
