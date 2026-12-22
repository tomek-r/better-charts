import {
  settingInput,
  type SettingInputDefinition,
  type SettingValues,
} from '../../chart/engine/settings/settingInputs';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import type { PanePoint } from '../geometry/lineGeometry';
import { LINE_ICON_FRAME, readSwitch } from '../lines/lineSettings';
import { fibArcCurve, fibArcLabelPoint, fibArcSide, type FibRingReach, type PaneFibRingCurve } from './fibRingGeometry';
import { fibRingToolOf, type FibRingAnchors, type FibRingShape } from './fibRingToolFactory';

/**
 * The Fib speed resistance arcs tool: two anchors A and B, and eleven circles around A whose radii are the
 * pane distance from A to B times their own coefficients, each drawn as the half on B's side of A's row — or
 * as the whole circle while the Full circles switch is on.
 */

/** The input that draws whole circles around A instead of the half its box faces. */
const FULL_CIRCLES_ID = 'fullCircles';

/** The Full circles switch: off, an arc draws the half of each circle its box faces. */
const FIB_ARCS_INPUTS: readonly SettingInputDefinition[] = [
  settingInput('bool', FULL_CIRCLES_ID, 'Full circles', false),
];

/** The radius of the circle that marks each anchor of the rail glyph's trend line, in glyph px. */
const ICON_ANCHOR_RADIUS = 1.8;

/** The rail glyph: two arcs around the first anchor and the trend line that measures them. */
const FIB_ARCS_ICON: ChartToolIconSpec = {
  node: (
    <>
      <path d="M11 19 L21 10" />
      <path d="M16 19 A5 5 0 0 0 6 19" />
      <path d="M20 19 A9 9 0 0 0 2 19" />
      <circle cx="11" cy="19" r={ICON_ANCHOR_RADIUS} />
      <circle cx="21" cy="10" r={ICON_ANCHOR_RADIUS} />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** One arc level's curve: the circle around A, whole while the Full circles switch is on. */
function arcCurveOf(anchors: FibRingAnchors, coefficient: number, settings: SettingValues): PaneFibRingCurve {
  return fibArcCurve(anchors.pointA, anchors.pointB, coefficient, arcReachOf(settings));
}

/** How much of each circle one arc drawing draws: the half its box faces, or the whole circle. */
function arcReachOf(settings: SettingValues): FibRingReach {
  return readSwitch(settings, FULL_CIRCLES_ID) ? 'full' : 'half';
}

/** Where one arc level's label starts: straight above or below A, on the side the box faces. */
function arcLabelPointOf(curve: PaneFibRingCurve, anchors: FibRingAnchors): PanePoint {
  return fibArcLabelPoint(curve, fibArcSide(anchors.pointA, anchors.pointB));
}

/** An arc tool's shape: the circle around A, labelled straight above or below it on the box's side. */
const FIB_ARCS_SHAPE: FibRingShape = {
  curveOf: arcCurveOf,
  labelPointOf: arcLabelPointOf,
};

/** The Fib speed resistance arcs tool built from its declaration: its rows, its Style tab and its plugin. */
const ARCS_TOOL = fibRingToolOf<'fibSpeedResistanceArcs'>({
  id: 'fibSpeedResistanceArcs',
  label: 'Fib speed resistance arcs',
  icon: FIB_ARCS_ICON,
  inputs: FIB_ARCS_INPUTS,
  shape: FIB_ARCS_SHAPE,
});

/** The level rows of a Fib speed resistance arcs tool, in the order its Style tab lists them. */
export const FIB_ARCS_LEVEL_STYLES = ARCS_TOOL.levelStyles;

/** The Style tab of a Fib speed resistance arcs tool: its trend line, its level rows, its bands and its labels. */
export const FIB_ARCS_STYLES = ARCS_TOOL.styles;

/** The Fib speed resistance arcs tool: eleven circles around A, drawn on the side its box faces. */
export const fibSpeedResistanceArcsPlugin: ChartToolPlugin<'fibSpeedResistanceArcs'> = ARCS_TOOL.plugin;
