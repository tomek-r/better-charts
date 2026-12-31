// Every module states its own imports, so this block is a deliberately independent copy.
// jscpd:ignore-start
import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition, SettingStyleLevel } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { drawFillPolygon } from '../geometry/canvasDraw';
import { nearSegment, pointInPolygon, type PanePoint, type PaneSegment, type PaneSize } from '../geometry/lineGeometry';
import { lineStyleDef, readLineStyle, type LineDrawStyle } from '../geometry/lineSettingsSchemas';
import { pointDrawingToolOf, type GeometricDrawingContext, type GeometricToolSpec } from '../geometry/pointDrawingTool';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { fibFanBands, type FibFanBand } from './fibFanGeometry';
import { paintFibLevelSegment } from './fibLevelSegments';
import { anchorPlacementsOf, FIB_ANCHOR_KIND, fibAnchorHandlesOf, pointsRuleOf } from './fibLevelToolFactory';
import {
  FIB_BACKGROUND_DEFAULTS,
  FIB_LEVEL_STROKE_DEFAULTS,
  fibBackgroundStyle,
  fibLevelStyleRows,
  type FibLevelRow,
  type FibLevelSettings,
} from './fibLevels';
import {
  fibPaneSizeOf,
  fibStrokedLevelSettingsOf,
  fibToolPluginOf,
  nearFibFanRays,
  paintFibFanRays,
  type FibFanRayStroke,
  type FibStrokedLevel,
} from './fibToolPlugin';
// jscpd:ignore-end

/**
 * The pitchfan: three anchors A, B and C, the median ray from A through the middle of B and C with the
 * segment B to C beside it, and nine levels of rays that pass that middle point half a step of B to C
 * either side of the median, with the band between neighbouring rays shaded. While C is still unplaced the
 * drawing shows the single ray from A through B.
 */

/** How many anchors a pitchfan is placed from: A, B and C. */
const POINT_COUNT = 3;

/** A pitchfan has no Inputs of its own: no Extend, Reverse or log switch. */
const PITCHFAN_INPUTS: readonly SettingInputDefinition[] = [];

/** The stored id of the row that strokes the median ray and the segment B to C. */
const MEDIAN_LINE_ID = 'median';

/** The colour and the thickness the median row starts at, in pane CSS px. */
const MEDIAN_LINE_COLOR = '#f23645';
const MEDIAN_LINE_WIDTH = 2;

/** The median row: the ray from A through the middle of B and C, and the segment between B and C. */
const PITCHFAN_MEDIAN_STYLE: SettingStyleDefinition = lineStyleDef(MEDIAN_LINE_ID, 'Median', {
  visible: true,
  color: MEDIAN_LINE_COLOR,
  width: MEDIAN_LINE_WIDTH,
  style: 'solid',
});

/**
 * The nine coefficients a pitchfan counts its levels at, in the order its Style tab lists them, each in the
 * colour its two rays paint and shown or hidden at first.
 */
const PITCHFAN_LEVEL_ROWS: readonly FibLevelRow[] = [
  { value: 0.25, color: '#ffb74d', visible: false },
  { value: 0.382, color: '#81c784', visible: false },
  { value: 0.5, color: '#00bcd4', visible: true },
  { value: 0.618, color: '#089981', visible: false },
  { value: 0.75, color: '#00bcd4', visible: false },
  { value: 1, color: '#2962ff', visible: true },
  { value: 1.5, color: '#9c27b0', visible: false },
  { value: 1.75, color: '#e91e63', visible: false },
  { value: 2, color: '#e57373', visible: false },
];

/** The level rows a pitchfan lists: each with its own switch, coefficient, colour and stroke of its own. */
export const PITCHFAN_LEVEL_STYLES: readonly SettingStyleLevel[] = fibLevelStyleRows(
  PITCHFAN_LEVEL_ROWS.map((row) => ({ ...row, ...FIB_LEVEL_STROKE_DEFAULTS })),
);

/** The Style tab of a pitchfan: the median, its nine levels and the bands between neighbouring rays. */
export const PITCHFAN_STYLES: readonly SettingStyleDefinition[] = [
  PITCHFAN_MEDIAN_STYLE,
  ...PITCHFAN_LEVEL_STYLES,
  fibBackgroundStyle(FIB_BACKGROUND_DEFAULTS),
];

/** The radius of the circle that marks each anchor of the rail glyph's rays, in glyph px. */
const ICON_ANCHOR_RADIUS = 1.8;

/** The rail glyph: the median ray with a ray either side of it and the segment the levels are measured on. */
const PITCHFAN_ICON: ChartToolIconSpec = {
  node: (
    <>
      <path d="M4 19 L21 8" />
      <path d="M4 19 L21 3" />
      <path d="M4 19 L21 15" />
      <path d="M8 6 L19 20" />
      <circle cx="4" cy="19" r={ICON_ANCHOR_RADIUS} />
      <circle cx="8" cy="6" r={ICON_ANCHOR_RADIUS} />
      <circle cx="19" cy="20" r={ICON_ANCHOR_RADIUS} />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** What a pitchfan paints and hit-tests with, read from the drawing's stored values. */
export interface PitchfanSettings {
  readonly median: LineDrawStyle;
  readonly levels: readonly FibStrokedLevel[];
  readonly bandOpacityPercent: number;
}

/** The stored values of one pitchfan as a paint and a hit test read them: its median, levels and bands. */
export function readPitchfanSettings(settings: SettingValues): PitchfanSettings {
  const levelSettings = fibStrokedLevelSettingsOf(settings, PITCHFAN_LEVEL_STYLES);
  return {
    median: readLineStyle(settings, MEDIAN_LINE_ID),
    levels: levelSettings.levels,
    bandOpacityPercent: levelSettings.bandOpacityPercent,
  };
}

/** The anchors a pitchfan is measured from, in pane CSS px: A, B and C, C null until it is placed. */
export interface PitchfanPoints {
  readonly pointA: PanePoint;
  readonly pointB: PanePoint;
  readonly pointC: PanePoint | null;
}

/** The three anchors of one pitchfan once C is placed, in pane CSS px. */
interface PitchforkPoints {
  readonly pointA: PanePoint;
  readonly pointB: PanePoint;
  readonly pointC: PanePoint;
}

/** The figures one pitchfan draws on the pane, in pane CSS px. */
export interface PitchfanLayout {
  readonly rect: PaneSize;
  /** Every ray the drawing paints and hit-tests: the median ray, then both sides' level rays. */
  readonly rays: readonly FibFanRayStroke[];
  /** The segment between B and C, and null while the median row is hidden. */
  readonly medianSegment: PaneSegment | null;
  /** The bands of both sides, the plus side first, each between a shown level and the ray inside it. */
  readonly bands: readonly FibFanBand[];
}

/** Which side of the median a level's rays pass it on: the plus half step of B to C or the minus one. */
type PitchfanSide = 1 | -1;

const PLUS_SIDE: PitchfanSide = 1;
const MINUS_SIDE: PitchfanSide = -1;

/**
 * The figures one pitchfan draws, from its anchors, its stored values and the pane it paints on: with all
 * three anchors placed the median ray, both sides' level rays, the segment B to C and the bands between
 * neighbouring rays, and while C is still unplaced the single ray from A through B.
 */
export function pitchfanLayoutOf(points: PitchfanPoints, settings: PitchfanSettings, rect: PaneSize): PitchfanLayout {
  const pointC = points.pointC;
  if (pointC === null) {
    return rayOnlyLayoutOf(points, settings.median, rect);
  }
  return medianLayoutOf({ pointA: points.pointA, pointB: points.pointB, pointC }, settings, rect);
}

/** One pitchfan with only A and B placed: the ray from A through B, and no level rays or bands. */
function rayOnlyLayoutOf(points: PitchfanPoints, median: LineDrawStyle, rect: PaneSize): PitchfanLayout {
  if (!median.visible) {
    return { rect, rays: [], medianSegment: null, bands: [] };
  }
  const ray = pitchfanRayOf(points.pointA, points.pointB, median.color, rowStrokeOf(median));
  return { rect, rays: [ray], medianSegment: null, bands: [] };
}

/**
 * One pitchfan with all three anchors placed: the median ray from A, the level rays of both sides, the
 * segment between B and C and the band on each side between a shown level and the shown ray inside it.
 */
function medianLayoutOf(points: PitchforkPoints, settings: PitchfanSettings, rect: PaneSize): PitchfanLayout {
  const middle = middlePointOf(points.pointB, points.pointC);
  const halfStep = halfStepOf(points.pointB, points.pointC);
  const medianRays = medianRaysOf(points.pointA, middle, settings.median);
  const plusLevelRays = sideLevelRaysOf(points.pointA, middle, halfStep, PLUS_SIDE, settings.levels);
  const minusLevelRays = sideLevelRaysOf(points.pointA, middle, halfStep, MINUS_SIDE, settings.levels);
  return {
    rect,
    rays: [...medianRays, ...plusLevelRays, ...minusLevelRays],
    medianSegment: settings.median.visible ? segmentBetween(points.pointB, points.pointC) : null,
    bands: [
      ...fibFanBands([...medianRays, ...plusLevelRays], settings.bandOpacityPercent, rect),
      ...fibFanBands([...medianRays, ...minusLevelRays], settings.bandOpacityPercent, rect),
    ],
  };
}

/** The median ray from A through the middle of B and C, and nothing while the median row is hidden. */
function medianRaysOf(pointA: PanePoint, middle: PanePoint, median: LineDrawStyle): FibFanRayStroke[] {
  if (!median.visible) {
    return [];
  }
  return [pitchfanRayOf(pointA, middle, median.color, rowStrokeOf(median))];
}

/** The rays of one side of the median: one per shown level, ordered from the median outwards. */
function sideLevelRaysOf(
  pointA: PanePoint,
  middle: PanePoint,
  halfStep: PanePoint,
  side: PitchfanSide,
  levels: readonly FibStrokedLevel[],
): FibFanRayStroke[] {
  return levels.map((level) =>
    pitchfanRayOf(pointA, movedPointOf(middle, halfStep, side * level.value), level.color, level.stroke),
  );
}

/** The middle of B and C, in pane CSS px, which the median ray from A crosses. */
function middlePointOf(pointB: PanePoint, pointC: PanePoint): PanePoint {
  return { x: (pointB.x + pointC.x) / 2, y: (pointB.y + pointC.y) / 2 };
}

/** Half the step from B to C, in pane CSS px: how far one level's ray passes the middle by one level. */
function halfStepOf(pointB: PanePoint, pointC: PanePoint): PanePoint {
  return { x: (pointC.x - pointB.x) / 2, y: (pointC.y - pointB.y) / 2 };
}

/** A point moved from `from` along `step` by the given number of steps, in pane CSS px. */
function movedPointOf(from: PanePoint, step: PanePoint, steps: number): PanePoint {
  return { x: from.x + steps * step.x, y: from.y + steps * step.y };
}

/** One ray from A through a point it is measured at, in a colour and a stroke. */
function pitchfanRayOf(
  pointA: PanePoint,
  through: PanePoint,
  color: string,
  stroke: FibLevelSettings['stroke'],
): FibFanRayStroke {
  return { origin: pointA, through, color, stroke };
}

/** The thickness and the dash pattern one row of a pitchfan strokes the lines it draws in. */
function rowStrokeOf(row: LineDrawStyle): FibLevelSettings['stroke'] {
  return { width: row.width, style: row.style };
}

/** The segment between the two anchors the levels are measured on, in pane CSS px. */
function segmentBetween(pointB: PanePoint, pointC: PanePoint): PaneSegment {
  return { x1: pointB.x, y1: pointB.y, x2: pointC.x, y2: pointC.y };
}

/**
 * The anchors a pitchfan has placed on the pane, or null while A or B is still missing or off it. C reads
 * null while it is unplaced, which is what leaves the drawing on the single ray from A through B.
 */
function pitchfanPointsOf(context: GeometricDrawingContext): PitchfanPoints | null {
  const [anchorA, anchorB, anchorC] = anchorPlacementsOf(context, POINT_COUNT);
  if (anchorA === null || anchorB === null) {
    return null;
  }
  const pointC = anchorC === null ? null : anchorC.point;
  return { pointA: anchorA.point, pointB: anchorB.point, pointC };
}

/** Everything one paint or hit test reads of a pitchfan, or null while the pane cannot place its anchors. */
function pitchfanLayoutAt(context: GeometricDrawingContext, settings: PitchfanSettings): PitchfanLayout | null {
  const points = pitchfanPointsOf(context);
  if (points === null) {
    return null;
  }
  return pitchfanLayoutOf(points, settings, fibPaneSizeOf(context));
}

/** Paints one pitchfan: the bands of both sides, its rays, then the segment between B and C. */
function paintPitchfanTool(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const settings = readPitchfanSettings(context.settings);
  const layout = pitchfanLayoutAt(context, settings);
  if (layout === null) {
    return;
  }
  paintPitchfanBands(target, layout);
  paintFibFanRays(target, layout.rays, layout.rect);
  paintMedianSegment(target, layout, settings.median);
}

/** Whether a pane point selects the pitchfan: on a ray, on the segment B to C or inside a shaded band. */
function hitPitchfanTool(x: number, y: number, context: GeometricDrawingContext): boolean {
  const settings = readPitchfanSettings(context.settings);
  const layout = pitchfanLayoutAt(context, settings);
  if (layout === null) {
    return false;
  }
  if (nearFibFanRays(x, y, layout.rays, layout.rect)) {
    return true;
  }
  if (layout.medianSegment !== null && nearSegment(x, y, layout.medianSegment)) {
    return true;
  }
  return layout.bands.some((band) => pointInPolygon(x, y, band.polygon));
}

/** Fills the band on each side of the median between a shown level and the shown ray inside it. */
function paintPitchfanBands(target: ChartDrawingPaintTarget, layout: PitchfanLayout): void {
  for (const band of layout.bands) {
    drawFillPolygon(target.context, band.polygon, band.color);
  }
}

/** Strokes the segment between B and C in the median row's colour and stroke, while that row is shown. */
function paintMedianSegment(target: ChartDrawingPaintTarget, layout: PitchfanLayout, median: LineDrawStyle): void {
  if (layout.medianSegment === null) {
    return;
  }
  paintFibLevelSegment(target, layout.medianSegment, median.color, rowStrokeOf(median));
}

/** The pitchfan tool: three anchors, the median ray from A and nine levels of rays either side of it. */
export const pitchfanPlugin: ChartToolPlugin<'pitchfan'> = fibToolPluginOf({
  id: 'pitchfan',
  label: 'Pitchfan',
  icon: PITCHFAN_ICON,
  inputs: PITCHFAN_INPUTS,
  styles: PITCHFAN_STYLES,
  points: pointsRuleOf(POINT_COUNT),
  toolClass: pointDrawingToolOf(pitchfanSpecOf()),
});

/** The geometric drawing spec of the pitchfan declaration: its rules, its paint, its hit test and handles. */
function pitchfanSpecOf(): GeometricToolSpec {
  return {
    toolId: 'pitchfan',
    pointCount: POINT_COUNT,
    anchorKind: FIB_ANCHOR_KIND,
    rules: { inputs: PITCHFAN_INPUTS, styles: PITCHFAN_STYLES, points: pointsRuleOf(POINT_COUNT) },
    paint: paintPitchfanTool,
    hitTest: hitPitchfanTool,
    handlesFor: (context) => fibAnchorHandlesOf(context, POINT_COUNT),
  };
}
