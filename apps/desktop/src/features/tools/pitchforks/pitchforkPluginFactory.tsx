import { withOpacityPercent } from '../../../shared/theme/hexColor';
import type { ChartDrawingPointRule } from '../../chart/engine/drawings/toolDrawings';
import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { readSwitch } from '../lines/lineSettings';
import { fractionalSlotOf, slotToTimeMs, timePriceOf, type TimePriceAnchor } from '../geometry/anchorPoint';
import { drawFillPolygon, drawStyledSegment } from '../geometry/canvasDraw';
import {
  distanceToSegment,
  HIT_TOLERANCE_PX,
  pointInPolygon,
  type PanePoint,
  type PaneSegment,
} from '../geometry/lineGeometry';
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
import {
  computePitchforkGeometry,
  type PitchforkGeometryResult,
  type PitchforkRay,
  type PitchforkVariant,
  type SlotPricePoint,
} from './pitchforkGeometry';

/**
 * The pitchfork tools: a median drawn through the three points the user picks, a tine either side of it
 * at four levels, the segments that place it and the bands between the tines filled. The four variants
 * differ only in where the median starts and which way it heads, which `computePitchforkGeometry`
 * decides, so a pitchfork plugin is its id, its label, its variant and its icon: the settings, the
 * pixels, the hit test, the handles and the rail presentation are this one factory.
 */

/** The rail every pitchfork sits under: the trend line tools, in the section the channels and lines share. */
const PITCHFORK_RAIL_GROUP = { id: 'trendLines', label: 'Trend line tools', section: 'Pitchforks' } as const;

/** The style ids: the median with the segments that place it, the four tine levels and the inner band. */
const MEDIAN_STYLE_ID = 'median';
const LEVEL_05_STYLE_ID = 'level05';
const LEVEL_10_STYLE_ID = 'level10';
const LEVEL_15_STYLE_ID = 'level15';
const LEVEL_20_STYLE_ID = 'level20';
const BACKGROUND_STYLE_ID = 'background';

/** The switch that reaches the rays back past the crossbar; the bands always start at the crossbar. */
const EXTEND_LINES_INPUT_ID = 'extendLines';

/** The colours the fork starts with: the median's red, the ±0.5 tines' teal and the ±1.0 tines' blue. */
const MEDIAN_COLOR = '#f23645';
const INNER_LEVEL_COLOR = '#089981';
const OUTER_LEVEL_COLOR = '#2962ff';

/** The alpha a band is shaded at, as a percent: the `26` a default fill colour's alpha byte spells. */
const BAND_OPACITY_PERCENT = 15;

/** How far past the fork a ray is drawn, in pane diagonals: far enough that the canvas edge clips it. */
const RAY_REACH_DIAGONALS = 2;

/** The two sides of the median a level draws a tine on: above it and below it. */
const TINE_SIDES = [1, -1] as const;

/** One tine level: the multiple of the B–C distance it sits at, the row it is drawn from and its defaults. */
interface PitchforkLevel {
  readonly styleId: string;
  readonly title: string;
  readonly level: number;
  readonly defaults: LineDrawStyle;
}

/** The four levels, in the order the Style tab lists them: the shown inner pair, then the hidden outer two. */
const PITCHFORK_LEVELS: readonly PitchforkLevel[] = [
  {
    styleId: LEVEL_05_STYLE_ID,
    title: 'Level 0.5',
    level: 0.5,
    defaults: { visible: true, color: INNER_LEVEL_COLOR, width: 1, style: 'solid' },
  },
  {
    styleId: LEVEL_10_STYLE_ID,
    title: 'Level 1',
    level: 1,
    defaults: { visible: true, color: OUTER_LEVEL_COLOR, width: 2, style: 'solid' },
  },
  {
    styleId: LEVEL_15_STYLE_ID,
    title: 'Level 1.5',
    level: 1.5,
    defaults: { visible: false, color: OUTER_LEVEL_COLOR, width: 1, style: 'solid' },
  },
  {
    styleId: LEVEL_20_STYLE_ID,
    title: 'Level 2',
    level: 2,
    defaults: { visible: false, color: OUTER_LEVEL_COLOR, width: 1, style: 'solid' },
  },
];

/** The inner band's fill: the Background row's own colour, shown while the row's checkbox is on. */
function backgroundFill(settings: SettingValues): string | null {
  const fill = readFillStyle(settings, BACKGROUND_STYLE_ID);
  return fill.visible ? fill.color : null;
}

/**
 * An outer band's fill: the level's own line colour at the band alpha, so the shading of the ±0.5..±1.0
 * pair follows the tines that close it and leaves with them.
 */
function levelBandFill(styleId: string): (settings: SettingValues) => string | null {
  return (settings) => {
    const line = readLineStyle(settings, styleId);
    return line.visible ? withOpacityPercent(line.color, BAND_OPACITY_PERCENT) : null;
  };
}

/** One shaded band of the fork: the two tine levels it spans and the way its colour is read. */
interface PitchforkBand {
  readonly lower: number;
  readonly upper: number;
  /** The band's colour, or null while the row it is named by is hidden. */
  readonly fill: (settings: SettingValues) => string | null;
}

/** The bands, the outer pair first so the inner one is painted over them. */
const PITCHFORK_BANDS: readonly PitchforkBand[] = [
  { lower: -1, upper: -0.5, fill: levelBandFill(LEVEL_10_STYLE_ID) },
  { lower: 0.5, upper: 1, fill: levelBandFill(LEVEL_10_STYLE_ID) },
  { lower: -0.5, upper: 0.5, fill: backgroundFill },
];

/** The Inputs tab: whether the rays reach back past the crossbar as well as forward. */
const PITCHFORK_INPUTS: readonly SettingInputDefinition[] = [
  { kind: 'bool', id: EXTEND_LINES_INPUT_ID, title: 'Extend Lines', defaultValue: false },
];

/** The Style tab: the median, the four levels and the inner band, whose colour starts at the inner teal. */
const PITCHFORK_STYLES: readonly SettingStyleDefinition[] = [
  lineStyleDef(MEDIAN_STYLE_ID, 'Median', { visible: true, color: MEDIAN_COLOR, width: 2, style: 'solid' }),
  ...PITCHFORK_LEVELS.map(({ styleId, title, defaults }) => lineStyleDef(styleId, title, defaults)),
  fillColorDef(BACKGROUND_STYLE_ID, 'Background', withOpacityPercent(INNER_LEVEL_COLOR, BAND_OPACITY_PERCENT)),
];

/** The three time-and-price anchors a pitchfork places: the points A, B and C, in that order. */
const PITCHFORK_POINTS: ChartDrawingPointRule = { min: 3, max: 3, anchor: 'timePrice' };

/** What one pitchfork tool declares: its identity, the layout its median follows and its rail icon. */
export interface PitchforkPluginOptions<Id extends string> {
  readonly id: Id;
  readonly label: string;
  readonly variant: PitchforkVariant;
  readonly icon: ChartToolIconSpec;
}

/**
 * One pitchfork plugin: the rail, cursor, toolbar and settings every fork shares around the spec that
 * draws the variant. The median's row is what the toolbar's colour, width and dash buttons edit.
 */
export function createPitchforkPlugin<Id extends string>(options: PitchforkPluginOptions<Id>): ChartToolPlugin<Id> {
  const spec = pitchforkSpecOf(options.id, options.variant);
  return {
    id: options.id,
    label: options.label,
    icon: options.icon,
    railGroup: PITCHFORK_RAIL_GROUP,
    cursor: 'crosshair',
    placesDrawings: true,
    toolbarStyle: { lineStyleId: MEDIAN_STYLE_ID },
    inputs: spec.rules.inputs,
    styles: spec.rules.styles,
    points: spec.rules.points,
    toolClass: pointDrawingToolOf(spec),
  };
}

/** The drawing spec of one variant: what it paints, what it hit-tests and the handles it offers. */
function pitchforkSpecOf(toolId: string, variant: PitchforkVariant): GeometricToolSpec {
  return {
    toolId,
    pointCount: 3,
    anchorKind: 'timePrice',
    rules: { inputs: PITCHFORK_INPUTS, styles: PITCHFORK_STYLES, points: PITCHFORK_POINTS },
    paint: (target, context) => paintPitchfork(target, context, variant),
    hitTest: (x, y, context) => nearPitchfork(x, y, context, variant),
    handlesFor: pitchforkHandles,
  };
}

/** The three picked points of a fork, in the pane's own slot and price units. */
interface PitchforkPoints {
  readonly a: SlotPricePoint;
  readonly b: SlotPricePoint;
  readonly c: SlotPricePoint;
}

/** A direction in pane CSS px, as a unit vector: the median's heading once slots and prices are behind it. */
interface PaneDirection {
  readonly dx: number;
  readonly dy: number;
}

/** The pane's extent in CSS px, which is what a ray's reach and a band's far edge are measured on. */
interface PaneSize {
  readonly width: number;
  readonly height: number;
}

/** One tine on the pane: the level it sits at, where it starts and the stretch it is drawn over. */
interface PaneTine {
  readonly styleId: string;
  readonly level: number;
  readonly start: PanePoint;
  readonly segment: PaneSegment;
}

/** A shaded band on the pane: the polygon between two tines and the row its colour is read from. */
interface PaneBand {
  readonly polygon: readonly PanePoint[];
  readonly fill: (settings: SettingValues) => string | null;
}

/** The fork on the pane: its median, the segments that place it, its tines and the bands between them. */
interface PanePitchfork {
  readonly median: PaneSegment;
  readonly auxiliaries: readonly PaneSegment[];
  readonly tines: readonly PaneTine[];
  readonly bands: readonly PaneBand[];
}

/** The fork in pane CSS px for one variant, or null while an anchor names no point the pane can place. */
function panePitchforkOf(context: GeometricDrawingContext, variant: PitchforkVariant): PanePitchfork | null {
  const points = pitchforkPointsOf(context);
  if (points === null) {
    return null;
  }
  const geometry = computePitchforkGeometry(variant, points.a, points.b, points.c);
  if (geometry === null) {
    return null;
  }
  const origin = panePointOf(context, geometry.median.start);
  if (origin === null) {
    return null;
  }
  const direction = paneDirectionOf(context, geometry.median, origin);
  if (direction === null) {
    return null;
  }
  const pane = context.host.geometry.viewport().chartRect;
  const extendLines = readSwitch(context.settings, EXTEND_LINES_INPUT_ID);
  const tines = paneTinesOf(context, geometry, pane, direction, extendLines);
  return {
    median: raySegment(pane, origin, direction, extendLines),
    auxiliaries: paneAuxiliariesOf(context, geometry),
    tines,
    bands: paneBandsOf(pane, tines, direction),
  };
}

/** The fork's three picked points in the pane's units, or null while one of them carries no pair. */
function pitchforkPointsOf(context: GeometricDrawingContext): PitchforkPoints | null {
  const a = timePriceOf(context.anchors[0]);
  const b = timePriceOf(context.anchors[1]);
  const c = timePriceOf(context.anchors[2]);
  if (a === undefined || b === undefined || c === undefined) {
    return null;
  }
  return { a: slotPriceOf(context, a), b: slotPriceOf(context, b), c: slotPriceOf(context, c) };
}

/** One anchor in the geometry's units: the fractional bar slot of its instant and its price. */
function slotPriceOf(context: GeometricDrawingContext, anchor: TimePriceAnchor): SlotPricePoint {
  return { slot: fractionalSlotOf(context.host.barSeries, anchor.timeMs), price: anchor.price };
}

/** One point of the geometry in pane CSS px, or null while the pane cannot place it. */
function panePointOf(context: GeometricDrawingContext, point: SlotPricePoint): PanePoint | null {
  const instant = slotToTimeMs(context.host.barSeries, point.slot);
  const x = context.host.geometry.timeToX(instant);
  const y = context.host.geometry.priceToY(point.price);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

/** The ray's heading as a pane unit vector, or null while the pane cannot place the step it takes. */
function paneDirectionOf(context: GeometricDrawingContext, ray: PitchforkRay, origin: PanePoint): PaneDirection | null {
  // The heading is read off one step of the ray, scaled to its largest unit so the step lands as close to
  // the ray's start as it can: the ray's own direction can reach past the newest bar, where the pane has
  // no x to give. The geometry refuses a direction of no length, so the scale is a number.
  const scale = 1 / Math.max(Math.abs(ray.dir.dSlot), Math.abs(ray.dir.dPrice));
  const step: SlotPricePoint = {
    slot: ray.start.slot + ray.dir.dSlot * scale,
    price: ray.start.price + ray.dir.dPrice * scale,
  };
  const ahead = panePointOf(context, step);
  if (ahead === null) {
    return null;
  }
  const length = Math.hypot(ahead.x - origin.x, ahead.y - origin.y);
  if (!Number.isFinite(length) || length === 0) {
    return null;
  }
  return { dx: (ahead.x - origin.x) / length, dy: (ahead.y - origin.y) / length };
}

/** How far along its ray a painter draws, from this start: past every pane edge on any heading. */
function rayReach(pane: PaneSize, start: PanePoint): number {
  // A start the scale pushed off the pane is further away than the pane's own extent, so the reach grows
  // with it: a fork zoomed out of sight keeps its lines crossing the pane instead of stopping short.
  const fromCentre = Math.hypot(start.x - pane.width / 2, start.y - pane.height / 2);
  return fromCentre + Math.hypot(pane.width, pane.height) * RAY_REACH_DIAGONALS;
}

/** The stretch of a ray the fork paints: forward from its start, and back past it when Extend Lines is on. */
function raySegment(pane: PaneSize, start: PanePoint, direction: PaneDirection, extendLines: boolean): PaneSegment {
  const reach = rayReach(pane, start);
  const back = extendLines ? reach : 0;
  return {
    x1: start.x - back * direction.dx,
    y1: start.y - back * direction.dy,
    x2: start.x + reach * direction.dx,
    y2: start.y + reach * direction.dy,
  };
}

/** The tines of every level, both sides of the median; a tine the pane cannot place is left out. */
function paneTinesOf(
  context: GeometricDrawingContext,
  geometry: PitchforkGeometryResult,
  pane: PaneSize,
  direction: PaneDirection,
  extendLines: boolean,
): PaneTine[] {
  const tines: PaneTine[] = [];
  for (const { styleId, level } of PITCHFORK_LEVELS) {
    for (const side of TINE_SIDES) {
      const start = panePointOf(context, geometry.tineAt(side * level).start);
      if (start !== null) {
        const segment = raySegment(pane, start, direction, extendLines);
        tines.push({ styleId, level: side * level, start, segment });
      }
    }
  }
  return tines;
}

/** The segments that place the median, in pane CSS px; one the pane cannot place is left out. */
function paneAuxiliariesOf(context: GeometricDrawingContext, geometry: PitchforkGeometryResult): PaneSegment[] {
  return geometry.auxiliarySegments.flatMap(({ a, b }) => {
    const from = panePointOf(context, a);
    const to = panePointOf(context, b);
    return from === null || to === null ? [] : [{ x1: from.x, y1: from.y, x2: to.x, y2: to.y }];
  });
}

/** The bands between the tines, each from the crossbar they start on out along the median. */
function paneBandsOf(pane: PaneSize, tines: readonly PaneTine[], direction: PaneDirection): PaneBand[] {
  const bands: PaneBand[] = [];
  for (const band of PITCHFORK_BANDS) {
    const lower = tineStartAt(tines, band.lower);
    const upper = tineStartAt(tines, band.upper);
    if (lower !== null && upper !== null) {
      const reach = Math.max(rayReach(pane, lower), rayReach(pane, upper));
      bands.push({ polygon: bandPolygon(lower, upper, direction, reach), fill: band.fill });
    }
  }
  return bands;
}

/** Where the tine at a level starts, or null while the fork draws none there. */
function tineStartAt(tines: readonly PaneTine[], level: number): PanePoint | null {
  return tines.find((tine) => tine.level === level)?.start ?? null;
}

/** The quad between two tines, from the crossbar they start on out along the median. */
function bandPolygon(lower: PanePoint, upper: PanePoint, direction: PaneDirection, reach: number): PanePoint[] {
  return [lower, aheadOf(lower, direction, reach), aheadOf(upper, direction, reach), upper];
}

/** The point `reach` along the median from this one. */
function aheadOf(point: PanePoint, direction: PaneDirection, reach: number): PanePoint {
  return { x: point.x + reach * direction.dx, y: point.y + reach * direction.dy };
}

/** The fork on the pane: its bands under its lines, the pick segments, the tines and the median on top. */
function paintPitchfork(
  target: ChartDrawingPaintTarget,
  context: GeometricDrawingContext,
  variant: PitchforkVariant,
): void {
  const pitchfork = panePitchforkOf(context, variant);
  if (pitchfork === null) {
    return;
  }
  for (const band of pitchfork.bands) {
    const color = band.fill(context.settings);
    if (color !== null) {
      drawFillPolygon(target.context, band.polygon, color);
    }
  }
  // The median's row paints the segments that place it too: they are the fork's own construction lines.
  const median = readLineStyle(context.settings, MEDIAN_STYLE_ID);
  for (const segment of [...pitchfork.auxiliaries, pitchfork.median]) {
    drawStyledSegment(target.context, segment.x1, segment.y1, segment.x2, segment.y2, median);
  }
  for (const tine of pitchfork.tines) {
    const style = readLineStyle(context.settings, tine.styleId);
    drawStyledSegment(target.context, tine.segment.x1, tine.segment.y1, tine.segment.x2, tine.segment.y2, style);
  }
}

/** Whether a pane point selects the fork: on one of its shown lines or inside one of its shown bands. */
function nearPitchfork(x: number, y: number, context: GeometricDrawingContext, variant: PitchforkVariant): boolean {
  const pitchfork = panePitchforkOf(context, variant);
  if (pitchfork === null) {
    return false;
  }
  const settings = context.settings;
  const lines: ReadonlyArray<readonly [PaneSegment, string]> = [
    [pitchfork.median, MEDIAN_STYLE_ID],
    ...pitchfork.auxiliaries.map((segment): readonly [PaneSegment, string] => [segment, MEDIAN_STYLE_ID]),
    ...pitchfork.tines.map((tine): readonly [PaneSegment, string] => [tine.segment, tine.styleId]),
  ];
  const onLine = lines.some(([segment, styleId]) => nearSegment(x, y, segment, readLineStyle(settings, styleId)));
  const inBand = pitchfork.bands.some((band) => band.fill(settings) !== null && pointInPolygon(x, y, band.polygon));
  return onLine || inBand;
}

/** Whether the point lies within the hit tolerance of a segment, while the row it is drawn from is shown. */
function nearSegment(x: number, y: number, segment: PaneSegment, style: LineDrawStyle): boolean {
  if (!style.visible) {
    return false;
  }
  return distanceToSegment(x, y, segment.x1, segment.y1, segment.x2, segment.y2) <= HIT_TOLERANCE_PX;
}

/** The three handles of a selected fork, one on each picked point, which a drag moves that point alone. */
function pitchforkHandles(context: GeometricDrawingContext): GeometricHandle[] {
  const points = pitchforkPointsOf(context);
  if (points === null) {
    return [];
  }
  const a = panePointOf(context, points.a);
  const b = panePointOf(context, points.b);
  const c = panePointOf(context, points.c);
  if (a === null || b === null || c === null) {
    return [];
  }
  return [anchorDragHandle('pointA', 0, a), anchorDragHandle('pointB', 1, b), anchorDragHandle('pointC', 2, c)];
}
