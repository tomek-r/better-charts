import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import type {
  SettingStyleDefinition,
  SettingStyleLevel,
  SettingStyleLine,
} from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { fibFanBands, type FibFanAnchorPoints, type FibFanBand } from '../fibonacci/fibFanGeometry';
import { labelFontOf } from '../fibonacci/fibLevelSegments';
import {
  anchorPlacementsOf,
  FIB_ANCHOR_KIND,
  fibAnchorHandlesOf,
  pointsRuleOf,
} from '../fibonacci/fibLevelToolFactory';
import {
  FIB_BACKGROUND_DEFAULTS,
  fibBackgroundStyle,
  readFibLevelSettings,
  type FibLevelSettings,
} from '../fibonacci/fibLevels';
import {
  fibAnchorPointsOf,
  fibPaneSizeOf,
  fibToolPluginOf,
  nearFibFanRays,
  paintFibFanRays,
  type FibFanRayStroke,
} from '../fibonacci/fibToolPlugin';
import { drawFillPolygon } from '../geometry/canvasDraw';
import { pointInPolygon, type PanePoint, type PaneSize } from '../geometry/lineGeometry';
import { lineStyleDef, readLineStyle } from '../geometry/lineSettingsSchemas';
import { pointDrawingToolOf, type GeometricDrawingContext, type GeometricToolSpec } from '../geometry/pointDrawingTool';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { gannFanRay } from './gannFanGeometry';

/**
 * The Gann fan: two anchors A and B and the nine rays out of A its ratios draw, with the band each ratio
 * claims shaded in its own colour and the ratio written where the ray it belongs to passes through.
 */

/** The id the fan registers under, which is also the tool id its drawing declares. */
const PLUGIN_ID = 'gannFan';

/** How many anchors a Gann fan is placed from: A and B. */
const POINT_COUNT = 2;

/** A Gann fan has no Inputs of its own: no Extend, Reverse or log switch. */
const GANN_FAN_INPUTS: readonly SettingInputDefinition[] = [];

/** The thickness every ray of the fan draws in, in pane CSS px. */
const RAY_LINE_WIDTH = 2;

/** The size the ratios are written at, in pane CSS px. */
export const GANN_LABEL_FONT_SIZE = 12;

/** The stored id of the switch that writes the ratios of the shown rays. */
const LABELS_ID = 'labels';

/** The level rows a Gann fan declares: none, since every row of the fan strokes a line of its own. */
const NO_LEVEL_ROWS: readonly SettingStyleLevel[] = [];

/** Which neighbouring shown ray a ray's band reaches across: the one after it, the one before it, or none. */
export type GannBandClaim = 'next' | 'previous' | 'none';

/** One ray as its row declares it: the ratio n/m it stands for, its colour and the band it claims. */
interface GannRayRow {
  readonly numerator: number;
  readonly denominator: number;
  readonly color: string;
  readonly bandClaim: GannBandClaim;
}

/** The nine ratios a Gann fan draws, in the order its Style tab lists them. */
const GANN_RAY_ROWS: readonly GannRayRow[] = [
  { numerator: 1, denominator: 8, color: '#ff9800', bandClaim: 'next' },
  { numerator: 1, denominator: 4, color: '#089981', bandClaim: 'next' },
  { numerator: 1, denominator: 3, color: '#4caf50', bandClaim: 'next' },
  { numerator: 1, denominator: 2, color: '#089981', bandClaim: 'none' },
  { numerator: 1, denominator: 1, color: '#00bcd4', bandClaim: 'previous' },
  { numerator: 2, denominator: 1, color: '#2962ff', bandClaim: 'previous' },
  { numerator: 3, denominator: 1, color: '#9c27b0', bandClaim: 'previous' },
  { numerator: 4, denominator: 1, color: '#e91e63', bandClaim: 'previous' },
  { numerator: 8, denominator: 1, color: '#f23645', bandClaim: 'previous' },
];

/** The ratio of one row as its title and its label write it: its numerator over its denominator. */
function ratioTextOf(row: GannRayRow): string {
  return `${row.numerator}/${row.denominator}`;
}

/** The stored id of one row, named after the ratio it draws. */
function rayRowIdOf(row: GannRayRow): string {
  return `ray${row.numerator}of${row.denominator}`;
}

/** The ratio of one row as the pane geometry measures it. */
function ratioOf(row: GannRayRow): number {
  return row.numerator / row.denominator;
}

/** The nine ray rows a Gann fan lists: each a plain line row with its own switch, colour and stroke. */
export const GANN_RAY_STYLES: readonly SettingStyleLine[] = GANN_RAY_ROWS.map((row) =>
  lineStyleDef(rayRowIdOf(row), ratioTextOf(row), {
    visible: true,
    color: row.color,
    width: RAY_LINE_WIDTH,
    style: 'solid',
  }),
);

/** The switch that shows the ratio every shown ray writes. */
const GANN_LABEL_SWITCH: SettingStyleDefinition = {
  kind: 'toggle',
  id: LABELS_ID,
  title: 'Labels',
  defaults: { visible: true },
};

/** The Style tab of a Gann fan: its nine rays, the bands between them and the Labels switch. */
export const GANN_FAN_STYLES: readonly SettingStyleDefinition[] = [
  ...GANN_RAY_STYLES,
  fibBackgroundStyle(FIB_BACKGROUND_DEFAULTS),
  GANN_LABEL_SWITCH,
];

/** One shown ray as a paint and a hit test read it: its ratio, its colour, its stroke and its band. */
export interface GannRayStyle {
  readonly ratioText: string;
  readonly ratio: number;
  readonly color: string;
  readonly stroke: FibLevelSettings['stroke'];
  readonly bandClaim: GannBandClaim;
}

/** What a Gann fan paints and hit-tests with, read from the drawing's stored values. */
export interface GannFanSettings {
  readonly rays: readonly GannRayStyle[];
  readonly bandOpacityPercent: number;
  readonly showLabels: boolean;
}

/**
 * The stored values of one Gann fan as a paint and a hit test read them: the rays its rows show, the
 * bands' strength and the Labels switch. The background and the Labels are the rows every Fibonacci tool
 * declares, so they are read through the shared reader, which here has no level rows to read.
 */
export function readGannFanSettings(settings: SettingValues): GannFanSettings {
  const shared = readFibLevelSettings(settings, NO_LEVEL_ROWS);
  return {
    rays: shownRaysOf(settings),
    bandOpacityPercent: shared.bandOpacityPercent,
    showLabels: shared.labels.showLabels,
  };
}

/** The rays of every row the drawing shows, in the order the Style tab lists them. */
function shownRaysOf(settings: SettingValues): GannRayStyle[] {
  const rays: GannRayStyle[] = [];
  for (const row of GANN_RAY_ROWS) {
    const line = readLineStyle(settings, rayRowIdOf(row));
    if (!line.visible) {
      continue;
    }
    rays.push({
      ratioText: ratioTextOf(row),
      ratio: ratioOf(row),
      color: line.color,
      stroke: { width: line.width, style: line.style },
      bandClaim: row.bandClaim,
    });
  }
  return rays;
}

/** One ray's label: the ratio it writes, the colour it writes it in and the point it starts at. */
export interface GannFanLabel {
  readonly text: string;
  readonly color: string;
  readonly point: PanePoint;
}

/** The figures one Gann fan draws on the pane, in pane CSS px. */
export interface GannFanLayout {
  readonly rect: PaneSize;
  /** Every shown ray with the stroke its row declares, in the order the Style tab lists them. */
  readonly rays: readonly FibFanRayStroke[];
  /** The ratio label of every shown ray, at the point that ray passes through. */
  readonly labels: readonly GannFanLabel[];
  /** One band per ray that claims one, filled in the colour of the ray that claims it. */
  readonly bands: readonly FibFanBand[];
}

/** One ray the pane could place, with the ratio it writes and the band it claims. */
interface PlacedGannRay {
  readonly ray: FibFanRayStroke;
  readonly ratioText: string;
  readonly bandClaim: GannBandClaim;
}

/** The figures one Gann fan draws, from its anchors, its stored values and the pane it paints on. */
export function gannFanLayoutOf(anchors: FibFanAnchorPoints, settings: GannFanSettings, rect: PaneSize): GannFanLayout {
  const placed = placedRaysOf(anchors, settings.rays);
  return {
    rect,
    rays: placed.map((entry) => entry.ray),
    labels: labelsOf(placed),
    bands: bandsOf(placed, settings.bandOpacityPercent, rect),
  };
}

/** Every ray the drawing shows that the pane can place, in the order the Style tab lists them. */
function placedRaysOf(anchors: FibFanAnchorPoints, rays: readonly GannRayStyle[]): PlacedGannRay[] {
  const placed: PlacedGannRay[] = [];
  for (const ray of rays) {
    const direction = gannFanRay(anchors, ray.ratio, ray.color);
    if (direction === null) {
      continue;
    }
    placed.push({
      ray: { ...direction, stroke: ray.stroke },
      ratioText: ray.ratioText,
      bandClaim: ray.bandClaim,
    });
  }
  return placed;
}

/** The ratio label of each placed ray, written from the point that ray passes through. */
function labelsOf(placed: readonly PlacedGannRay[]): GannFanLabel[] {
  return placed.map((entry) => ({
    text: entry.ratioText,
    color: entry.ray.color,
    point: entry.ray.through,
  }));
}

/** The bands the placed rays claim, in the order the Style tab lists the rays that claim them. */
function bandsOf(placed: readonly PlacedGannRay[], opacityPercent: number, rect: PaneSize): FibFanBand[] {
  const bands: FibFanBand[] = [];
  for (let index = 0; index < placed.length; index += 1) {
    bands.push(...claimedBandOf(placed, index, opacityPercent, rect));
  }
  return bands;
}

/**
 * The band one placed ray claims, or none while it claims none or has no neighbour to claim it across
 * to. A band is shaded in the colour of the ray `fibFanBands` is handed last, so the claiming ray goes
 * last and lends its own colour to the band.
 */
function claimedBandOf(
  placed: readonly PlacedGannRay[],
  index: number,
  opacityPercent: number,
  rect: PaneSize,
): FibFanBand[] {
  const claimant = placed[index];
  const neighbour = claimedNeighbourOf(placed, index);
  if (neighbour === null) {
    return [];
  }
  return fibFanBands([neighbour.ray, claimant.ray], opacityPercent, rect);
}

/** The neighbouring shown ray a placed ray's band reaches across, or null while it claims none. */
function claimedNeighbourOf(placed: readonly PlacedGannRay[], index: number): PlacedGannRay | null {
  const claim = placed[index].bandClaim;
  if (claim === 'next') {
    return placed[index + 1] ?? null;
  }
  if (claim === 'previous') {
    return placed[index - 1] ?? null;
  }
  return null;
}

/** Everything one paint or hit test reads of a Gann fan, or null while the pane cannot place its anchors. */
function gannLayoutAt(context: GeometricDrawingContext, settings: GannFanSettings): GannFanLayout | null {
  const anchors = fibAnchorPointsOf(anchorPlacementsOf(context, POINT_COUNT));
  if (anchors === null) {
    return null;
  }
  return gannFanLayoutOf(anchors, settings, fibPaneSizeOf(context));
}

/** Paints one Gann fan: the bands its rays claim, its rays, then the ratio every shown ray writes. */
function paintGannFanTool(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const settings = readGannFanSettings(context.settings);
  const layout = gannLayoutAt(context, settings);
  if (layout === null) {
    return;
  }
  for (const band of layout.bands) {
    drawFillPolygon(target.context, band.polygon, band.color);
  }
  paintFibFanRays(target, layout.rays, layout.rect);
  if (settings.showLabels) {
    paintGannFanLabels(target, layout.labels);
  }
}

/** Writes each shown ray's ratio in the ray's own colour, starting at the point it passes through. */
function paintGannFanLabels(target: ChartDrawingPaintTarget, labels: readonly GannFanLabel[]): void {
  const ctx = target.context;
  ctx.save();
  ctx.font = labelFontOf(GANN_LABEL_FONT_SIZE);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (const label of labels) {
    ctx.fillStyle = label.color;
    ctx.fillText(label.text, label.point.x, label.point.y);
  }
  ctx.restore();
}

/** Whether a pane point selects the fan: on a shown ray, or inside a band while the background is on. */
function hitGannFanTool(x: number, y: number, context: GeometricDrawingContext): boolean {
  const settings = readGannFanSettings(context.settings);
  const layout = gannLayoutAt(context, settings);
  if (layout === null) {
    return false;
  }
  if (nearFibFanRays(x, y, layout.rays, layout.rect)) {
    return true;
  }
  return layout.bands.some((band) => pointInPolygon(x, y, band.polygon));
}

/** The radius of the circle that marks each anchor of a Gann rail glyph, in glyph px. */
const ICON_ANCHOR_RADIUS = 1.8;

/** One anchor dot of a Gann rail glyph: where it sits, in glyph px. */
export interface GannIconAnchor {
  readonly x: number;
  readonly y: number;
}

/** The two anchor dots a Gann rail glyph marks its anchors with. */
export interface GannIconAnchorsProps {
  readonly start: GannIconAnchor;
  readonly end: GannIconAnchor;
}

/** The two anchor dots a Gann rail glyph marks its anchors with, in glyph px. */
export function GannIconAnchors({ start, end }: GannIconAnchorsProps) {
  return (
    <>
      <circle cx={start.x} cy={start.y} r={ICON_ANCHOR_RADIUS} />
      <circle cx={end.x} cy={end.y} r={ICON_ANCHOR_RADIUS} />
    </>
  );
}

/** The two corners every Gann rail glyph marks its anchors at: the low left one and the high right one. */
const GANN_ICON_ANCHOR_START: GannIconAnchor = { x: 4, y: 21 };
const GANN_ICON_ANCHOR_END: GannIconAnchor = { x: 21, y: 4 };

/**
 * One Gann rail glyph: the paths its figure draws, the two anchor dots every Gann glyph marks its corners
 * with and the frame every tool icon draws in.
 */
export function gannGlyphOf(figurePaths: readonly string[]): ChartToolIconSpec {
  const figureLines = figurePaths.map((pathData) => <path key={pathData} d={pathData} />);
  return {
    node: (
      <>
        {figureLines}
        <GannIconAnchors start={GANN_ICON_ANCHOR_START} end={GANN_ICON_ANCHOR_END} />
      </>
    ),
    ...LINE_ICON_FRAME,
  };
}

/** The rail glyph: the rays of a fan out of A, the diagonal among them, with both anchors marked. */
const GANN_FAN_ICON: ChartToolIconSpec = {
  node: (
    <>
      <path d="M4 19 L21 4" />
      <path d="M4 19 L21 9" />
      <path d="M4 19 L21 14" />
      <path d="M4 19 L21 19" />
      <path d="M4 19 L13 3" />
      <GannIconAnchors start={{ x: 4, y: 19 }} end={{ x: 14, y: 12 }} />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** The rows and the anchors a Gann fan declares, which its plugin and its drawing tool share. */
const GANN_FAN_RULES: GeometricToolSpec['rules'] = {
  inputs: GANN_FAN_INPUTS,
  styles: GANN_FAN_STYLES,
  points: pointsRuleOf(POINT_COUNT),
};

/** The geometric drawing spec of the fan: its rules, its paint, its hit test and one handle per anchor. */
const GANN_FAN_SPEC: GeometricToolSpec = {
  toolId: PLUGIN_ID,
  anchorKind: FIB_ANCHOR_KIND,
  pointCount: POINT_COUNT,
  rules: GANN_FAN_RULES,
  paint: paintGannFanTool,
  hitTest: hitGannFanTool,
  handlesFor: (context) => fibAnchorHandlesOf(context, POINT_COUNT),
};

/**
 * The rail group the Gann tools share: the one the Fibonacci tools sit in, in the section that follows
 * theirs, so one flyout lists the two families one after the other.
 */
export const GANN_RAIL_GROUP = { id: 'fibGann', label: 'Fibonacci and Gann tools', section: 'Gann' } as const;

/** The Gann fan tool: two anchors and nine rays out of A, one per ratio, with the bands between them. */
export const gannFanPlugin: ChartToolPlugin<'gannFan'> = {
  ...fibToolPluginOf({
    id: PLUGIN_ID,
    label: 'Gann fan',
    icon: GANN_FAN_ICON,
    inputs: GANN_FAN_INPUTS,
    styles: GANN_FAN_STYLES,
    points: GANN_FAN_RULES.points,
    toolClass: pointDrawingToolOf(GANN_FAN_SPEC),
  }),
  railGroup: GANN_RAIL_GROUP,
};
