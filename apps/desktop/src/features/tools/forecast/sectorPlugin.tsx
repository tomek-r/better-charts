import { FORECAST_MEASURE_SECTIONS, forecastMeasureRailGroup } from '../forecastMeasureRailGroup';
import { timePriceOf, type GeometricAnchor } from '../geometry/anchorPoint';
import { arcWedgeOf, arcWedgePath, edgeEnd, edgeLengthOf, nearArcWedge, type PaneArcWedge } from '../geometry/arcWedge';
import { applyLineStyle, drawStyledSegment } from '../geometry/canvasDraw';
import { nearSegment, type PanePoint, type PaneSegment } from '../geometry/lineGeometry';
import {
  fillColorDef,
  lineStyleDef,
  readFillStyle,
  readLineStyle,
  type LineDrawStyle,
} from '../geometry/lineSettingsSchemas';
import {
  anchorDragHandle,
  pointDrawingToolOf,
  type GeometricDrawingContext,
  type GeometricHandle,
  type GeometricToolSpec,
} from '../geometry/pointDrawingTool';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import type { ChartDrawingPointRule } from '../../chart/engine/drawings/toolDrawings';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget, ChartToolHost } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';

/**
 * The sector tool: a slice of a disc centred on its first anchor, as wide as its second anchor reaches and
 * turned towards its third. Its three anchors stay on bar times and prices; the slice always spans the
 * smaller of the angles between its two edges, so the way round the last two anchors are picked changes
 * nothing. Two anchors alone show only the first edge, and a third that names the same direction as the
 * second leaves that edge on its own.
 */

/** The tool's id and the rail section it sits in: Forecasting, after the position forecast. */
const SECTOR_ID = 'sector';
const SECTOR_RAIL_GROUP = forecastMeasureRailGroup(FORECAST_MEASURE_SECTIONS.forecasting);

/** How many anchors a sector holds: its centre, the point its radius reaches and the point it turns towards. */
const SECTOR_ANCHOR_COUNT = 3;

/** A sector is stored as its centre, its radius point and its direction point, on bar times and prices. */
const SECTOR_POINTS: ChartDrawingPointRule = {
  min: SECTOR_ANCHOR_COUNT,
  max: SECTOR_ANCHOR_COUNT,
  anchor: 'timePrice',
  timeCoordinate: 'bar',
};

/** The rows a sector reads its outline and the two colours of its gradient back by. */
const LINE_STYLE_ID = 'line';
const FIRST_COLOR_STYLE_ID = 'firstColor';
const SECOND_COLOR_STYLE_ID = 'secondColor';

/** The outline every sector starts with: a solid 2 px grey edge and arc. */
const OUTLINE_COLOR = '#808080';
const OUTLINE_WIDTH = 2;

/** The gradient's two colours as a sector starts with them: blue inside and violet outside, each a fifth strong. */
const FIRST_FILL_COLOR = '#2962ff33';
const SECOND_FILL_COLOR = '#9c27b033';

/** The ids of the handles a selected sector offers, and the anchor each of them drags. */
const CENTRE_HANDLE_ID = 'centre';
const RADIUS_HANDLE_ID = 'radius';
const DIRECTION_HANDLE_ID = 'direction';
const CENTRE_ANCHOR_INDEX = 0;
const RADIUS_ANCHOR_INDEX = 1;
const DIRECTION_ANCHOR_INDEX = 2;

/** The sector's rail icon: two edges out of one corner, and the arc that closes them. */
const SECTOR_ICON: ChartToolIconSpec = {
  node: (
    <>
      <path d="M5 19 18 19" />
      <path d="M5 19 5 6" />
      <path d="M18 19 A 13 13 0 0 0 5 6" />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** Where a sector's anchors sit on the pane, as far as they have been placed. */
interface SectorPane {
  readonly centre: PanePoint;
  readonly radiusPoint: PanePoint;
  /** The point the second edge turns towards, missing while only two anchors are placed. */
  readonly directionPoint: PanePoint | undefined;
}

const SECTOR_SPEC = sectorSpec();

/** The sector tool: the rail, cursor, rules and drawing spec of the slice. */
export const sectorPlugin: ChartToolPlugin<typeof SECTOR_ID> = {
  id: SECTOR_ID,
  label: 'Sector',
  icon: SECTOR_ICON,
  railGroup: SECTOR_RAIL_GROUP,
  cursor: 'crosshair',
  placesDrawings: true,
  priceBarsOnly: true,
  toolbarStyle: {
    lineStyleId: LINE_STYLE_ID,
    fillColorId: FIRST_COLOR_STYLE_ID,
  },
  inputs: SECTOR_SPEC.rules.inputs,
  styles: SECTOR_SPEC.rules.styles,
  points: SECTOR_SPEC.rules.points,
  toolClass: pointDrawingToolOf(SECTOR_SPEC),
};

/** The drawing spec of a sector: what it paints, catches and offers as handles. */
function sectorSpec(): GeometricToolSpec {
  return {
    toolId: SECTOR_ID,
    pointCount: SECTOR_ANCHOR_COUNT,
    anchorKind: 'timePrice',
    rules: { inputs: [], styles: sectorStyleRows(), points: SECTOR_POINTS },
    paint: paintSector,
    hitTest: nearSector,
    handlesFor: sectorHandles,
  };
}

/** The Style tab of a sector: the one row its edges and arc are drawn in, and one row per gradient colour. */
function sectorStyleRows(): SettingStyleDefinition[] {
  return [
    lineStyleDef(LINE_STYLE_ID, 'Lines', {
      visible: true,
      color: OUTLINE_COLOR,
      width: OUTLINE_WIDTH,
      style: 'solid',
    }),
    fillColorDef(FIRST_COLOR_STYLE_ID, 'First color', FIRST_FILL_COLOR),
    fillColorDef(SECOND_COLOR_STYLE_ID, 'Second color', SECOND_FILL_COLOR),
  ];
}

/** One sector on the pane: its slice filled from the centre to the arc, and its edges and arc outlined. */
export function paintSector(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const pane = sectorPaneOf(context);
  if (pane === undefined) {
    return;
  }
  const outline = readLineStyle(context.settings, LINE_STYLE_ID);
  const wedge = sectorWedgeOf(pane);
  if (wedge === null) {
    drawStyledSegment(target.context, pane.centre.x, pane.centre.y, pane.radiusPoint.x, pane.radiusPoint.y, outline);
    return;
  }
  paintSliceFill(target.context, wedge, context.settings);
  paintSliceOutline(target.context, wedge, outline);
}

/** Fills the slice with the radial gradient its two colour rows name, from its centre out to its arc. */
function paintSliceFill(ctx: CanvasRenderingContext2D, wedge: PaneArcWedge, settings: SettingValues): void {
  const first = readFillStyle(settings, FIRST_COLOR_STYLE_ID);
  const second = readFillStyle(settings, SECOND_COLOR_STYLE_ID);
  if (!first.visible || !second.visible) {
    return;
  }
  ctx.save();
  ctx.beginPath();
  traceSlice(ctx, wedge);
  ctx.fillStyle = sliceGradient(ctx, wedge, first.color, second.color);
  ctx.fill();
  ctx.restore();
}

/** The radial gradient from the slice's centre to its arc: the first colour inside and the second outside. */
function sliceGradient(
  ctx: CanvasRenderingContext2D,
  wedge: PaneArcWedge,
  firstColor: string,
  secondColor: string,
): CanvasGradient {
  const { centre, innerRadius, outerRadius } = wedge;
  const gradient = ctx.createRadialGradient(centre.x, centre.y, innerRadius, centre.x, centre.y, outerRadius);
  gradient.addColorStop(0, firstColor);
  gradient.addColorStop(1, secondColor);
  return gradient;
}

/** Strokes the slice's two edges and its arc in the one line row that draws them. */
function paintSliceOutline(ctx: CanvasRenderingContext2D, wedge: PaneArcWedge, outline: LineDrawStyle): void {
  if (!outline.visible) {
    return;
  }
  ctx.save();
  applyLineStyle(ctx, outline);
  ctx.beginPath();
  traceSlice(ctx, wedge);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

/** Adds the slice's outline to the current path: its outer arc, its inner arc or centre, and the edges between. */
function traceSlice(ctx: CanvasRenderingContext2D, wedge: PaneArcWedge): void {
  const [start, ...rest] = arcWedgePath(wedge);
  if (start === undefined) {
    return;
  }
  ctx.moveTo(start.x, start.y);
  for (const { x, y } of rest) {
    ctx.lineTo(x, y);
  }
}

/**
 * The handles a selected sector shows: its centre, the point its radius reaches, and the end of its second
 * edge — which sits as far from the centre as the first edge reaches, not on the anchor that turns it.
 */
export function sectorHandles(context: GeometricDrawingContext): GeometricHandle[] {
  const pane = sectorPaneOf(context);
  if (pane === undefined || pane.directionPoint === undefined) {
    return [];
  }
  const radius = edgeLengthOf(pane.centre, pane.radiusPoint);
  const directionEnd = edgeEnd(pane.centre, pane.directionPoint, radius);
  return [
    anchorDragHandle(CENTRE_HANDLE_ID, CENTRE_ANCHOR_INDEX, pane.centre),
    anchorDragHandle(RADIUS_HANDLE_ID, RADIUS_ANCHOR_INDEX, pane.radiusPoint),
    anchorDragHandle(DIRECTION_HANDLE_ID, DIRECTION_ANCHOR_INDEX, directionEnd),
  ];
}

/** Whether a press at the pane point selects a sector: inside its slice, on its arc or on either of its edges. */
function nearSector(x: number, y: number, context: GeometricDrawingContext): boolean {
  const pane = sectorPaneOf(context);
  if (pane === undefined) {
    return false;
  }
  const wedge = sectorWedgeOf(pane);
  if (wedge !== null) {
    return nearArcWedge(wedge, x, y);
  }
  // Two anchors, or a third that names the first edge's own direction, leave that edge alone to press.
  return nearSegment(x, y, firstEdgeOf(pane));
}

/** The edge a sector shows before it has a slice: from its centre to the point its radius reaches. */
function firstEdgeOf(pane: SectorPane): PaneSegment {
  return { x1: pane.centre.x, y1: pane.centre.y, x2: pane.radiusPoint.x, y2: pane.radiusPoint.y };
}

/** The pane points a sector's anchors name, or undefined while its first two are not placed on the chart. */
function sectorPaneOf(context: GeometricDrawingContext): SectorPane | undefined {
  const { host, anchors } = context;
  const centre = panePointOf(host, anchors[CENTRE_ANCHOR_INDEX]);
  const radiusPoint = panePointOf(host, anchors[RADIUS_ANCHOR_INDEX]);
  if (centre === undefined || radiusPoint === undefined) {
    return undefined;
  }
  return { centre, radiusPoint, directionPoint: panePointOf(host, anchors[DIRECTION_ANCHOR_INDEX]) };
}

/** One anchor of a sector in pane CSS px, or undefined while it is missing or the scale cannot place it. */
function panePointOf(host: ChartToolHost, anchor: GeometricAnchor | undefined): PanePoint | undefined {
  const timePrice = anchor === undefined ? undefined : timePriceOf(anchor);
  if (timePrice === undefined) {
    return undefined;
  }
  const x = host.geometry.timeToX(timePrice.timeMs);
  const y = host.geometry.priceToY(timePrice.price);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : undefined;
}

/** The slice a sector's pane points name, or null while they name only its first edge. */
function sectorWedgeOf(pane: SectorPane): PaneArcWedge | null {
  if (pane.directionPoint === undefined) {
    return null;
  }
  return arcWedgeOf(pane.centre, pane.radiusPoint, pane.directionPoint);
}
