import { withOpacityPercent } from '../../../shared/theme/hexColor';
import type { ChartDrawingPointRule } from '../../chart/engine/drawings/toolDrawings';
import {
  isColorText,
  type SettingInputDefinition,
  type SettingValue,
  type SettingValues,
} from '../../chart/engine/settings/settingInputs';
import {
  settingStyleKey,
  type SettingStyleDefinition,
  type SettingStyleLevel,
  type SettingStyleLine,
} from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { fractionalSlotOf, slotToTimeMs, timePriceOf, type TimePriceAnchor } from '../geometry/anchorPoint';
import { drawFillPolygon, drawStyledSegment } from '../geometry/canvasDraw';
import {
  distanceToSegment,
  HIT_TOLERANCE_PX,
  pointInPolygon,
  type PanePoint,
  type PaneSegment,
} from '../geometry/lineGeometry';
import { readLineStyle, type LineDrawStyle } from '../geometry/lineSettingsSchemas';
import {
  anchorDragHandle,
  paintTwoAnchorPreview,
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
 * The pitchfork tools: a median drawn through the three points the user picks, a tine either side of it at
 * every level the Style tab shows, the segments that place it and the bands between the tines filled. The four
 * variants differ only in where the median starts and which way it heads, which `computePitchforkGeometry`
 * decides, so a pitchfork plugin is its id, its label, its variant and its icon: the settings, the pixels, the
 * hit test, the handles and the rail presentation are this one factory. The Style tab can switch a fork to
 * another variant, so a tool's own variant is only what a choice the pane cannot read falls back to.
 */

/** The rail every pitchfork sits under: the trend line tools, in the section the channels and lines share. */
const PITCHFORK_RAIL_GROUP = { id: 'trendLines', label: 'Trend line tools', section: 'Pitchforks' } as const;

/** The style ids: the median, the extension switch, the one-colour override, the bands and the layout choice. */
const MEDIAN_STYLE_ID = 'median';
const EXTEND_LINES_STYLE_ID = 'extendLines';
const USE_ONE_COLOR_STYLE_ID = 'useOneColor';
const BACKGROUND_STYLE_ID = 'background';
const PITCHFORK_STYLE_ID = 'pitchforkStyle';

/** The colours the fork starts with: the median's red, the shown tines' teal and blue. */
const MEDIAN_COLOR = '#f23645';
const INNER_LEVEL_COLOR = '#089981';
const OUTER_LEVEL_COLOR = '#2962ff';

/** The alpha a band is shaded at, as a percent: TradingView shades its fork bands at 20 percent, 0x33 alpha. */
const BAND_OPACITY_PERCENT = 20;

/** The width every level of the fork is drawn at: TradingView draws every tine two pixels wide. */
const LEVEL_WIDTH = 2;

/** The width the median is drawn at: two pixels, as TradingView draws the fork's median. */
const MEDIAN_WIDTH = 2;

/** How far past the fork a ray is drawn, in pane diagonals: far enough that the canvas edge clips it. */
const RAY_REACH_DIAGONALS = 2;

/** The two sides of the median a level draws a tine on: above it and below it. */
const TINE_SIDES = [1, -1] as const;

/** One row of the Style tab's levels: the id it is stored under, its title and the tines it starts with. */
interface PitchforkLevelDefinition {
  readonly id: string;
  readonly title: string;
  readonly defaults: SettingStyleLevel['defaults'];
}

/** The nine levels, in the order the Style tab lists them: the shown pair inside the hidden ones around it. */
const PITCHFORK_LEVELS: readonly PitchforkLevelDefinition[] = [
  {
    id: 'level025',
    title: 'Level 0.25',
    defaults: { visible: false, value: 0.25, color: '#ffb74d', width: LEVEL_WIDTH, style: 'solid' },
  },
  {
    id: 'level0382',
    title: 'Level 0.382',
    defaults: { visible: false, value: 0.382, color: '#81c784', width: LEVEL_WIDTH, style: 'solid' },
  },
  {
    id: 'level05',
    title: 'Level 0.5',
    defaults: { visible: true, value: 0.5, color: INNER_LEVEL_COLOR, width: LEVEL_WIDTH, style: 'solid' },
  },
  {
    id: 'level0618',
    title: 'Level 0.618',
    defaults: { visible: false, value: 0.618, color: INNER_LEVEL_COLOR, width: LEVEL_WIDTH, style: 'solid' },
  },
  {
    id: 'level075',
    title: 'Level 0.75',
    defaults: { visible: false, value: 0.75, color: '#00bcd4', width: LEVEL_WIDTH, style: 'solid' },
  },
  {
    id: 'level10',
    title: 'Level 1',
    defaults: { visible: true, value: 1, color: OUTER_LEVEL_COLOR, width: LEVEL_WIDTH, style: 'solid' },
  },
  {
    id: 'level15',
    title: 'Level 1.5',
    defaults: { visible: false, value: 1.5, color: '#9c27b0', width: LEVEL_WIDTH, style: 'solid' },
  },
  {
    id: 'level175',
    title: 'Level 1.75',
    defaults: { visible: false, value: 1.75, color: '#e91e63', width: LEVEL_WIDTH, style: 'solid' },
  },
  {
    id: 'level20',
    title: 'Level 2',
    defaults: { visible: false, value: 2, color: '#f77c80', width: LEVEL_WIDTH, style: 'solid' },
  },
];

/** The four layouts, and the titles the Style tab offers them under, in the order it lists them. */
const PITCHFORK_VARIANTS: readonly { readonly value: PitchforkVariant; readonly title: string }[] = [
  { value: 'original', title: 'Original' },
  { value: 'schiff', title: 'Schiff' },
  { value: 'modifiedSchiff', title: 'Modified Schiff' },
  { value: 'inside', title: 'Inside' },
];

/**
 * One `level` row: a tine's checkbox, colour, width and dash pattern, plus the value it sits at. The value is
 * a multiple of the B–C distance and is stepped finely enough to type a Fibonacci ratio, while 0 names no tine.
 */
function levelStyleDef(id: string, title: string, defaults: SettingStyleLevel['defaults']): SettingStyleLevel {
  return { kind: 'level', id, title, minValue: 0, step: 0.001, defaults };
}

/**
 * The median's row: always drawn, as TradingView's fork draws it, so the row carries a title instead of a
 * checkbox. The row still stores its `visible` slot, so a drawing saved with that slot hidden resolves.
 */
const MEDIAN_STYLE: SettingStyleLine = {
  kind: 'line',
  id: MEDIAN_STYLE_ID,
  title: 'Median',
  alwaysVisible: true,
  defaults: { visible: true, color: MEDIAN_COLOR, width: MEDIAN_WIDTH, style: 'solid' },
};

/**
 * The Style tab: the Extend lines switch, the median, the nine levels, whether every line takes one colour,
 * how solidly the bands between the levels are shaded, and the layout the fork draws its median with.
 */
function pitchforkStyles(defaultVariant: PitchforkVariant): readonly SettingStyleDefinition[] {
  return [
    { kind: 'toggle', id: EXTEND_LINES_STYLE_ID, title: 'Extend lines', defaults: { visible: false } },
    MEDIAN_STYLE,
    ...PITCHFORK_LEVELS.map(({ id, title, defaults }) => levelStyleDef(id, title, defaults)),
    {
      kind: 'color',
      id: USE_ONE_COLOR_STYLE_ID,
      title: 'Use one color',
      defaults: { visible: false, color: OUTER_LEVEL_COLOR },
    },
    {
      kind: 'opacity',
      id: BACKGROUND_STYLE_ID,
      title: 'Background',
      defaults: { visible: true, opacity: BAND_OPACITY_PERCENT },
    },
    {
      kind: 'choice',
      id: PITCHFORK_STYLE_ID,
      title: 'Style',
      defaultValue: defaultVariant,
      options: PITCHFORK_VARIANTS,
    },
  ];
}

/** The Inputs tab: the fork has none, because every row it offered there is a Style row of its own. */
const PITCHFORK_INPUTS: readonly SettingInputDefinition[] = [];

/** The three time-and-price anchors a pitchfork places, on bar slots: the points A, B and C, in that order. */
const PITCHFORK_POINTS: ChartDrawingPointRule = { min: 3, max: 3, anchor: 'timePrice', timeCoordinate: 'bar' };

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
    toolbarStyle: { lineStyleId: MEDIAN_STYLE_ID, oneColorStyleId: USE_ONE_COLOR_STYLE_ID },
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
    rules: { inputs: PITCHFORK_INPUTS, styles: pitchforkStyles(variant), points: PITCHFORK_POINTS },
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

/** One shown level: the multiple of the B–C distance its tines sit at and the line they are drawn in. */
interface PitchforkLevelLine {
  readonly value: number;
  readonly style: LineDrawStyle;
}

/** Everything a paint and a hit test read from the flattened settings of one fork. */
interface PitchforkSettings {
  /** The layout its median follows: the Style tab's choice, or the tool's own while that choice is unreadable. */
  readonly variant: PitchforkVariant;
  /** Whether the rays reach back past the crossbar; the bands always start at the crossbar. */
  readonly extendLines: boolean;
  /** The median's own line, which paints the segments that place it too. */
  readonly median: LineDrawStyle;
  /** The shown levels that name a positive multiple, lowest first, each with the style its tines draw in. */
  readonly levels: readonly PitchforkLevelLine[];
  /** The alpha the bands are shaded at, as a whole percent; 0 draws none at all. */
  readonly bandOpacityPercent: number;
}

/** One tine on the pane: the level it sits at, where it starts, the stretch it is drawn over and its line. */
interface PaneTine {
  readonly level: number;
  readonly style: LineDrawStyle;
  readonly start: PanePoint;
  readonly segment: PaneSegment;
}

/** A shaded band on the pane: the polygon between two tines and the colour it is filled in. */
interface PaneBand {
  readonly polygon: readonly PanePoint[];
  readonly color: string;
}

/** The fork on the pane: its median's line, the segments that place it, its tines and the bands between them. */
interface PanePitchfork {
  readonly medianStyle: LineDrawStyle;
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
  const settings = pitchforkSettingsOf(context.settings, variant);
  const geometry = computePitchforkGeometry(settings.variant, points.a, points.b, points.c);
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
  const tines = paneTinesOf(context, geometry, pane, direction, settings);
  return {
    medianStyle: settings.median,
    median: raySegment(pane, origin, direction, settings.extendLines),
    auxiliaries: paneAuxiliariesOf(context, geometry),
    tines,
    bands: paneBandsOf(pane, tines, direction, settings.levels, settings.bandOpacityPercent),
  };
}

/** Every setting one fork paints and hit-tests by, read from the flattened values of its drawing. */
function pitchforkSettingsOf(settings: SettingValues, fallback: PitchforkVariant): PitchforkSettings {
  const oneColor = oneColorOf(settings);
  return {
    variant: variantOf(settings[PITCHFORK_STYLE_ID], fallback),
    extendLines: settings[settingStyleKey(EXTEND_LINES_STYLE_ID, 'visible')] === true,
    median: withOneColor(medianOf(settings), oneColor),
    levels: levelsOf(settings, oneColor),
    bandOpacityPercent: bandOpacityOf(settings),
  };
}

/** The variant the Style tab chooses, or the tool's own while the stored value names none of the four. */
function variantOf(stored: SettingValue, fallback: PitchforkVariant): PitchforkVariant {
  return PITCHFORK_VARIANTS.find(({ value }) => value === stored)?.value ?? fallback;
}

/** The colour every line is painted in while Use one color is on, or null while that row is off or unreadable. */
function oneColorOf(settings: SettingValues): string | null {
  const on = settings[settingStyleKey(USE_ONE_COLOR_STYLE_ID, 'visible')] === true;
  const color = settings[settingStyleKey(USE_ONE_COLOR_STYLE_ID, 'color')];
  return on && isColorText(color) ? color : null;
}

/** The line as Use one color leaves it: the one colour while that row is on, the row's own colour otherwise. */
function withOneColor(style: LineDrawStyle, oneColor: string | null): LineDrawStyle {
  return oneColor === null ? style : { ...style, color: oneColor };
}

/**
 * The median's line, drawn whatever the stored `visible` slot says: the fork offers no median checkbox, so a
 * drawing saved while it had one still paints its median.
 */
function medianOf(settings: SettingValues): LineDrawStyle {
  return { ...readLineStyle(settings, MEDIAN_STYLE_ID), visible: true };
}

/** The shown levels that name a positive multiple, lowest first, so every band lies between neighbours. */
function levelsOf(settings: SettingValues, oneColor: string | null): PitchforkLevelLine[] {
  return PITCHFORK_LEVELS.flatMap(({ id }): PitchforkLevelLine[] => {
    const style = readLineStyle(settings, id);
    const value = settings[settingStyleKey(id, 'value')];
    if (!style.visible || typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      return [];
    }
    return [{ value, style: withOneColor(style, oneColor) }];
  }).sort((first, second) => first.value - second.value);
}

/** The alpha the bands are shaded at, in whole percent; 0 while the Background row is off or fully clear. */
function bandOpacityOf(settings: SettingValues): number {
  const on = settings[settingStyleKey(BACKGROUND_STYLE_ID, 'visible')] === true;
  const opacity = settings[settingStyleKey(BACKGROUND_STYLE_ID, 'opacity')];
  return on && typeof opacity === 'number' && Number.isFinite(opacity) && opacity > 0 ? opacity : 0;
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

/** The stretch of a ray the fork paints: forward from its start, and back past it when Extend lines is on. */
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

/** The tines of every shown level, both sides of the median; a tine the pane cannot place is left out. */
function paneTinesOf(
  context: GeometricDrawingContext,
  geometry: PitchforkGeometryResult,
  pane: PaneSize,
  direction: PaneDirection,
  { levels, extendLines }: PitchforkSettings,
): PaneTine[] {
  const tines: PaneTine[] = [];
  for (const { value, style } of levels) {
    for (const side of TINE_SIDES) {
      const level = side * value;
      const start = panePointOf(context, geometry.tineAt(level).start);
      if (start === null) {
        continue;
      }
      tines.push({ level, style, start, segment: raySegment(pane, start, direction, extendLines) });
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

/**
 * The bands the shown levels span, innermost first: ±L₀ in the lowest level's own colour, then the span each
 * level past it closes, from Lₖ out to Lₖ₊₁ above the median and from −Lₖ₊₁ back to −Lₖ below it.
 */
function paneBandsOf(
  pane: PaneSize,
  tines: readonly PaneTine[],
  direction: PaneDirection,
  levels: readonly PitchforkLevelLine[],
  opacityPercent: number,
): PaneBand[] {
  if (opacityPercent <= 0) {
    return [];
  }
  const bands: PaneBand[] = [];
  levels.forEach(({ style }, index) => {
    const color = withOpacityPercent(style.color, opacityPercent);
    for (const [lower, upper] of bandSpansOf(levels, index)) {
      const polygon = paneBandPolygon(pane, tines, direction, lower, upper);
      if (polygon !== null) {
        bands.push({ polygon, color });
      }
    }
  });
  return bands;
}

/** The level spans one row of the band list shades: the lowest level's is the one the median splits. */
function bandSpansOf(levels: readonly PitchforkLevelLine[], index: number): ReadonlyArray<readonly [number, number]> {
  const { value } = levels[index];
  if (index === 0) {
    return [[-value, value]];
  }
  const inner = levels[index - 1].value;
  return [
    [inner, value],
    [-value, -inner],
  ];
}

/** The quad between two tine levels from the crossbar out along the median, or null while one is missing. */
function paneBandPolygon(
  pane: PaneSize,
  tines: readonly PaneTine[],
  direction: PaneDirection,
  lowerLevel: number,
  upperLevel: number,
): readonly PanePoint[] | null {
  const lower = tineStartAt(tines, lowerLevel);
  const upper = tineStartAt(tines, upperLevel);
  if (lower === null || upper === null) {
    return null;
  }
  const reach = Math.max(rayReach(pane, lower), rayReach(pane, upper));
  return [lower, aheadOf(lower, direction, reach), aheadOf(upper, direction, reach), upper];
}

/** Where the tine at a level starts, or null while the fork draws none there. */
function tineStartAt(tines: readonly PaneTine[], level: number): PanePoint | null {
  return tines.find((tine) => tine.level === level)?.start ?? null;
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
    // A fork without its third point paints nothing at all; the half-placed preview draws A–B instead,
    // in the median's own line so the preview already follows Use one color.
    paintTwoAnchorPreview(target, context, pitchforkSettingsOf(context.settings, variant).median);
    return;
  }
  for (const band of pitchfork.bands) {
    drawFillPolygon(target.context, band.polygon, band.color);
  }
  // The median's row paints the segments that place it too: they are the fork's own construction lines.
  for (const segment of [...pitchfork.auxiliaries, pitchfork.median]) {
    drawStyledSegment(target.context, segment.x1, segment.y1, segment.x2, segment.y2, pitchfork.medianStyle);
  }
  for (const tine of pitchfork.tines) {
    drawStyledSegment(target.context, tine.segment.x1, tine.segment.y1, tine.segment.x2, tine.segment.y2, tine.style);
  }
}

/** Whether a pane point selects the fork: on one of its shown lines or inside one of its shaded bands. */
function nearPitchfork(x: number, y: number, context: GeometricDrawingContext, variant: PitchforkVariant): boolean {
  const pitchfork = panePitchforkOf(context, variant);
  if (pitchfork === null) {
    return false;
  }
  const lines: ReadonlyArray<readonly [PaneSegment, LineDrawStyle]> = [
    [pitchfork.median, pitchfork.medianStyle],
    ...pitchfork.auxiliaries.map((segment): readonly [PaneSegment, LineDrawStyle] => [segment, pitchfork.medianStyle]),
    ...pitchfork.tines.map((tine): readonly [PaneSegment, LineDrawStyle] => [tine.segment, tine.style]),
  ];
  const onLine = lines.some(([segment, style]) => nearSegment(x, y, segment, style));
  const inBand = pitchfork.bands.some((band) => pointInPolygon(x, y, band.polygon));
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
