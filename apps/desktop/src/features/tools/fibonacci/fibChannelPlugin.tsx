import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { everyLineSettingsOf } from '../geometry/everyLineSettings';
import { clipLineToRect, type PanePoint, type PaneSegment, type PaneSize } from '../geometry/lineGeometry';
import { extendInputs } from '../geometry/lineSettingsSchemas';
import { pointDrawingToolOf, type GeometricDrawingContext, type GeometricToolSpec } from '../geometry/pointDrawingTool';
import { priceDigitsOf } from '../geometry/priceDigits';
import { EXTEND_LEFT_INPUT_ID, EXTEND_RIGHT_INPUT_ID, LINE_ICON_FRAME, readSwitch } from '../lines/lineSettings';
import {
  nearFibLevelSegments,
  paintFibLevelSegment,
  paintFibLevelSegments,
  type FibBandColorSide,
  type FibSegmentsOptions,
  type PaneFibSegmentLevel,
} from './fibLevelSegments';
import {
  anchorPlacementsOf,
  completeAnchorsOf,
  FIB_ANCHOR_KIND,
  FIB_RAIL_GROUP,
  fibAnchorHandlesOf,
  pointsRuleOf,
  type FibAnchor,
} from './fibLevelToolFactory';
import {
  FIB_COLOR_STYLES,
  FIB_LABEL_STYLES,
  FIB_LEVEL_STROKE_STYLES,
  FIB_LEVEL_STYLES,
  readFibLevelSettings,
  type FibLevel,
  type FibLevelSettings,
} from './fibLevels';

/**
 * The Fib channel tool: three anchors A, B and C, the base line A-B and a level at every shown ratio of the
 * channel the points span, each level the base line moved by that ratio of C minus A. There is no trend
 * line: the levels are the whole drawing.
 */

/** How many anchors one channel is placed from, and how many handles it then offers. */
const POINT_COUNT = 3;

/** The radius of the circle that marks each anchor of the rail glyph's levels, in glyph px. */
const CHANNEL_ICON_ANCHOR_RADIUS = 1.8;

/** The rail glyph: three parallel levels through a base line A-B and the offset anchor C on the far one. */
const FIB_CHANNEL_ICON: ChartToolIconSpec = {
  node: (
    <>
      <path d="M4 19 L20 11" />
      <path d="M4 14 L20 6" />
      <path d="M4 9 L20 1" />
      <circle cx="4" cy="19" r={CHANNEL_ICON_ANCHOR_RADIUS} />
      <circle cx="20" cy="11" r={CHANNEL_ICON_ANCHOR_RADIUS} />
      <circle cx="4" cy="9" r={CHANNEL_ICON_ANCHOR_RADIUS} />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** The pane's left and top edges, in pane CSS px, which an extended vertical level reaches. */
const PANE_LEFT_EDGE_X = 0;
const PANE_TOP_EDGE_Y = 0;

/** The band between neighbouring channel levels takes the lower ratio's colour. */
const CHANNEL_BAND_COLOR_SIDE: FibBandColorSide = 'lower';

/** The ratio of the level a channel previews along its base line while C is still missing. */
const PREVIEW_LEVEL_VALUE = 0;

/** The first level row holds ratio 0, whose declared colour the preview keeps while that row is hidden. */
const BASE_LEVEL_STYLE = FIB_LEVEL_STYLES[0];

/** The Inputs tab: how far the levels reach; no Reverse or log switch, as a channel has neither. */
const CHANNEL_INPUTS: readonly SettingInputDefinition[] = extendInputs();

/** The Style tab: the levels, their stroke, their colours and their labels, with no trend line row. */
const CHANNEL_STYLES: readonly SettingStyleDefinition[] = [
  ...FIB_LEVEL_STYLES,
  ...FIB_LEVEL_STROKE_STYLES,
  ...FIB_COLOR_STYLES,
  ...FIB_LABEL_STYLES,
];

/** The switches the Inputs tab stores, read into what a paint and a hit test ask for. */
interface ChannelInputs {
  readonly extendLeft: boolean;
  readonly extendRight: boolean;
}

/** The pane segment of one channel level: the base line A-B moved by the ratio of C minus A. */
export function channelLevelSegment(value: number, a: PanePoint, b: PanePoint, c: PanePoint): PaneSegment {
  const shiftX = value * (c.x - a.x);
  const shiftY = value * (c.y - a.y);
  return { x1: a.x + shiftX, y1: a.y + shiftY, x2: b.x + shiftX, y2: b.y + shiftY };
}

/** The Fib channel tool: one level at every shown ratio of the channel A, B and C span. */
export const fibChannelPlugin: ChartToolPlugin<'fibChannel'> = {
  id: 'fibChannel',
  label: 'Fib channel',
  icon: FIB_CHANNEL_ICON,
  railGroup: FIB_RAIL_GROUP,
  cursor: 'crosshair',
  placesDrawings: true,
  inputs: CHANNEL_INPUTS,
  styles: CHANNEL_STYLES,
  points: pointsRuleOf(POINT_COUNT),
  toolClass: pointDrawingToolOf(channelToolSpec()),
  toolbarStyle: { everyLine: everyLineSettingsOf(CHANNEL_STYLES) },
};

/** The geometric drawing spec of the channel: its rules, its paint, its hit test and its three handles. */
function channelToolSpec(): GeometricToolSpec {
  return {
    toolId: 'fibChannel',
    pointCount: POINT_COUNT,
    anchorKind: FIB_ANCHOR_KIND,
    rules: { inputs: CHANNEL_INPUTS, styles: CHANNEL_STYLES, points: pointsRuleOf(POINT_COUNT) },
    paint: paintFibChannel,
    hitTest: hitFibChannel,
    handlesFor: (context) => fibAnchorHandlesOf(context, POINT_COUNT),
  };
}

/** Paints one channel: its levels once all three anchors stand, or the A-B preview until C is placed. */
function paintFibChannel(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const settings = readFibLevelSettings(context.settings);
  const anchors = anchorPlacementsOf(context, POINT_COUNT);
  const complete = completeAnchorsOf(anchors);
  if (complete === null) {
    paintChannelPreview(target, anchors, settings);
    return;
  }
  const inputs = channelInputsOf(context.settings);
  const options = channelOptionsOf(inputs, settings, priceDigitsOf(context.host));
  paintFibLevelSegments(target, channelLevelsOf(context, complete, settings, inputs), options);
}

/** Whether a pane point selects the channel: on a level line or inside a shaded band. */
function hitFibChannel(x: number, y: number, context: GeometricDrawingContext): boolean {
  const anchors = completeAnchorsOf(anchorPlacementsOf(context, POINT_COUNT));
  if (anchors === null) {
    return false;
  }
  const settings = readFibLevelSettings(context.settings);
  const inputs = channelInputsOf(context.settings);
  const options = channelOptionsOf(inputs, settings, priceDigitsOf(context.host));
  return nearFibLevelSegments(x, y, channelLevelsOf(context, anchors, settings, inputs), options);
}

/** The preview drawn from the first two anchors: the base line A-B in the level stroke and level 0's colour. */
function paintChannelPreview(
  target: ChartDrawingPaintTarget,
  anchors: readonly (FibAnchor | null)[],
  settings: FibLevelSettings,
): void {
  const [anchorA, anchorB] = anchors;
  if (anchorA === null || anchorB === null) {
    return;
  }
  const segment: PaneSegment = {
    x1: anchorA.point.x,
    y1: anchorA.point.y,
    x2: anchorB.point.x,
    y2: anchorB.point.y,
  };
  paintFibLevelSegment(target, segment, levelZeroColorOf(settings.levels), settings.stroke);
}

/** The colour the preview takes: level 0's shown colour, or its declared one while that row is hidden. */
function levelZeroColorOf(levels: readonly FibLevel[]): string {
  const zeroLevel = levels.find((level) => level.value === PREVIEW_LEVEL_VALUE);
  return zeroLevel === undefined ? BASE_LEVEL_STYLE.defaults.color : zeroLevel.color;
}

/** Every level the Style tab shows, cut to the pane and labelled with the price at its end next to A. */
function channelLevelsOf(
  context: GeometricDrawingContext,
  anchors: readonly FibAnchor[],
  settings: FibLevelSettings,
  inputs: ChannelInputs,
): PaneFibSegmentLevel[] {
  const [anchorA, anchorB, anchorC] = anchors;
  const pane = context.host.geometry.viewport().chartRect;
  const levels: PaneFibSegmentLevel[] = [];
  for (const level of settings.levels) {
    const base = channelLevelSegment(level.value, anchorA.point, anchorB.point, anchorC.point);
    const segment = paneSegmentOf(base, pane, inputs);
    if (segment === null) {
      continue;
    }
    levels.push({
      id: level.id,
      value: level.value,
      color: level.color,
      price: context.host.geometry.yToPrice(base.y1),
      segment,
    });
  }
  return levels;
}

/** One level's line carried along its own slope to the pane: clipped to it, or out to its edge where extended. */
function paneSegmentOf(base: PaneSegment, pane: PaneSize, inputs: ChannelInputs): PaneSegment | null {
  if (base.x1 === base.x2) {
    return verticalPaneSegmentOf(base, pane, inputs);
  }
  return clipLineToRect(base.x1, base.y1, base.x2, base.y2, pane, inputs.extendLeft, inputs.extendRight);
}

/**
 * The pane part of a vertical level: a vertical base line cannot be extended sideways, so Extend left
 * carries it straight up to the pane's top edge and Extend right straight down to its bottom edge.
 */
function verticalPaneSegmentOf(base: PaneSegment, pane: PaneSize, inputs: ChannelInputs): PaneSegment | null {
  const x = base.x1;
  if (
    ![x, base.y1, base.y2, pane.width, pane.height].every(Number.isFinite) ||
    x < PANE_LEFT_EDGE_X ||
    x > pane.width
  ) {
    return null;
  }
  const top = Math.max(PANE_TOP_EDGE_Y, inputs.extendLeft ? PANE_TOP_EDGE_Y : Math.min(base.y1, base.y2));
  const bottom = Math.min(pane.height, inputs.extendRight ? pane.height : Math.max(base.y1, base.y2));
  if (!Number.isFinite(top) || !Number.isFinite(bottom) || top > bottom) {
    return null;
  }
  return { x1: x, y1: top, x2: x, y2: bottom };
}

/** The level painter's options for one channel: its stroke, bands, labels and the band's colour side. */
function channelOptionsOf(
  inputs: ChannelInputs,
  settings: FibLevelSettings,
  digits: number | undefined,
): FibSegmentsOptions {
  return {
    stroke: settings.stroke,
    bandOpacityPercent: settings.bandOpacityPercent,
    labels: settings.labels,
    digits,
    bandColorSide: CHANNEL_BAND_COLOR_SIDE,
    extendLeft: inputs.extendLeft,
    extendRight: inputs.extendRight,
  };
}

/** The Inputs tab's switches as a paint and a hit test read them. */
function channelInputsOf(settings: SettingValues): ChannelInputs {
  return {
    extendLeft: readSwitch(settings, EXTEND_LEFT_INPUT_ID),
    extendRight: readSwitch(settings, EXTEND_RIGHT_INPUT_ID),
  };
}
