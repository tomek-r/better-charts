import type { ReactElement } from 'react';
import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition, SettingStyleLevel } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin, EveryLineTargets } from '../chartToolPlugin';
import { everyLineSettingsOf } from '../geometry/everyLineSettings';
import { nearSegment, type PanePoint, type PaneSize } from '../geometry/lineGeometry';
import { readLineStyle, type LineDrawStyle } from '../geometry/lineSettingsSchemas';
import type { GeometricDrawingContext } from '../geometry/pointDrawingTool';
import { clipRayToRect, type FibFanRay } from './fibFanGeometry';
import { paintFibLevelSegment } from './fibLevelSegments';
import {
  completeAnchorsOf,
  FIB_RAIL_GROUP,
  nearFibTrendSegments,
  type FibAnchor,
  type FibAnchorPair,
} from './fibLevelToolFactory';
import { readFibLevelSettings, type FibLevel, type FibLevelSettings } from './fibLevels';

/**
 * What the Fibonacci tools share of their plugin: a tool declares its identity, the rows its Inputs and
 * Style tabs list and the tool class that draws its drawings, and gets the rail group, the cursor and the
 * placement every one of them shares. The level a row draws with the stroke that row declares, and the
 * trend line glyph the rail glyphs share, live here too, so no tool spells either of them out again. So do
 * the trend line test a hit test starts with, the pane a drawing paints on, the anchors it is measured from
 * and the rays a fan clips to that pane.
 */

/** The radius of the circle that marks each anchor of a rail glyph's trend line, in glyph px. */
const GLYPH_ANCHOR_RADIUS = 1.8;

/** One shown level with the stroke its own row declares: its row's id, ratio, colour and stroke. */
export interface FibStrokedLevel {
  /** The id of the row the level comes from, which names the settings row it draws with. */
  readonly id: string;
  readonly value: number;
  readonly color: string;
  readonly stroke: FibLevelSettings['stroke'];
}

/** What one Fibonacci tool declares of its plugin: its identity, its rows and the tool class that draws it. */
export interface FibToolPluginDeclaration<T extends string = string> {
  readonly id: T;
  readonly label: string;
  readonly icon: ChartToolIconSpec;
  /** The Inputs tab's rows, empty for a tool with no switch of its own. */
  readonly inputs: readonly SettingInputDefinition[];
  readonly styles: readonly SettingStyleDefinition[];
  readonly points: ChartToolPlugin<T>['points'];
  readonly toolClass: ChartToolPlugin<T>['toolClass'];
  /** The rows whose own width and dash stay out of the every-line lists, such as a grid or angle row. */
  readonly keepStrokeOf?: readonly string[];
}

/**
 * The plugin of one Fibonacci tool: its rail group, its rows, the every-line style its line toolbar buttons
 * edit and the tool class that draws its drawings.
 */
export function fibToolPluginOf<T extends string>(declaration: FibToolPluginDeclaration<T>): ChartToolPlugin<T> {
  return {
    id: declaration.id,
    label: declaration.label,
    icon: declaration.icon,
    railGroup: FIB_RAIL_GROUP,
    cursor: 'crosshair',
    placesDrawings: true,
    inputs: declaration.inputs,
    styles: declaration.styles,
    points: declaration.points,
    toolClass: declaration.toolClass,
    toolbarStyle: { everyLine: everyLineOf(declaration) },
  };
}

/** The colour, width and dash lists of one tool's every-line toolbar buttons, read from its styles. */
function everyLineOf<T extends string>(declaration: FibToolPluginDeclaration<T>): EveryLineTargets {
  const { keepStrokeOf } = declaration;
  return everyLineSettingsOf(declaration.styles, keepStrokeOf === undefined ? undefined : { keepStrokeOf });
}

/** One shown level with the thickness and the dash pattern its own row declares, read from the record. */
export function fibStrokedLevelOf(level: FibLevel, settings: SettingValues): FibStrokedLevel {
  const row = readLineStyle(settings, level.id);
  return { id: level.id, value: level.value, color: level.color, stroke: { width: row.width, style: row.style } };
}

/** The stroke one shown level draws in: its own colour, in the thickness and dash pattern its row declares. */
export function fibStrokedLevelStyle(level: Pick<FibStrokedLevel, 'color' | 'stroke'>): LineDrawStyle {
  return { visible: true, color: level.color, width: level.stroke.width, style: level.stroke.style };
}

/** What a tool whose levels each carry a stroke of their own paints and hit-tests with, from its record. */
export interface FibStrokedLevelSettings {
  readonly trendLine: LineDrawStyle;
  readonly levels: readonly FibStrokedLevel[];
  readonly bandOpacityPercent: number;
  readonly labels: FibLevelSettings['labels'];
}

/**
 * The stored style values of one drawing whose levels each carry a stroke of their own: its trend line,
 * the levels its rows show with the stroke each declares, the band's strength and its labels.
 */
export function fibStrokedLevelSettingsOf(
  settings: SettingValues,
  levelStyles: readonly SettingStyleLevel[],
): FibStrokedLevelSettings {
  const shared = readFibLevelSettings(settings, levelStyles);
  return {
    trendLine: shared.trendLine,
    levels: shared.levels.map((level) => fibStrokedLevelOf(level, settings)),
    bandOpacityPercent: shared.bandOpacityPercent,
    labels: shared.labels,
  };
}

/** The two anchors of one drawing on the pane, in pane CSS px, which is what its geometry is measured from. */
export interface FibAnchorPoints {
  readonly pointA: PanePoint;
  readonly pointB: PanePoint;
}

/** The two anchors of one drawing, or null while either of them is still missing or off the pane. */
export function fibAnchorPointsOf(anchors: readonly (FibAnchor | null)[]): FibAnchorPoints | null {
  const placed = completeAnchorsOf(anchors);
  if (placed === null) {
    return null;
  }
  const [anchorA, anchorB] = placed;
  return { pointA: anchorA.point, pointB: anchorB.point };
}

/**
 * Whether a press selects a drawing on its trend line, which every Fibonacci tool tests before the levels it
 * draws: a hidden trend line paints nothing, so a press where it would be falls through to those levels.
 */
export function nearFibTrendLine(
  x: number,
  y: number,
  anchors: readonly (FibAnchor | null)[],
  trendSegments: readonly FibAnchorPair[],
  trendLine: LineDrawStyle,
): boolean {
  return trendLine.visible && nearFibTrendSegments(x, y, anchors, trendSegments);
}

/** The pane a Fibonacci drawing paints and hit-tests on, in CSS px: how far its lines reach from their anchors. */
export function fibPaneSizeOf(context: GeometricDrawingContext): PaneSize {
  const chartRect = context.host.geometry.viewport().chartRect;
  return { width: chartRect.width, height: chartRect.height };
}

/** One ray of a fan with the stroke it paints and hit-tests in: the thickness and dash pattern of its row. */
export interface FibFanRayStroke extends FibFanRay {
  readonly stroke: FibLevelSettings['stroke'];
}

/** Rays in the one stroke a whole set of them shares: how a tool whose rows stroke alike hands its rays on. */
export function fibFanRaysInStroke(rays: readonly FibFanRay[], stroke: FibLevelSettings['stroke']): FibFanRayStroke[] {
  return rays.map((ray) => ({ ...ray, stroke }));
}

/** Strokes every ray's stretch inside the pane in that ray's own colour and stroke. */
export function paintFibFanRays(
  target: ChartDrawingPaintTarget,
  rays: readonly FibFanRayStroke[],
  pane: PaneSize,
): void {
  for (const ray of rays) {
    const segment = clipRayToRect(ray.origin, ray.through, pane);
    if (segment !== null) {
      paintFibLevelSegment(target, segment, ray.color, ray.stroke);
    }
  }
}

/** Whether a pane point lies within the hit tolerance of any ray's stretch inside the pane. */
export function nearFibFanRays(x: number, y: number, rays: readonly FibFanRayStroke[], pane: PaneSize): boolean {
  return rays.some((ray) => {
    const segment = clipRayToRect(ray.origin, ray.through, pane);
    return segment !== null && nearSegment(x, y, segment);
  });
}

/**
 * The trend line of a rail glyph: the line from anchor A at (4, 18) to anchor B at (20, 6), with the
 * circle that marks each of those two anchors drawn over it.
 */
export function FibTrendGlyph(): ReactElement {
  return (
    <>
      <path d="M4 18 L20 6" />
      <circle cx="4" cy="18" r={GLYPH_ANCHOR_RADIUS} />
      <circle cx="20" cy="6" r={GLYPH_ANCHOR_RADIUS} />
    </>
  );
}
