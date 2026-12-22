import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition, SettingStyleLevel } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { nearSegment, pointInPolygon, type PaneSize } from '../geometry/lineGeometry';
import { lineStyleDef, readLineStyle, type LineDrawStyle } from '../geometry/lineSettingsSchemas';
import { pointDrawingToolOf, type GeometricDrawingContext, type GeometricToolSpec } from '../geometry/pointDrawingTool';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import {
  fibBoxAnchorsOf,
  fibBoxLevelStylesOf,
  fibBoxPaneOf,
  FIB_BOX_LABEL_STYLES,
  FIB_BOX_POINT_COUNT,
  paintFibBoxBands,
  paintFibBoxLabels,
  placedPriceLevelsOf,
  placedTimeLevelsOf,
  readFibBoxLabelSides,
  type FibBoxLabelSwitches,
  type PlacedPriceLevel,
  type PlacedTimeLevel,
} from './fibBoxLevels';
import {
  fibFanBands,
  fibFanPriceGridLine,
  fibFanPriceRay,
  fibFanTimeGridLine,
  fibFanTimeRay,
  type FibFanAnchorPoints,
  type FibFanBand,
  type FibFanOrder,
  type FibFanRay,
} from './fibFanGeometry';
import { FIB_ANCHOR_KIND, fibAnchorHandlesOf, pointsRuleOf } from './fibLevelToolFactory';
import {
  FIB_BACKGROUND_DEFAULTS,
  FIB_LEVEL_STROKE_STYLES,
  fibBackgroundStyle,
  readFibLevelSettings,
  type FibLevel,
  type FibLevelSettings,
} from './fibLevels';
import { paintFibLevelSegment } from './fibLevelSegments';
import {
  fibFanRaysInStroke,
  fibToolPluginOf,
  nearFibFanRays,
  paintFibFanRays,
  type FibFanRayStroke,
} from './fibToolPlugin';

/**
 * The Fib speed resistance fan: two anchors A and B, a fan of rays from A through B's x for the seven
 * price levels and through B's y for the seven time levels, shaded bands between neighbouring rays, a grid
 * inside the box of A and B and labels on all four sides of that box.
 */

/** The input that reverses which anchor's price and bar each level counts from. */
const FAN_REVERSE_ID = 'reverse';

/** The grid row: one-pixel solid lines inside the box of A and B, in the fan's grid blue. */
const GRID_LINE_ID = 'grid';
const GRID_LINE_COLOR = '#153899cc';
const GRID_LINE_WIDTH = 1;

/** The stored id prefixes the fan's two level sets name their rows with. */
const PRICE_LEVEL_ID_PREFIX = 'priceLevel';
const TIME_LEVEL_ID_PREFIX = 'timeLevel';

/** The radius of the circle that marks each anchor of the rail glyph's rays, in glyph px. */
const ICON_ANCHOR_RADIUS = 1.8;

/** The price level rows of a fan, in the order its Style tab lists them. */
export const FIB_FAN_PRICE_LEVEL_STYLES: readonly SettingStyleLevel[] = fibBoxLevelStylesOf(
  PRICE_LEVEL_ID_PREFIX,
  'Price level',
);

/** The time level rows a fan lists: the seven coefficients, each with its own switch and colour. */
export const FIB_FAN_TIME_LEVEL_STYLES: readonly SettingStyleLevel[] = fibBoxLevelStylesOf(
  TIME_LEVEL_ID_PREFIX,
  'Time level',
);

/** The grid row: one-pixel solid lines inside the box of A and B, in the fan's grid blue. */
const FIB_FAN_GRID_STYLE: SettingStyleDefinition = lineStyleDef(GRID_LINE_ID, 'Grid', {
  visible: true,
  color: GRID_LINE_COLOR,
  width: GRID_LINE_WIDTH,
  style: 'solid',
});

/** The Reverse input: off counts every level from B, on counts it from A instead. */
const FIB_FAN_INPUTS: readonly SettingInputDefinition[] = [
  { kind: 'bool', id: FAN_REVERSE_ID, title: 'Reverse', defaultValue: false },
];

/** The Style tab of a fan: both level sets, their shared ray stroke, the bands, the grid and the labels. */
export const FIB_FAN_STYLES: readonly SettingStyleDefinition[] = [
  ...FIB_FAN_PRICE_LEVEL_STYLES,
  ...FIB_FAN_TIME_LEVEL_STYLES,
  ...FIB_LEVEL_STROKE_STYLES,
  fibBackgroundStyle(FIB_BACKGROUND_DEFAULTS),
  FIB_FAN_GRID_STYLE,
  ...FIB_BOX_LABEL_STYLES,
];

/** Which sides of the box a fan's labels are written on, the four switches both boxes share. */
export type FibFanLabelSwitches = FibBoxLabelSwitches;

/** What a fan paints and hit-tests with, read from the drawing's stored values. */
export interface FibFanSettings {
  readonly order: FibFanOrder;
  readonly priceLevels: readonly FibLevel[];
  readonly timeLevels: readonly FibLevel[];
  readonly stroke: FibLevelSettings['stroke'];
  readonly bandOpacityPercent: number;
  readonly gridLine: LineDrawStyle;
  readonly labelSides: FibBoxLabelSwitches;
}

/**
 * The stored values of one fan as a paint and a hit test read them: its level order, the shown price and
 * time levels, the stroke their rays share, the bands' strength, the grid and the label switches.
 */
export function readFibFanSettings(settings: SettingValues): FibFanSettings {
  const price = readFibLevelSettings(settings, FIB_FAN_PRICE_LEVEL_STYLES);
  const time = readFibLevelSettings(settings, FIB_FAN_TIME_LEVEL_STYLES);
  return {
    order: readOrder(settings),
    priceLevels: price.levels,
    timeLevels: time.levels,
    stroke: price.stroke,
    bandOpacityPercent: price.bandOpacityPercent,
    gridLine: readLineStyle(settings, GRID_LINE_ID),
    labelSides: readFibBoxLabelSides(settings),
  };
}

/** Whether the fan counts its levels from A instead of B. */
function readOrder(settings: SettingValues): FibFanOrder {
  return settings[FAN_REVERSE_ID] === true ? 'reverse' : 'forward';
}

/** Everything one paint or hit test reads of a fan once the pane has placed its levels. */
interface FanLayout {
  readonly anchors: FibFanAnchorPoints;
  readonly rect: PaneSize;
  readonly priceLevels: readonly PlacedPriceLevel[];
  readonly timeLevels: readonly PlacedTimeLevel[];
  readonly priceRays: readonly FibFanRay[];
  readonly timeRays: readonly FibFanRay[];
}

/** Paints one fan: its bands, the grid inside the box, its rays and the labels around that box. */
function paintFibFanTool(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const settings = readFibFanSettings(context.settings);
  const layout = fanLayoutOf(context, settings);
  if (layout === null) {
    return;
  }
  paintFibBoxBands(target, fanBandsOf(layout, settings));
  paintGrid(target, layout, settings);
  paintRays(target, layout, settings);
  paintFibBoxLabels(target, layout, layout.anchors, settings.labelSides);
}

/** Whether a pane point selects the fan: on a ray, on a grid line or inside a shaded band. */
function hitFibFanTool(x: number, y: number, context: GeometricDrawingContext): boolean {
  const settings = readFibFanSettings(context.settings);
  const layout = fanLayoutOf(context, settings);
  if (layout === null) {
    return false;
  }
  if (hitRays(x, y, layout, settings)) {
    return true;
  }
  if (hitGrid(x, y, layout, settings)) {
    return true;
  }
  return fanBandsOf(layout, settings).some((band) => pointInPolygon(x, y, band.polygon));
}

/** One fan's anchors and levels as the pane places them, or null while the pane cannot place the anchors. */
function fanLayoutOf(context: GeometricDrawingContext, settings: FibFanSettings): FanLayout | null {
  const pane = fibBoxPaneOf(context);
  const anchored = fibBoxAnchorsOf(context, pane, settings.order);
  if (anchored === null) {
    return null;
  }
  const priceLevels = placedPriceLevelsOf(settings.priceLevels, anchored.priceSpan, pane.geometry);
  const timeLevels = placedTimeLevelsOf(settings.timeLevels, anchored.barSpan, pane);
  return {
    anchors: anchored.points,
    rect: pane.rect,
    priceLevels,
    timeLevels,
    priceRays: raysOf(priceLevels, (level) => fibFanPriceRay(anchored.points, level.y, level.color)),
    timeRays: raysOf(timeLevels, (level) => fibFanTimeRay(anchored.points, level.x, level.color)),
  };
}

/** The rays of every placed level that names a direction, in the order the levels are shown. */
function raysOf<Level>(levels: readonly Level[], rayAt: (level: Level) => FibFanRay | null): FibFanRay[] {
  return levels.map(rayAt).filter((ray): ray is FibFanRay => ray !== null);
}

/** Both sets' rays together, as the paint and the hit test sweep over them. */
function fanRaysOf(layout: FanLayout): FibFanRay[] {
  return [...layout.priceRays, ...layout.timeRays];
}

/** Both sets' bands together, each between its own neighbouring rays. */
function fanBandsOf(layout: FanLayout, settings: FibFanSettings): FibFanBand[] {
  return [
    ...fibFanBands(layout.priceRays, settings.bandOpacityPercent, layout.rect),
    ...fibFanBands(layout.timeRays, settings.bandOpacityPercent, layout.rect),
  ];
}

/** Paints one grid line per shown level inside the box of A and B, while the grid is switched on. */
function paintGrid(target: ChartDrawingPaintTarget, layout: FanLayout, settings: FibFanSettings): void {
  if (!settings.gridLine.visible) {
    return;
  }
  const stroke = { width: settings.gridLine.width, style: settings.gridLine.style };
  for (const level of layout.priceLevels) {
    paintFibLevelSegment(target, fibFanPriceGridLine(layout.anchors, level.y), settings.gridLine.color, stroke);
  }
  for (const level of layout.timeLevels) {
    paintFibLevelSegment(target, fibFanTimeGridLine(layout.anchors, level.x), settings.gridLine.color, stroke);
  }
}

/** Paints every ray's stretch inside the pane in its level's colour and the stroke the rays share. */
function paintRays(target: ChartDrawingPaintTarget, layout: FanLayout, settings: FibFanSettings): void {
  paintFibFanRays(target, fanStrokedRaysOf(layout, settings), layout.rect);
}

/** Both sets' rays in the one stroke a fan's levels share, as its paint and its hit test sweep over them. */
function fanStrokedRaysOf(layout: FanLayout, settings: FibFanSettings): FibFanRayStroke[] {
  return fibFanRaysInStroke(fanRaysOf(layout), settings.stroke);
}

/** Whether a pane point lies within the hit tolerance of any ray of either set inside the pane. */
function hitRays(x: number, y: number, layout: FanLayout, settings: FibFanSettings): boolean {
  return nearFibFanRays(x, y, fanStrokedRaysOf(layout, settings), layout.rect);
}

/** Whether a pane point lies within the hit tolerance of a grid line, while the grid is switched on. */
function hitGrid(x: number, y: number, layout: FanLayout, settings: FibFanSettings): boolean {
  if (!settings.gridLine.visible) {
    return false;
  }
  const onPriceGrid = layout.priceLevels.some((level) =>
    nearSegment(x, y, fibFanPriceGridLine(layout.anchors, level.y)),
  );
  if (onPriceGrid) {
    return true;
  }
  return layout.timeLevels.some((level) => nearSegment(x, y, fibFanTimeGridLine(layout.anchors, level.x)));
}

/** The rail glyph: a fan of rays from A and two grid lines standing across them. */
const FIB_SPEED_RESISTANCE_FAN_ICON: ChartToolIconSpec = {
  node: (
    <>
      <path d="M4 18 L20 2" />
      <path d="M4 18 L20 10" />
      <path d="M4 18 L20 18" />
      <path d="M4 18 L20 21" />
      <path d="M8 4 L8 21" />
      <path d="M13 4 L13 21" />
      <circle cx="4" cy="18" r={ICON_ANCHOR_RADIUS} />
      <circle cx="12" cy="10" r={ICON_ANCHOR_RADIUS} />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** The Fib speed resistance fan tool: two anchors, seven price rays, seven time rays and the box between them. */
export const fibSpeedResistanceFanPlugin: ChartToolPlugin<'fibSpeedResistanceFan'> = fibToolPluginOf({
  id: 'fibSpeedResistanceFan',
  label: 'Fib speed resistance fan',
  icon: FIB_SPEED_RESISTANCE_FAN_ICON,
  inputs: FIB_FAN_INPUTS,
  styles: FIB_FAN_STYLES,
  points: pointsRuleOf(FIB_BOX_POINT_COUNT),
  toolClass: pointDrawingToolOf(fanSpecOf()),
  keepStrokeOf: [GRID_LINE_ID],
});

/** The geometric drawing spec of the fan declaration: its rules, its paint, its hit test and its handles. */
function fanSpecOf(): GeometricToolSpec {
  return {
    toolId: 'fibSpeedResistanceFan',
    pointCount: FIB_BOX_POINT_COUNT,
    anchorKind: FIB_ANCHOR_KIND,
    rules: { inputs: FIB_FAN_INPUTS, styles: FIB_FAN_STYLES, points: pointsRuleOf(FIB_BOX_POINT_COUNT) },
    paint: paintFibFanTool,
    hitTest: hitFibFanTool,
    handlesFor: (context) => fibAnchorHandlesOf(context, FIB_BOX_POINT_COUNT),
  };
}
