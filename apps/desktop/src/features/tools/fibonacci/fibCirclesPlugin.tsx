import type { SettingInputDefinition } from '../../chart/engine/settings/settingInputs';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { fibCircleCurve, fibCircleLabelPoint } from './fibRingGeometry';
import { fibRingToolOf, type FibRingShape } from './fibRingToolFactory';
import { FibTrendGlyph } from './fibToolPlugin';

/**
 * The Fib circles tool: two anchors A and B, and eleven ellipses around the middle of the box they span, each
 * half as wide and half as tall as that box times its own coefficient, so level 1 just touches all four sides
 * of the box.
 */

/** The rail glyph: two Fibonacci ellipses inscribed in the box of the trend line's anchors. */
const FIB_CIRCLES_ICON: ChartToolIconSpec = {
  node: (
    <>
      <FibTrendGlyph />
      <path d="M16.8 12 A4.8 3.6 0 1 1 7.2 12 A4.8 3.6 0 1 1 16.8 12" />
      <path d="M20 12 A8 6 0 1 1 4 12 A8 6 0 1 1 20 12" />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** A circles tool's shape: the ellipse around the box's middle, labelled at its lowest point. */
const FIB_CIRCLES_SHAPE: FibRingShape = {
  curveOf: (anchors, coefficient) => fibCircleCurve(anchors.pointA, anchors.pointB, coefficient),
  labelPointOf: (curve) => fibCircleLabelPoint(curve),
};

/** A circles tool has no Inputs of its own: no Extend, Reverse or log switch. */
const FIB_CIRCLES_INPUTS: readonly SettingInputDefinition[] = [];

/** The Fib circles tool built from its declaration: its level styles, its Style tab and its plugin. */
const CIRCLES_TOOL = fibRingToolOf<'fibCircles'>({
  id: 'fibCircles',
  label: 'Fib circles',
  icon: FIB_CIRCLES_ICON,
  inputs: FIB_CIRCLES_INPUTS,
  shape: FIB_CIRCLES_SHAPE,
});

/** The level rows of a Fib circles tool, in the order its Style tab lists them. */
export const FIB_CIRCLES_LEVEL_STYLES = CIRCLES_TOOL.levelStyles;

/** The Style tab of a Fib circles tool: its trend line, its level rows, its bands and its labels. */
export const FIB_CIRCLES_STYLES = CIRCLES_TOOL.styles;

/** The Fib circles tool: eleven ellipses around the middle of the box A and B span. */
export const fibCirclesPlugin: ChartToolPlugin<'fibCircles'> = CIRCLES_TOOL.plugin;
