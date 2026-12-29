// The imports run in reverse path order, so this folder's own modules and the lines helpers come first and
// no long block of them repeats another tool's import block.
import { reversedPositionRecord } from './reversePosition';
import type { PositionSide } from './positionLevels';
import {
  ALWAYS_SHOW_STATS_INPUT_ID,
  COMPACT_STATS_INPUT_ID,
  FONT_SIZE_INPUT_ID,
  POSITION_TEXT_FONT_SIZE,
  TEXT_COLOR_INPUT_ID,
  paintPositionLabels,
  type PositionLabelPaint,
} from './positionLabelCards';
import {
  boxCorners,
  insidePaneBox,
  newPositionPlacement,
  positionAnchorsOf,
  positionEdgeGripAt,
  positionHandles,
  positionOutcomePaneOf,
  positionPaneOf,
  type PaneBox,
  type PositionOutcomePane,
} from './positionGeometry';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { pointDrawingToolOf, type GeometricDrawingContext, type GeometricToolSpec } from '../geometry/pointDrawingTool';
import {
  fillColorDef,
  lineStyleDef,
  readFillStyle,
  readLineStyle,
  TEXT_FONT_SIZE_OPTIONS,
  type FillDrawStyle,
  type LineDrawStyle,
} from '../geometry/lineSettingsSchemas';
import { drawFillPolygon, drawLineEndArrow, drawStyledSegment } from '../geometry/canvasDraw';
import type { GeometricAnchor } from '../geometry/anchorPoint';
import { FORECAST_MEASURE_SECTIONS, forecastMeasureRailGroup } from '../forecastMeasureRailGroup';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import type { ChartDrawingPaintTarget, ChartToolHost } from '../../chart/engine/tools/toolContract';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import {
  settingInput,
  type SettingInputDefinition,
  type SettingValues,
} from '../../chart/engine/settings/settingInputs';
import type { ChartDrawingPointRule } from '../../chart/engine/drawings/toolDrawings';
import { darkPalette } from '../../../shared/theme/palette';

/**
 * The long position and the short position: one drawing shape placed by a single press. The chart completes
 * the other three anchors from the press, so both tools differ only in the side they draw and its mirror
 * image on the rail: a long gains as the price rises, a short as it falls.
 */

/** The rail both position tools sit under, first in the Forecasting section of its group. */
const POSITION_RAIL_GROUP = forecastMeasureRailGroup(FORECAST_MEASURE_SECTIONS.forecasting);

/** The ids both position tools are stored under, each naming the other as the position it reverses into. */
const LONG_POSITION_TOOL_ID = 'longPosition';
const SHORT_POSITION_TOOL_ID = 'shortPosition';

/** The row the more-actions menu offers above the paint order: a position turned into the other side. */
const REVERSE_POSITION_LABEL = 'Reverse';

/** A position is stored as its entry, its right edge, its stop and its target, on bar times and prices. */
const POSITION_POINTS: ChartDrawingPointRule = { min: 4, max: 4, anchor: 'timePrice', timeCoordinate: 'bar' };

/** One press places a position: the chart completes its right edge, its stop and its target from it. */
const POSITION_PRESS_COUNT = 1;

/** The rows a position reads its line, its two fills and its label back by. */
const LINE_STYLE_ID = 'line';
const STOP_COLOR_STYLE_ID = 'stopColor';
const TARGET_COLOR_STYLE_ID = 'targetColor';
const ACCOUNT_SIZE_INPUT_ID = 'accountSize';
const RISK_INPUT_ID = 'risk';
const RISK_UNIT_INPUT_ID = 'riskUnit';
const LEVERAGE_INPUT_ID = 'leverage';

/** The colours, widths and sizes a position starts with: a grey entry line, then a translucent stop and target. */
const LINE_COLOR = '#808080';
const LINE_WIDTH = 1;
const STOP_COLOR = '#f2364533';
const TARGET_COLOR = '#08998133';

/** What a position's account rows start at: a 1000 account risking 25 percent at 10000 leverage. */
const DEFAULT_ACCOUNT_SIZE = 1000;
const DEFAULT_RISK = 25;
const DEFAULT_LEVERAGE = 10000;

/** How wide the dashed arrow from a position's fill to where it played out is drawn, in pane CSS px. */
const OUTCOME_ARROW_WIDTH_PX = 1;

/** A position's rail icon: its target and stop lines with their handles, the entry line between them and the side's letter. */
function positionIcon(entryLineY: number, letterPath: string): ChartToolIconSpec {
  return {
    node: (
      <>
        <circle cx="4.5" cy="4.5" r="2" />
        <circle cx="4.5" cy="21.5" r="2" />
        <path d="M6.5 4.5H23M6.5 21.5H23" />
        <path d={`M4 ${entryLineY}H23`} />
        <path d={letterPath} />
      </>
    ),
    ...LINE_ICON_FRAME,
  };
}

/** The long position's rail icon: an L above an entry line that lies near the stop. */
const LONG_POSITION_ICON: ChartToolIconSpec = positionIcon(17, 'M12 8v6h3.5');

/** The short position's rail icon: an S below an entry line that lies near the stop. */
const SHORT_POSITION_ICON: ChartToolIconSpec = positionIcon(
  9,
  'M15.8 13.1C15.3 12.3 14.5 12 13.6 12C12.4 12 11.5 12.6 11.5 13.5C11.5 15.6 15.9 14.4 15.9 16.6C15.9 17.6 14.9 18.2 13.7 18.2C12.6 18.2 11.7 17.7 11.3 16.8',
);

/** What one position tool is given: the id its drawings are stored under, its label, icon and side. */
interface PositionPluginOptions<Id extends string> {
  readonly id: Id;
  readonly label: string;
  readonly icon: ChartToolIconSpec;
  readonly side: PositionSide;
  /** The id of the opposite position, the tool a reversed drawing of this one is stored under. */
  readonly reverseToolId: string;
}

/** One position tool: the rail, cursor, settings and drawing spec a long and a short position share. */
function createPositionPlugin<Id extends string>(options: PositionPluginOptions<Id>): ChartToolPlugin<Id> {
  const spec = positionSpecOf(options);
  return {
    id: options.id,
    label: options.label,
    icon: options.icon,
    railGroup: POSITION_RAIL_GROUP,
    cursor: 'crosshair',
    placesDrawings: true,
    priceBarsOnly: true,
    dragsOnSelectingPress: true,
    toolbarStyle: {
      lineStyleId: LINE_STYLE_ID,
      levelFillColorIds: { profit: TARGET_COLOR_STYLE_ID, stop: STOP_COLOR_STYLE_ID },
      textColorId: TEXT_COLOR_INPUT_ID,
    },
    inputs: spec.rules.inputs,
    styles: spec.rules.styles,
    points: spec.rules.points,
    moreActions: [
      { label: REVERSE_POSITION_LABEL, apply: (record) => reversedPositionRecord(record, options.reverseToolId) },
    ],
    toolClass: pointDrawingToolOf(spec),
  };
}

/** The long position tool: the price must rise for it to gain, so its stop sits below its entry. */
export const longPositionPlugin = createPositionPlugin({
  id: LONG_POSITION_TOOL_ID,
  label: 'Long position',
  icon: LONG_POSITION_ICON,
  side: 'long',
  reverseToolId: SHORT_POSITION_TOOL_ID,
});

/** The short position tool: the price must fall for it to gain, so its stop sits above its entry. */
export const shortPositionPlugin = createPositionPlugin({
  id: SHORT_POSITION_TOOL_ID,
  label: 'Short position',
  icon: SHORT_POSITION_ICON,
  side: 'short',
  reverseToolId: LONG_POSITION_TOOL_ID,
});

/** The drawing spec of one position: what it paints, catches and completes, its handles and its axis prices. */
function positionSpecOf(options: PositionPluginOptions<string>): GeometricToolSpec {
  const { side } = options;
  return {
    toolId: options.id,
    pointCount: POSITION_PRESS_COUNT,
    anchorKind: 'timePrice',
    rules: { inputs: positionInputs(), styles: positionStyleRows(), points: POSITION_POINTS },
    paint: (target, context) => paintPosition(target, context, side),
    hitTest: (x, y, context) => nearPosition(x, y, context, side),
    tracksHover: true,
    completeAnchors: (host, anchors) => completedAnchors(host, side, anchors),
    handlesFor: (context) => positionHandles(context, side),
    gripAt: (x, y, context) => positionEdgeGripAt(x, y, context, side),
    priceTagPrices: (anchors) => positionTagPrices(anchors, side),
  };
}

/** The prices a selected position tags on the price axis: its entry, its stop and its target. */
function positionTagPrices(anchors: readonly GeometricAnchor[], side: PositionSide): readonly number[] {
  const position = positionAnchorsOf(anchors, side);
  if (position === undefined) {
    return [];
  }
  const { entry, stop, target } = position.prices;
  return [entry, stop, target];
}

/** The anchors one press commits, or null after telling the user why the chart cannot hold the position. */
function completedAnchors(
  host: ChartToolHost,
  side: PositionSide,
  anchors: readonly GeometricAnchor[],
): GeometricAnchor[] | null {
  const placement = newPositionPlacement(host, side, anchors[0]);
  if ('refusal' in placement) {
    host.notifyError(placement.refusal);
    return null;
  }
  return placement.anchors;
}

/** The Inputs tab of a position: what it risks, how its stats show and how its label is written. */
function positionInputs(): SettingInputDefinition[] {
  return [
    settingInput('float', ACCOUNT_SIZE_INPUT_ID, 'Account size', DEFAULT_ACCOUNT_SIZE, { minValue: 0 }),
    settingInput('float', RISK_INPUT_ID, 'Risk', DEFAULT_RISK, { minValue: 0 }),
    settingInput('enum', RISK_UNIT_INPUT_ID, 'Risk unit', 'percent', {
      options: [
        { value: 'percent', title: 'Percent' },
        { value: 'money', title: 'Money' },
      ],
    }),
    settingInput('int', LEVERAGE_INPUT_ID, 'Leverage', DEFAULT_LEVERAGE, { minValue: 1 }),
    { kind: 'bool', id: COMPACT_STATS_INPUT_ID, title: 'Compact stats', defaultValue: false },
    { kind: 'bool', id: ALWAYS_SHOW_STATS_INPUT_ID, title: 'Always show stats', defaultValue: false },
    { kind: 'color', id: TEXT_COLOR_INPUT_ID, title: 'Text color', defaultValue: darkPalette.text },
    settingInput('int', FONT_SIZE_INPUT_ID, 'Font size', POSITION_TEXT_FONT_SIZE, {
      options: TEXT_FONT_SIZE_OPTIONS.map((size) => ({ value: size, title: `${size}px` })),
    }),
  ];
}

/** The Style tab of a position: its entry line, and the two colours its stop and its target fill. */
function positionStyleRows(): SettingStyleDefinition[] {
  return [
    lineStyleDef(LINE_STYLE_ID, 'Lines', { visible: true, color: LINE_COLOR, width: LINE_WIDTH, style: 'solid' }),
    fillColorDef(TARGET_COLOR_STYLE_ID, 'Profit background color', TARGET_COLOR),
    fillColorDef(STOP_COLOR_STYLE_ID, 'Stop background color', STOP_COLOR),
  ];
}

/** The two fills a position paints its stop side and its target side with. */
interface PositionFills {
  readonly stop: FillDrawStyle;
  readonly target: FillDrawStyle;
}

/** One position on the pane: the boxes its levels fill, its entry line and how it played out. */
function paintPosition(target: ChartDrawingPaintTarget, context: GeometricDrawingContext, side: PositionSide): void {
  const pane = positionPaneOf(context.host, side, context.anchors);
  if (pane === undefined) {
    return;
  }
  const fills: PositionFills = {
    stop: readFillStyle(context.settings, STOP_COLOR_STYLE_ID),
    target: readFillStyle(context.settings, TARGET_COLOR_STYLE_ID),
  };
  paintFill(target.context, pane.stopBox, fills.stop);
  paintFill(target.context, pane.targetBox, fills.target);
  const line = readLineStyle(context.settings, LINE_STYLE_ID);
  if (line.visible) {
    drawStyledSegment(target.context, pane.entryX, pane.entryY, pane.rightEdgeX, pane.entryY, line);
  }
  paintOutcome(target.context, positionOutcomePaneOf(context.host, side, context.anchors), fills, line);
  paintPositionLabels(target, context, side, pane, positionLabelPaintOf(context.settings, fills));
}

/** One box of a position in its own colour, while its row shows the fill. */
function paintFill(ctx: CanvasRenderingContext2D, box: PaneBox, fill: FillDrawStyle): void {
  if (fill.visible) {
    drawFillPolygon(ctx, boxCorners(box), fill.color);
  }
}

/** The outcome once the entry filled: its box in the colour it finished in, and the dashed arrow to it. */
function paintOutcome(
  ctx: CanvasRenderingContext2D,
  outcome: PositionOutcomePane | undefined,
  fills: PositionFills,
  line: LineDrawStyle,
): void {
  if (outcome === undefined) {
    return;
  }
  paintFill(ctx, outcome.box, outcome.level === 'target' ? fills.target : fills.stop);
  const style = outcomeArrowStyleOf(line);
  const { arrow } = outcome;
  drawStyledSegment(ctx, arrow.x1, arrow.y1, arrow.x2, arrow.y2, style);
  drawLineEndArrow(ctx, { x: arrow.x2, y: arrow.y2 }, { x: arrow.x1, y: arrow.y1 }, style);
}

/** The arrow from a position's fill to where it played out: a dashed 1 px line in the entry line's colour. */
function outcomeArrowStyleOf(line: LineDrawStyle): LineDrawStyle {
  return { visible: true, color: line.color, width: OUTCOME_ARROW_WIDTH_PX, style: 'dashed' };
}

/** Whether a pane point selects a position: anywhere inside the box its stop fills or the one its target fills. */
function nearPosition(x: number, y: number, context: GeometricDrawingContext, side: PositionSide): boolean {
  const pane = positionPaneOf(context.host, side, context.anchors);
  if (pane === undefined) {
    return false;
  }
  return insidePaneBox(pane.stopBox, x, y) || insidePaneBox(pane.targetBox, x, y);
}

/** A numeric setting, or `fallback` while the drawing stores none. */
function numberSettingOf(settings: SettingValues, id: string, fallback: number): number {
  const value = settings[id];
  return typeof value === 'number' ? value : fallback;
}

/** The account sizing and the two level colours a position's label cards are painted from. */
function positionLabelPaintOf(settings: SettingValues, fills: PositionFills): PositionLabelPaint {
  return {
    sizing: {
      accountSize: numberSettingOf(settings, ACCOUNT_SIZE_INPUT_ID, DEFAULT_ACCOUNT_SIZE),
      risk: {
        basis: settings[RISK_UNIT_INPUT_ID] === 'money' ? 'money' : 'percent',
        value: numberSettingOf(settings, RISK_INPUT_ID, DEFAULT_RISK),
      },
      leverage: numberSettingOf(settings, LEVERAGE_INPUT_ID, DEFAULT_LEVERAGE),
    },
    targetColor: fills.target.color,
    stopColor: fills.stop.color,
  };
}
