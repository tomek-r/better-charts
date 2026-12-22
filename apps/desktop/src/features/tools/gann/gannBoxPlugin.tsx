import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { timePriceOf, type GeometricAnchor } from '../geometry/anchorPoint';
import { nearSegment, pointInPolygon, type PaneSegment } from '../geometry/lineGeometry';
import { lineStyleDef, readLineStyle, type LineDrawStyle } from '../geometry/lineSettingsSchemas';
import {
  anchorDragHandle,
  handleOf,
  pointDrawingToolOf,
  type GeometricDrawingContext,
  type GeometricHandle,
  type GeometricToolSpec,
} from '../geometry/pointDrawingTool';
import {
  fibBoxAnchorsOf,
  fibBoxLevelStylesOf,
  fibBoxPaneOf,
  FIB_BOX_LABEL_STYLES,
  FIB_BOX_POINT_COUNT,
  nearFibBoxLines,
  paintFibBoxBands,
  paintFibBoxLabels,
  paintFibBoxLines,
  placedPriceLevelsOf,
  placedTimeLevelsOf,
  readFibBoxLabelSides,
  type FibBoxBand,
  type FibBoxLabelSwitches,
  type FibBoxLine,
  type FibBoxPlacedLevels,
  type PlacedPriceLevel,
  type PlacedTimeLevel,
} from '../fibonacci/fibBoxLevels';
import { fibFanBoxOf, type FibFanAnchorPoints, type FibFanBox, type FibFanOrder } from '../fibonacci/fibFanGeometry';
import { anchorPlacementsOf, completeAnchorsOf, FIB_ANCHOR_KIND, pointsRuleOf } from '../fibonacci/fibLevelToolFactory';
import {
  FIB_BACKGROUND_DEFAULTS,
  FIB_LEVEL_STROKE_STYLES,
  fibAllLevelsOf,
  readFibBackgroundOpacityPercent,
  readFibLevelSettings,
  type FibLevel,
  type FibLevelSettings,
} from '../fibonacci/fibLevels';
import { fibToolPluginOf } from '../fibonacci/fibToolPlugin';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { gannBoxAngles, gannBoxLevelLinesOf, gannBoxPriceBands, gannBoxTimeBands } from './gannBoxGeometry';
import { GANN_RAIL_GROUP, GannIconAnchors } from './gannFanPlugin';
import { gannBoxSnappedAnchor } from './gannProportions';

/**
 * The Gann box: two anchors A and B whose box is divided by seven price levels and seven time levels, each
 * shown level a line inside the box, the stretch between two neighbouring shown levels shaded by its own
 * background, the angle lines every level draws from the corners of the box and the coefficients written on
 * all four sides of it.
 */

/** The id the box registers under, which is also the tool id its drawing declares. */
const PLUGIN_ID = 'gannBox';

/** The input that counts every level from A instead of B. */
const REVERSE_INPUT_ID = 'reverse';

/** The stored ids the two level sets name their rows with. */
const PRICE_LEVEL_ID_PREFIX = 'priceLevel';
const TIME_LEVEL_ID_PREFIX = 'timeLevel';

/** The stored ids of the two backgrounds that shade the stretch between two neighbouring shown levels. */
const PRICE_BACKGROUND_ID = 'priceBackground';
const TIME_BACKGROUND_ID = 'timeBackground';

/** The angle row: the lines every level draws from the corners of the box, and the stroke they draw in. */
const ANGLES_ID = 'angles';
const ANGLE_COLOR = '#808080';

/** The thickness every line of the box draws in, in pane CSS px. */
const LINE_WIDTH = 2;

/** The seven price level rows of a Gann box, in the order its Style tab lists them. */
export const GANN_BOX_PRICE_LEVEL_STYLES = fibBoxLevelStylesOf(PRICE_LEVEL_ID_PREFIX, 'Price level');

/** The seven time level rows of a Gann box, in the order its Style tab lists them. */
export const GANN_BOX_TIME_LEVEL_STYLES = fibBoxLevelStylesOf(TIME_LEVEL_ID_PREFIX, 'Time level');

/** One background row: its own switch and the percent the stretch between two neighbouring levels shades at. */
function boxBackgroundStyle(id: string, title: string): SettingStyleDefinition {
  return { kind: 'opacity', id, title, defaults: { ...FIB_BACKGROUND_DEFAULTS } };
}

/** The two backgrounds of a box: the stretch between two neighbouring price levels and between two time ones. */
const GANN_BOX_BACKGROUND_STYLES: readonly SettingStyleDefinition[] = [
  boxBackgroundStyle(PRICE_BACKGROUND_ID, 'Price background'),
  boxBackgroundStyle(TIME_BACKGROUND_ID, 'Time background'),
];

/** The angle row: switched off until asked for, its lines two pixels solid in grey. */
const GANN_BOX_ANGLE_STYLE: SettingStyleDefinition = lineStyleDef(ANGLES_ID, 'Angles', {
  visible: false,
  color: ANGLE_COLOR,
  width: LINE_WIDTH,
  style: 'solid',
});

/** The Reverse input: off puts level 0 at A, on puts it at B instead. */
const GANN_BOX_INPUTS: readonly SettingInputDefinition[] = [
  { kind: 'bool', id: REVERSE_INPUT_ID, title: 'Reverse', defaultValue: false },
];

/** The Style tab of a box: both level sets, their shared stroke, both backgrounds, the angles and the labels. */
export const GANN_BOX_STYLES: readonly SettingStyleDefinition[] = [
  ...GANN_BOX_PRICE_LEVEL_STYLES,
  ...GANN_BOX_TIME_LEVEL_STYLES,
  ...FIB_LEVEL_STROKE_STYLES,
  ...GANN_BOX_BACKGROUND_STYLES,
  GANN_BOX_ANGLE_STYLE,
  ...FIB_BOX_LABEL_STYLES,
];

/** What a Gann box paints and hit-tests with, read from the drawing's stored values. */
export interface GannBoxSettings {
  readonly order: FibFanOrder;
  readonly priceLevels: readonly FibLevel[];
  readonly timeLevels: readonly FibLevel[];
  readonly anglePriceLevels: readonly FibLevel[];
  readonly angleTimeLevels: readonly FibLevel[];
  readonly stroke: FibLevelSettings['stroke'];
  readonly priceBackgroundOpacityPercent: number;
  readonly timeBackgroundOpacityPercent: number;
  readonly angleLines: LineDrawStyle;
  readonly labelSides: FibBoxLabelSwitches;
}

/**
 * The stored values of one Gann box as a paint and a hit test read them: the order its levels count in, the
 * shown price and time levels, the levels its angle lines run through whether they are shown or not, the
 * stroke its lines share, both backgrounds' strength, the angle row and the label switches.
 */
export function readGannBoxSettings(settings: SettingValues): GannBoxSettings {
  const price = readFibLevelSettings(settings, GANN_BOX_PRICE_LEVEL_STYLES);
  return {
    order: readOrder(settings),
    priceLevels: price.levels,
    timeLevels: readFibLevelSettings(settings, GANN_BOX_TIME_LEVEL_STYLES).levels,
    anglePriceLevels: fibAllLevelsOf(settings, GANN_BOX_PRICE_LEVEL_STYLES),
    angleTimeLevels: fibAllLevelsOf(settings, GANN_BOX_TIME_LEVEL_STYLES),
    stroke: price.stroke,
    priceBackgroundOpacityPercent: readFibBackgroundOpacityPercent(settings, PRICE_BACKGROUND_ID),
    timeBackgroundOpacityPercent: readFibBackgroundOpacityPercent(settings, TIME_BACKGROUND_ID),
    angleLines: readLineStyle(settings, ANGLES_ID),
    labelSides: readFibBoxLabelSides(settings),
  };
}

/** Whether the box counts its levels from B instead of A, which is where its level 0 stands until reversed. */
function readOrder(settings: SettingValues): FibFanOrder {
  return settings[REVERSE_INPUT_ID] === true ? 'forward' : 'reverse';
}

/** Everything one paint or hit test reads of a Gann box once the pane has placed its levels. */
interface GannBoxLayout extends FibBoxPlacedLevels {
  readonly anchors: FibFanAnchorPoints;
  readonly box: FibFanBox;
  readonly anglePriceLevels: readonly PlacedPriceLevel[];
  readonly angleTimeLevels: readonly PlacedTimeLevel[];
}

/** One box's anchors and levels as the pane places them, or null while the pane cannot place the anchors. */
function gannBoxLayoutOf(context: GeometricDrawingContext, settings: GannBoxSettings): GannBoxLayout | null {
  const pane = fibBoxPaneOf(context);
  const anchored = fibBoxAnchorsOf(context, pane, settings.order);
  if (anchored === null) {
    return null;
  }
  return {
    anchors: anchored.points,
    box: fibFanBoxOf(anchored.points),
    priceLevels: placedPriceLevelsOf(settings.priceLevels, anchored.priceSpan, pane.geometry),
    timeLevels: placedTimeLevelsOf(settings.timeLevels, anchored.barSpan, pane),
    anglePriceLevels: placedPriceLevelsOf(settings.anglePriceLevels, anchored.priceSpan, pane.geometry),
    angleTimeLevels: placedTimeLevelsOf(settings.angleTimeLevels, anchored.barSpan, pane),
  };
}

/** Paints one Gann box: both backgrounds, the lines of its shown levels, its angle lines and its labels. */
function paintGannBoxTool(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const settings = readGannBoxSettings(context.settings);
  const layout = gannBoxLayoutOf(context, settings);
  if (layout === null) {
    return;
  }
  paintFibBoxBands(target, gannBoxBandsOf(layout, settings));
  paintFibBoxLines(target, levelLinesOf(layout), settings.stroke);
  paintAngles(target, layout, settings);
  paintFibBoxLabels(target, layout, layout.anchors, settings.labelSides);
}

/** Both backgrounds' shaded stretches: the one between the price levels and the one between the time levels. */
function gannBoxBandsOf(layout: GannBoxLayout, settings: GannBoxSettings): FibBoxBand[] {
  return [
    ...gannBoxPriceBands(layout.anchors, layout.priceLevels, settings.priceBackgroundOpacityPercent),
    ...gannBoxTimeBands(layout.anchors, layout.timeLevels, settings.timeBackgroundOpacityPercent),
  ];
}

/** The lines of the box's shown levels: one across it per price level, one down it per time level. */
function levelLinesOf(layout: GannBoxLayout): FibBoxLine[] {
  return gannBoxLevelLinesOf(layout.anchors, layout.priceLevels, layout.timeLevels);
}

/** Paints the angle lines of every level, hidden ones too, in the one colour and stroke their row declares. */
function paintAngles(target: ChartDrawingPaintTarget, layout: GannBoxLayout, settings: GannBoxSettings): void {
  if (!settings.angleLines.visible) {
    return;
  }
  const lines = gannBoxAngleSegmentsOf(layout).map((segment) => ({ segment, color: settings.angleLines.color }));
  paintFibBoxLines(target, lines, settings.angleLines);
}

/** The angle lines of every level of the box, in the order the box's time and price levels are listed. */
function gannBoxAngleSegmentsOf(layout: GannBoxLayout): PaneSegment[] {
  return gannBoxAngles(layout.box, layout.anglePriceLevels, layout.angleTimeLevels);
}

/** Whether a pane point selects the box: on a level line, on an angle line while shown, or in a background. */
function hitGannBoxTool(x: number, y: number, context: GeometricDrawingContext): boolean {
  const settings = readGannBoxSettings(context.settings);
  const layout = gannBoxLayoutOf(context, settings);
  if (layout === null) {
    return false;
  }
  if (nearFibBoxLines(x, y, levelLinesOf(layout))) {
    return true;
  }
  if (hitAngles(x, y, layout, settings)) {
    return true;
  }
  return gannBoxBandsOf(layout, settings).some((band) => pointInPolygon(x, y, band.polygon));
}

/** Whether a pane point lies within the hit tolerance of an angle line, while the angle row is switched on. */
function hitAngles(x: number, y: number, layout: GannBoxLayout, settings: GannBoxSettings): boolean {
  if (!settings.angleLines.visible) {
    return false;
  }
  return gannBoxAngleSegmentsOf(layout).some((segment) => nearSegment(x, y, segment));
}

/** The stored ids of the four handles a selected box offers: its two anchors and the corners between them. */
const HANDLE_ANCHOR_A_ID = 'anchorA';
const HANDLE_ANCHOR_B_ID = 'anchorB';
const HANDLE_CORNER_A_TIME_B_PRICE_ID = 'cornerATimeBPrice';
const HANDLE_CORNER_B_TIME_A_PRICE_ID = 'cornerBTimeAPrice';

/** The four handles of a selected box: its two anchors and the two corners neither anchor sits on. */
function gannBoxHandlesOf(context: GeometricDrawingContext): GeometricHandle[] {
  const placed = completeAnchorsOf(anchorPlacementsOf(context, FIB_BOX_POINT_COUNT));
  if (placed === null) {
    return [];
  }
  const [anchorA, anchorB] = placed;
  const pointA = anchorA.point;
  const pointB = anchorB.point;
  return [
    withBoxShiftSnap(anchorDragHandle(HANDLE_ANCHOR_A_ID, 0, pointA), 0, 0),
    withBoxShiftSnap(anchorDragHandle(HANDLE_ANCHOR_B_ID, 1, pointB), 1, 1),
    withBoxShiftSnap(
      handleOf(HANDLE_CORNER_A_TIME_B_PRICE_ID, { x: pointA.x, y: pointB.y }, 'square', cornerDragOf(0, 1)),
      0,
      1,
    ),
    withBoxShiftSnap(
      handleOf(HANDLE_CORNER_B_TIME_A_PRICE_ID, { x: pointB.x, y: pointA.y }, 'square', cornerDragOf(1, 0)),
      1,
      0,
    ),
  ];
}

/** One box handle with its Shift rule: the pointer's anchor snapped against the corner the handle leaves. */
function withBoxShiftSnap(handle: GeometricHandle, timeIndex: number, priceIndex: number): GeometricHandle {
  return {
    ...handle,
    shiftDragTarget: (pointer, startAnchors, host) => {
      const corner = gannBoxFixedCorner(startAnchors, timeIndex, priceIndex);
      return corner === null ? null : gannBoxSnappedAnchor(pointer, corner, host);
    },
  };
}

/**
 * The corner a box handle snaps against: the time of the anchor that is not `timeIndex` and the price of the
 * anchor that is not `priceIndex`, which for an anchor's own handle is the other anchor. Null while the drag
 * holds no other anchor to stand against.
 */
function gannBoxFixedCorner(
  startAnchors: readonly GeometricAnchor[],
  timeIndex: number,
  priceIndex: number,
): GeometricAnchor | null {
  const timed = anchorOtherThan(startAnchors, timeIndex);
  const priced = anchorOtherThan(startAnchors, priceIndex);
  if (timed === null || priced === null) {
    return null;
  }
  const timedAnchor = timePriceOf(timed);
  const pricedAnchor = timePriceOf(priced);
  if (timedAnchor === undefined || pricedAnchor === undefined) {
    return null;
  }
  return { timeMs: timedAnchor.timeMs, price: pricedAnchor.price };
}

/** The anchor of a drag's anchors that is not at `index`, or null while the drag holds no other. */
function anchorOtherThan(startAnchors: readonly GeometricAnchor[], index: number): GeometricAnchor | null {
  return startAnchors.find((_, position) => position !== index) ?? null;
}

/** The drag of a corner handle: the anchor at `timeIndex` moves its time, the one at `priceIndex` its price. */
function cornerDragOf(timeIndex: number, priceIndex: number): GeometricHandle['onDrag'] {
  return (startAnchors, target) => cornerDragAnchorsOf(startAnchors, target, timeIndex, priceIndex);
}

/** The anchors of one corner drag: one takes the pointer's time and the other its price, the rest stays put. */
function cornerDragAnchorsOf(
  startAnchors: readonly GeometricAnchor[],
  target: GeometricAnchor,
  timeIndex: number,
  priceIndex: number,
): GeometricAnchor[] {
  const pointer = timePriceOf(target);
  const timed = timePriceOf(startAnchors[timeIndex]);
  const priced = timePriceOf(startAnchors[priceIndex]);
  if (pointer === undefined || timed === undefined || priced === undefined) {
    return [...startAnchors];
  }
  return startAnchors.map((anchor, index) => {
    if (index === timeIndex) {
      return { timeMs: pointer.timeMs, price: timed.price };
    }
    if (index === priceIndex) {
      return { timeMs: priced.timeMs, price: pointer.price };
    }
    return anchor;
  });
}

/**
 * The box's Shift rule while it is placed: the anchor a press adds snaps against the anchor placed first. The
 * first press stands alone, so it has no corner to snap against and keeps its own anchor.
 */
const shiftGannBoxPlacementAnchor: NonNullable<GeometricToolSpec['shiftPlacementAnchor']> = (
  anchor,
  placedAnchors,
  host,
) => {
  const corner = placedAnchors[0];
  return corner === undefined ? null : gannBoxSnappedAnchor(anchor, corner, host);
};

/** The rail glyph: the box of two anchors with a level line each way and the diagonal between its corners. */
const GANN_BOX_ICON: ChartToolIconSpec = {
  node: (
    <>
      <path d="M4 4 L21 4 L21 21 L4 21 Z" />
      <path d="M4 12 L21 12" />
      <path d="M12 4 L12 21" />
      <path d="M4 21 L21 4" />
      <GannIconAnchors start={{ x: 4, y: 21 }} end={{ x: 21, y: 4 }} />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** The geometric drawing spec of the box: its rules, paint, hit test, Shift placement rule and handles. */
const GANN_BOX_SPEC: GeometricToolSpec = {
  toolId: PLUGIN_ID,
  anchorKind: FIB_ANCHOR_KIND,
  pointCount: FIB_BOX_POINT_COUNT,
  rules: {
    inputs: GANN_BOX_INPUTS,
    styles: GANN_BOX_STYLES,
    points: pointsRuleOf(FIB_BOX_POINT_COUNT),
  },
  paint: paintGannBoxTool,
  hitTest: hitGannBoxTool,
  shiftPlacementAnchor: shiftGannBoxPlacementAnchor,
  handlesFor: gannBoxHandlesOf,
};

/** The Gann box tool: two anchors and the box between them, divided by price levels and time levels. */
export const gannBoxPlugin: ChartToolPlugin<'gannBox'> = {
  ...fibToolPluginOf({
    id: PLUGIN_ID,
    label: 'Gann box',
    icon: GANN_BOX_ICON,
    inputs: GANN_BOX_INPUTS,
    styles: GANN_BOX_STYLES,
    points: pointsRuleOf(FIB_BOX_POINT_COUNT),
    toolClass: pointDrawingToolOf(GANN_BOX_SPEC),
    keepStrokeOf: [ANGLES_ID],
  }),
  railGroup: GANN_RAIL_GROUP,
};
