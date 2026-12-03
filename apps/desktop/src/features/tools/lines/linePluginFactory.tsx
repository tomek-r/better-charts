import type { TimeModel } from '../../chart/engine/bars/timeModel';
import type {
  ChartDrawingAnchor,
  ChartDrawingPointRule,
  ChartDrawingRules,
} from '../../chart/engine/drawings/toolDrawings';
import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget, ChartDrawTarget, ChartToolHost } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import {
  fractionalSlotOf,
  screenPointOf,
  translateAnchors,
  type GeometricAnchor,
  type TimePriceAnchor,
} from '../geometry/anchorPoint';
import {
  drawAngledLineText,
  drawCrispOrthogonalLine,
  drawPriceAxisAnchorTags,
  drawStyledSegment,
  drawTimeAxisAnchorTags,
  type LineTextOrientation,
  type TimeAxisTag,
} from '../geometry/canvasDraw';
import {
  clipLineToRect,
  distanceToLine,
  distanceToSegment,
  HIT_TOLERANCE_PX,
  paneSidesReach,
} from '../geometry/lineGeometry';
import type { PanePoint, PaneSegment } from '../geometry/lineGeometry';
import { textSettingsInputs, type LineDrawStyle, type TextInputDefaults } from '../geometry/lineSettingsSchemas';
import {
  anchorDragHandle,
  PointDrawingTool,
  type GeometricDrawingContext,
  type GeometricHandle,
  type GeometricToolSpec,
} from '../geometry/pointDrawingTool';
import { middlePointOf, paintLineStyleOptions, type TwoPointLineGeometry } from './lineDecorations';
import {
  DEFAULT_LINE_COLOR,
  EXTEND_INPUT,
  EXTEND_INPUT_ID,
  EXTEND_LEFT_INPUT_ID,
  TEXT_ORIENTATION_INPUT,
  EXTEND_RIGHT_INPUT_ID,
  LINE_STYLE_ID,
  PRICE_LABEL_INPUT,
  SHOW_MIDDLE_POINT_INPUT_ID,
  SHOW_PRICE_INPUT_ID,
  SHOW_TIME_INPUT_ID,
  TIME_LABEL_INPUT,
  TWO_POINT_RULE,
  linePoints,
  lineStyles,
  readLine,
  readLineText,
  readSwitch,
  readTextBold,
  readTextColor,
  readTextFontSize,
  readTextHAlign,
  readTextItalic,
  readTextOrientation,
  readTextVAlign,
  statsInputs,
  TEXT_COLOR_INPUT_ID,
  TEXT_INPUT_ID,
  twoPointStyleInputs,
  type StatsInputDefaults,
  type TextOrientation,
} from './lineSettings';
import { drawLineStatsCard } from './lineStatsCard';

/**
 * The two line shapes every line tool is one of. A tool that is drawn between two time-and-price anchors
 * gets `createTwoPointLinePlugin`: the segment they name, its Extend switches, its inline text and whatever
 * decoration the tool paints beside it. A tool that is drawn from one anchor across the pane gets
 * `createOrthogonalLinePlugin`: the crisp one-pixel lines `drawCrispOrthogonalLine` paints, which is what a
 * horizontal, vertical or crossing line is. Both factories declare the rail, cursor, toolbar and settings a
 * line tool always has — the shared line style, the text inputs a labelled drawing carries, the Style options
 * a line drawn between two points offers and no own inputs beyond them, unless the plugin names its own — so a
 * plugin file is its icon, its shortcut and its own options.
 */

/** The pane point and segment types the decorations beside a line are told in: pane CSS px, y growing down. */
export type { PanePoint, PaneSegment };

/** The pane geometry of a two-point line, which the decorations beside it paint from. */
export type { TwoPointLineGeometry };

/** What a two-point plugin paints beside its line, e.g. the info line's card or the trend angle's reference. */
export type TwoPointDecoration = (
  target: ChartDrawingPaintTarget,
  context: GeometricDrawingContext,
  line: TwoPointLineGeometry,
) => void;

/** The rail every line tool sits under, as TradingView's Lines menu groups them. */
const TREND_LINES_RAIL_GROUP = { id: 'trendLines', label: 'Trend line tools', section: 'Lines' } as const;

/** How one end of a two-point line reaches past its anchor: the drawing's own switch, or the tool's answer. */
export type LineEnd = boolean | 'input';

/** Which ends of a two-point line reach past its anchors, each read from a switch or fixed by the tool. */
export interface TwoPointLineEnds {
  /** The reach past the first anchor, which is the drawing's Extend Left switch. */
  readonly left: LineEnd;
  /** The reach past the second anchor, which is the drawing's Extend Right switch. */
  readonly right: LineEnd;
}

/** What every line plugin declares the same way, whatever its own geometry adds. */
export interface LinePluginDefinition<Id extends string> {
  readonly id: Id;
  readonly label: string;
  readonly icon: ChartToolIconSpec;
  readonly shortcut?: { readonly code: string; readonly key: string };
  /**
   * Whether the drawing carries a label: the factory then declares the shared text inputs, the toolbar's
   * text colour button and the inline editor, so no plugin repeats them. A line tool is labelled unless
   * its plugin says it is not, as the crossing lines' tools do.
   */
  readonly withText?: boolean;
  /** The drawing's own inputs, beside the text ones a labelled line declares; omitted means it has none. */
  readonly inputs?: readonly SettingInputDefinition[];
  /**
   * Where the drawing's label starts and how it is painted, as TradingView places it, laid over the
   * defaults every line tool shares.
   */
  readonly textDefaults?: TextInputDefaults;
  /** The style the drawing's own line starts from; omitted starts it in the shared line style. */
  readonly styles?: readonly SettingStyleDefinition[];
}

/** What a line drawn between two anchors adds to the shared line plugin definition. */
export interface TwoPointLinePluginOptions<Id extends string> extends LinePluginDefinition<Id> {
  /** Which ends of the line reach past its anchors: Extend Left past the first, Extend Right past the second. */
  readonly ends: TwoPointLineEnds;
  /**
   * The Style options the drawing offers, in the order its dialog lists them. Omitted offers TradingView's
   * four: the middle point and the price labels of the anchors, then how each end of the line ends. The trend
   * angle, whose line has no ends, names the anchors' two alone.
   */
  readonly styleInputs?: readonly SettingInputDefinition[];
  /**
   * The Stats options the drawing offers, and how the card they place starts: every measure, and TradingView's
   * own values for them, unless the tool names another subset or other defaults. Omitted offers no Stats
   * options at all, which is what the info line, whose card carries its own rows, asks for.
   */
  readonly stats?: StatsInputDefaults;
  /** Turns the settings an older version of the tool stored into the rows it offers now. */
  readonly upgradeSettings?: ChartDrawingRules['upgradeSettings'];
  /** What the tool paints beside its line. */
  readonly decorate?: TwoPointDecoration;
}

/** How one anchor-only line spans the pane; the styles it paints its lines in come from its settings. */
export type OrthogonalLineShape = 'horizontal' | 'horizontalRay' | 'vertical' | 'cross';

/** What a line drawn from one anchor across the pane adds to the shared line plugin definition. */
export interface OrthogonalLinePluginOptions<Id extends string> extends LinePluginDefinition<Id> {
  readonly shape: OrthogonalLineShape;
  /** What the drawing's one anchor carries: the price of a horizontal line, the time of a vertical one. */
  readonly anchorKind: ChartDrawingAnchor;
  /** Whether each shown price is tagged on the price axis while the drawing is painted, not only selected. */
  readonly priceAxisTag?: boolean;
  /**
   * Whether each shown time is tagged on the time axis while the drawing is painted, in the line's colour and
   * written the way the time axis writes it. Omitted leaves the drawing without a Time label switch.
   */
  readonly timeAxisTag?: boolean;
  /**
   * Whether the drawing's Extend switch reaches the panes below the price pane: while it is on, the line is drawn
   * there as well, full height and at the same x, so it spans every pane of the chart. Only an upright line can
   * span panes, so the option is ignored for every other shape. Omitted leaves the line on the price pane alone.
   */
  readonly crossPaneExtend?: boolean;
}

/** Which of its drawings' anchors a line tool tags on an axis: the price, the time, both, or neither. */
interface LineAxisTags {
  readonly price: boolean;
  readonly time: boolean;
}

/** The tags of a line tool that names none: it paints its drawings and nothing on the axes. */
const NO_AXIS_TAGS: LineAxisTags = { price: false, time: false };

/** The switch a line follows onto the panes below the price pane, or null while the line stays on one pane. */
interface CrossPaneExtend {
  readonly inputId: string;
}

/** The axis tags an orthogonal line declares: each switch it names, the other one off. */
function axisTagsOf(options: OrthogonalLinePluginOptions<string>): LineAxisTags {
  return { price: options.priceAxisTag === true, time: options.timeAxisTag === true };
}

/** The reach an orthogonal line's Extend switch gives it, or null for a line that spans the price pane only. */
function crossPaneExtendOf(options: OrthogonalLinePluginOptions<string>): CrossPaneExtend | null {
  const spansPanes = options.crossPaneExtend === true && options.shape === 'vertical';
  return spansPanes ? { inputId: EXTEND_INPUT_ID } : null;
}

/** How TradingView places the label of a line drawn between two points: above the line, centred along it. */
const TWO_POINT_TEXT_DEFAULTS: TextInputDefaults = { vAlign: 'top' };

/** A line drawing of any shape: the pane geometry it paints, the toolbar it shows and the tool itself. */
export function createTwoPointLinePlugin<Id extends string>(
  options: TwoPointLinePluginOptions<Id>,
): ChartToolPlugin<Id> {
  const definition: TwoPointLinePluginOptions<Id> = {
    ...options,
    textDefaults: { ...TWO_POINT_TEXT_DEFAULTS, ...options.textDefaults },
  };
  return linePluginOf(definition, twoPointLineSpec(definition));
}

/** A line drawn from one anchor across the pane: a horizontal, vertical, ray or crossing line. */
export function createOrthogonalLinePlugin<Id extends string>(
  options: OrthogonalLinePluginOptions<Id>,
): ChartToolPlugin<Id> {
  return linePluginOf(options, orthogonalLineSpec(options), axisTagsOf(options), crossPaneExtendOf(options));
}

/** Everything a line plugin declares: the engine's behaviour and the rail's, both from one spec. */
function linePluginOf<Id extends string>(
  definition: LinePluginDefinition<Id>,
  spec: GeometricToolSpec,
  axisTags: LineAxisTags = NO_AXIS_TAGS,
  crossPane: CrossPaneExtend | null = null,
): ChartToolPlugin<Id> {
  return {
    id: definition.id,
    label: definition.label,
    icon: definition.icon,
    shortcut: definition.shortcut,
    railGroup: TREND_LINES_RAIL_GROUP,
    cursor: 'crosshair',
    placesDrawings: true,
    inputs: spec.rules.inputs,
    styles: spec.rules.styles,
    points: spec.rules.points,
    upgradeSettings: spec.rules.upgradeSettings,
    toolbarStyle: toolbarStyleOf(labelled(definition)),
    toolClass: toolClassOf(spec, axisTags, crossPane),
  };
}

/** The toolbar controls the tool's settings offer: its line, plus its text when the drawing carries one. */
function toolbarStyleOf(withText: boolean): ChartToolPlugin['toolbarStyle'] {
  return withText
    ? { lineStyleId: LINE_STYLE_ID, textColorId: TEXT_COLOR_INPUT_ID, textInputId: TEXT_INPUT_ID }
    : { lineStyleId: LINE_STYLE_ID };
}

/** Whether a line drawing carries a label: every line tool does unless its plugin says it has none. */
function labelled(definition: LinePluginDefinition<string>): boolean {
  return definition.withText !== false;
}

/** The drawing's inputs: the text ones a labelled line declares, then the tool's own. */
function inputsOf(definition: LinePluginDefinition<string>): readonly SettingInputDefinition[] {
  const own = definition.inputs ?? [];
  if (!labelled(definition)) {
    return own;
  }
  const textDefaults: TextInputDefaults = { color: DEFAULT_LINE_COLOR, ...definition.textDefaults };
  return [...textSettingsInputs(textDefaults), ...own];
}

/**
 * The switches a line drawn from one anchor offers beside its own inputs: the price and the time tags it may
 * carry on their axes, and the Extend switch that reaches the panes below the price pane.
 */
function lineSwitchesOf(options: OrthogonalLinePluginOptions<string>): readonly SettingInputDefinition[] {
  return [
    ...(options.priceAxisTag === true ? [PRICE_LABEL_INPUT] : []),
    ...(options.timeAxisTag === true ? [TIME_LABEL_INPUT] : []),
    ...(crossPaneExtendOf(options) === null ? [] : [EXTEND_INPUT]),
    // Only a vertical line's label has two ways to read; every other line writes it along itself.
    ...(options.shape === 'vertical' && labelled(options) ? [TEXT_ORIENTATION_INPUT] : []),
  ];
}

/** The style the drawing's line starts from: the tool's own, or the shared line style when it names none. */
function stylesOf(definition: LinePluginDefinition<string>): readonly SettingStyleDefinition[] {
  return definition.styles ?? lineStyles();
}

/**
 * A tool class bound to one spec: the engine builds it once per chart with the host and nothing else. A tool
 * that tags its prices or its times paints them on the axis for as long as the line is shown and its Price
 * label or Time label switch is on, so the tag a line carries is not lost while nothing is selected. A tool
 * whose line reaches the panes below the price pane paints it there too, while its Extend switch is on.
 */
function toolClassOf(
  spec: GeometricToolSpec,
  axisTags: LineAxisTags,
  crossPane: CrossPaneExtend | null,
): ChartToolPlugin['toolClass'] {
  return class extends LineTool {
    constructor(host: ChartToolHost) {
      super(host, spec, axisTags, crossPane);
    }
  };
}

/** The placement and edit gestures every line tool shares, plus the passes its drawings earn beside the pane. */
class LineTool extends PointDrawingTool {
  constructor(
    private readonly chartHost: ChartToolHost,
    spec: GeometricToolSpec,
    private readonly axisTags: LineAxisTags,
    private readonly crossPane: CrossPaneExtend | null,
  ) {
    super(chartHost, spec);
  }

  draw(target: ChartDrawTarget): void {
    super.draw(target);
    const lines = this.taggedLines();
    if (this.axisTags.price) {
      paintPriceAxisLabels(target, lines);
    }
    if (this.axisTags.time) {
      paintTimeAxisLabels(target, lines, this.chartHost);
    }
    paintCrossPaneLines(target, this.crossPaneLines());
  }

  /** Every drawing as the axis tags read it: whether it is shown, the anchor it marks and its settings. */
  private taggedLines(): TaggedLine[] {
    return this.drawings.entries().map(({ visible, settings, drawing }) => ({
      visible,
      settings,
      anchor: drawing.anchors()[0],
    }));
  }

  /**
   * The drawings that reach the panes below the price pane: those the chart shows here, with their line and
   * their Extend switch on, each with the x it holds and the style it runs in.
   */
  private crossPaneLines(): readonly CrossPaneLine[] {
    const extend = this.crossPane;
    if (extend === null) {
      return [];
    }
    const lines: CrossPaneLine[] = [];
    for (const { id, visible, settings, drawing } of this.drawings.entries()) {
      if (!visible || !this.chartHost.drawingShownOnTimeframe(id)) {
        continue;
      }
      const style = readLine(settings);
      if (!style.visible || !readSwitch(settings, extend.inputId)) {
        continue;
      }
      const x = anchorXOf(drawing.anchors()[0], this.chartHost);
      if (x !== undefined) {
        lines.push({ x, style });
      }
    }
    return lines;
  }
}

/** One drawing as the axis tags read it. */
export interface TaggedLine {
  readonly visible: boolean;
  readonly settings: SettingValues;
  readonly anchor: GeometricAnchor | undefined;
}

/** One drawing as an axis tag paints it: the colour its tag takes and the anchor it marks. */
interface AxisTaggedLine {
  readonly color: string;
  readonly anchor: GeometricAnchor | undefined;
}

/**
 * The price-axis tags of the shown lines that mark a price: one per drawing, in the line's own colour, and
 * none for a line whose Price label switch is off.
 */
export function paintPriceAxisLabels(target: ChartDrawTarget, lines: readonly TaggedLine[]): void {
  for (const { color, anchor } of axisTaggedLines(lines, SHOW_PRICE_INPUT_ID)) {
    const price = taggedPriceOf(anchor);
    if (price !== undefined) {
      drawPriceAxisAnchorTags(target, [price], color);
    }
  }
}

/**
 * The time-axis tags of the shown lines that mark an instant: one per drawing, in the line's own colour and
 * written the way the time axis writes it, and none for a line whose Time label switch is off. A host with
 * no time axis behind it writes no tag.
 */
export function paintTimeAxisLabels(target: ChartDrawTarget, lines: readonly TaggedLine[], host: ChartToolHost): void {
  for (const { color, anchor } of axisTaggedLines(lines, SHOW_TIME_INPUT_ID)) {
    const tag = timeAxisTagOf(anchor, host);
    if (tag !== undefined) {
      drawTimeAxisAnchorTags(target, [tag], color);
    }
  }
}

/**
 * The drawings whose tag an axis paints, each with the colour its line gives it: the drawing is shown, its
 * line is shown and its label switch, the one the axis' tag follows, is on.
 */
function axisTaggedLines(lines: readonly TaggedLine[], labelInputId: string): readonly AxisTaggedLine[] {
  const tagged: AxisTaggedLine[] = [];
  for (const { visible, settings, anchor } of lines) {
    const style = readLine(settings);
    if (!visible || !style.visible || !readSwitch(settings, labelInputId)) {
      continue;
    }
    tagged.push({ color: style.color, anchor });
  }
  return tagged;
}

/** The price an anchor marks on the axis, or undefined while it holds none. */
function taggedPriceOf(anchor: GeometricAnchor | undefined): number | undefined {
  if (anchor === undefined || !('price' in anchor) || !Number.isFinite(anchor.price)) {
    return undefined;
  }
  return anchor.price;
}

/**
 * The time tag an anchor carries: its instant written the way the time axis writes it, at the pane x the
 * vertical line is placed at, or undefined while it holds no time or the host writes no time labels.
 */
function timeAxisTagOf(anchor: GeometricAnchor | undefined, host: ChartToolHost): TimeAxisTag | undefined {
  const timeMs = taggedTimeOf(anchor);
  if (timeMs === undefined || host.formatTimeLabel === undefined) {
    return undefined;
  }
  const text = host.formatTimeLabel(timeMs);
  if (text === '') {
    return undefined;
  }
  return { x: host.geometry.timeToX(timeMs), text };
}

/** The instant an anchor marks on the time axis, or undefined while it holds none. */
function taggedTimeOf(anchor: GeometricAnchor | undefined): number | undefined {
  if (anchor === undefined || !('timeMs' in anchor) || !Number.isFinite(anchor.timeMs)) {
    return undefined;
  }
  return anchor.timeMs;
}

/** The pane x an anchor marks, or undefined while it holds no time or the scale cannot place it. */
function anchorXOf(anchor: GeometricAnchor | undefined, host: ChartToolHost): number | undefined {
  const timeMs = taggedTimeOf(anchor);
  if (timeMs === undefined) {
    return undefined;
  }
  const x = host.geometry.timeToX(timeMs);
  return Number.isFinite(x) ? x : undefined;
}

/** One line as a pane below the price pane paints it: the x it stands at and the style it runs in. */
interface CrossPaneLine {
  readonly x: number;
  readonly style: LineDrawStyle;
}

/**
 * The lines a chart-wide line paints on a pane below the price pane: one crisp full-height segment per drawing,
 * at the x it holds and in the style it runs in on the price pane. Nothing else goes there — no label, no time
 * tag and no handle, which all belong to the price pane the drawing is edited on.
 */
function paintCrossPaneLines(target: ChartDrawTarget, lines: readonly CrossPaneLine[]): void {
  if (target.layer.surface !== 'otherPane' || target.layer.depth !== 'belowTradingOverlays') {
    return;
  }
  const paneHeight = target.viewport.chartRect.height;
  for (const { x, style } of lines) {
    drawCrispOrthogonalLine(target, 'vertical', x, 0, paneHeight, style);
  }
}

/** The spec of a line drawn between two anchors: the segment, its extension, its text and its decoration. */
function twoPointLineSpec(options: TwoPointLinePluginOptions<string>): GeometricToolSpec {
  return {
    toolId: options.id,
    pointCount: 2,
    anchorKind: 'timePrice',
    rules: {
      inputs: [...inputsOf(options), ...styleInputsOf(options), ...statsInputsOf(options)],
      styles: stylesOf(options),
      points: TWO_POINT_RULE,
      upgradeSettings: options.upgradeSettings,
    },
    paint(target, context) {
      const line = twoPointGeometryOf(context, options);
      if (line === null || !line.style.visible) {
        return;
      }
      const clipped = clipLineToRect(
        line.p1.x,
        line.p1.y,
        line.p2.x,
        line.p2.y,
        target.viewport.chartRect,
        line.extendLeft,
        line.extendRight,
      );
      if (clipped === null) {
        return;
      }
      drawStyledSegment(target.context, clipped.x1, clipped.y1, clipped.x2, clipped.y2, line.style);
      paintLineStyleOptions(target.context, context, line);
      if (labelled(options)) {
        paintLineText(context, target, clipped);
      }
      if (offersStats(options)) {
        drawLineStatsCard(target.context, context, line);
      }
      options.decorate?.(target, context, line);
    },
    hitTest: (x, y, context) => nearTwoPointLine(x, y, context, options),
    handlesFor: (context) => twoPointHandles(context, options),
  };
}

/** The Style options the drawing declares, and the shared ones while its plugin names no subset. */
function styleInputsOf(definition: TwoPointLinePluginOptions<string>): readonly SettingInputDefinition[] {
  return definition.styleInputs ?? twoPointStyleInputs();
}

/** Whether the drawing offers TradingView's Stats options, which the trend angle is offered as its own subset. */
function offersStats(definition: TwoPointLinePluginOptions<string>): boolean {
  return definition.stats !== undefined;
}

/** The Stats options the drawing declares, and none at all while its plugin does not offer them. */
function statsInputsOf(definition: TwoPointLinePluginOptions<string>): readonly SettingInputDefinition[] {
  const defaults = definition.stats;
  return defaults === undefined ? [] : statsInputs(defaults);
}

/** The pane geometry of a two-point line, or null while an anchor names no pane point. */
function twoPointGeometryOf(
  context: GeometricDrawingContext,
  options: TwoPointLinePluginOptions<string>,
): TwoPointLineGeometry | null {
  const [first, second] = context.anchors;
  const p1 = first === undefined ? null : screenPointOf(context.host.geometry, first, 'timePrice');
  const p2 = second === undefined ? null : screenPointOf(context.host.geometry, second, 'timePrice');
  if (p1 === null || p2 === null) {
    return null;
  }
  return { p1, p2, style: readLine(context.settings), ...reachOf(p1, p2, options, context.settings) };
}

/**
 * Both reaches in the clipper's terms: TradingView's Extend Left reaches past the first anchor and Extend
 * Right past the second, whichever side of the pane each anchor sits on.
 */
function reachOf(
  p1: PanePoint,
  p2: PanePoint,
  options: TwoPointLinePluginOptions<string>,
  settings: SettingValues,
): { readonly extendLeft: boolean; readonly extendRight: boolean } {
  return paneSidesReach(
    p1.x,
    p2.x,
    endReached(options.ends.left, settings, EXTEND_LEFT_INPUT_ID),
    endReached(options.ends.right, settings, EXTEND_RIGHT_INPUT_ID),
  );
}

/** Whether the pane point is close enough to the line to select it, along the reach its ends have. */
function nearTwoPointLine(
  x: number,
  y: number,
  context: GeometricDrawingContext,
  options: TwoPointLinePluginOptions<string>,
): boolean {
  const line = twoPointGeometryOf(context, options);
  if (line === null) {
    return false;
  }
  const distance = distanceToLine(x, y, line.p1.x, line.p1.y, line.p2.x, line.p2.y, line.extendLeft, line.extendRight);
  return distance <= HIT_TOLERANCE_PX;
}

/** The handles of a two-point line: its two anchors, and the middle point while its switch shows it. */
function twoPointHandles(
  context: GeometricDrawingContext,
  options: TwoPointLinePluginOptions<string>,
): GeometricHandle[] {
  const line = twoPointGeometryOf(context, options);
  if (line === null) {
    return [];
  }
  const handles = [anchorHandle(0, line.p1), anchorHandle(1, line.p2)];
  if (readSwitch(context.settings, SHOW_MIDDLE_POINT_INPUT_ID)) {
    handles.push(middleHandle(line));
  }
  return handles;
}

/** The handle ids of the two anchors, in the order the gesture places them. */
const ANCHOR_HANDLE_IDS = ['start', 'end'] as const;

/** The handle that drags one of the two anchors, leaving the other where it is. */
function anchorHandle(index: 0 | 1, at: PanePoint): GeometricHandle {
  return anchorDragHandle(ANCHOR_HANDLE_IDS[index], index, at);
}

/** The middle point of TradingView's trend line: dragging it moves the whole line, both anchors together. */
function middleHandle(line: TwoPointLineGeometry): GeometricHandle {
  const middle = middlePointOf(line);
  return {
    id: SHOW_MIDDLE_POINT_INPUT_ID,
    x: middle.x,
    y: middle.y,
    shape: 'circle',
    onDrag: moveEveryAnchor,
  };
}

/** Every anchor moved by the pointer's travel since the line's middle: the line follows its middle point. */
function moveEveryAnchor(
  startAnchors: readonly GeometricAnchor[],
  target: GeometricAnchor,
  barSeries: TimeModel,
): GeometricAnchor[] {
  const middle = middleAnchorOf(startAnchors);
  if (middle === null || !('timeMs' in target) || !('price' in target)) {
    return [...startAnchors];
  }
  return translateAnchors(
    startAnchors,
    'timePrice',
    slotOf(barSeries, target.timeMs) - slotOf(barSeries, middle.timeMs),
    target.price - middle.price,
    barSeries,
  );
}

/** The point halfway between two time-and-price anchors, or null when they are not both one. */
function middleAnchorOf(anchors: readonly GeometricAnchor[]): TimePriceAnchor | null {
  const [first, second] = anchors;
  if (first === undefined || second === undefined) {
    return null;
  }
  if (!('timeMs' in first) || !('price' in first) || !('timeMs' in second) || !('price' in second)) {
    return null;
  }
  return { timeMs: (first.timeMs + second.timeMs) / 2, price: (first.price + second.price) / 2 };
}

/** The fractional bar slot of an instant, 0 while the loaded bars cannot place it. */
function slotOf(barSeries: TimeModel, timeMs: number): number {
  const slot = fractionalSlotOf(barSeries, timeMs);
  return Number.isFinite(slot) ? slot : 0;
}

/** Whether one end of a line reaches past its anchor: its own switch, or the answer its tool fixed. */
function endReached(end: LineEnd, settings: SettingValues, inputId: string): boolean {
  return end === 'input' ? readSwitch(settings, inputId) : end;
}

/** The spec of a line drawn from one anchor across the pane. */
function orthogonalLineSpec(options: OrthogonalLinePluginOptions<string>): GeometricToolSpec {
  const points: ChartDrawingPointRule = linePoints(1, options.anchorKind);
  return {
    toolId: options.id,
    pointCount: 1,
    anchorKind: options.anchorKind,
    rules: { inputs: [...inputsOf(options), ...lineSwitchesOf(options)], styles: stylesOf(options), points },
    paint(target, context) {
      const geometry = orthogonalGeometryOf(context, options);
      if (geometry === null || !geometry.style.visible) {
        return;
      }
      for (const line of geometry.lines) {
        drawCrispOrthogonalLine(target, line.orientation, line.pos, line.from, line.to, geometry.style);
      }
      if (geometry.label !== null) {
        paintLineText(context, target, geometry.label, canvasOrientationOf(context.settings));
      }
    },
    hitTest: (x, y, context) => nearOrthogonalLine(x, y, context, options),
    handlesFor: (context) => orthogonalHandles(context, options),
  };
}

/** How each way a drawing's label reads is painted on the canvas. */
const CANVAS_TEXT_ORIENTATIONS: Readonly<Record<TextOrientation, LineTextOrientation>> = {
  vertical: 'alongLine',
  horizontal: 'upright',
};

/** The orientation a line's label is painted in, from the drawing's Text orientation choice. */
function canvasOrientationOf(settings: SettingValues): LineTextOrientation {
  return CANVAS_TEXT_ORIENTATIONS[readTextOrientation(settings)];
}

/** The pane geometry of an orthogonal line: the lines it paints, its handle and the segment its label runs along. */
interface OrthogonalLineGeometry {
  readonly lines: readonly PaneLine[];
  readonly handle: PanePoint;
  readonly label: PaneSegment | null;
  readonly style: LineDrawStyle;
}

/** One crisp line on the pane: its axis, its place on it and its span along the other axis. */
interface PaneLine {
  readonly orientation: 'horizontal' | 'vertical';
  readonly pos: number;
  readonly from: number;
  readonly to: number;
}

/** The pane extent an orthogonal line spans. */
interface PaneSize {
  readonly width: number;
  readonly height: number;
}

/** An anchor in pane px, where the axis its kind does not carry is NaN. */
interface OrthogonalAnchor {
  readonly x: number;
  readonly y: number;
}

/**
 * How one orthogonal shape reads on the pane: the axes it draws and whether the line starts at the anchor
 * and runs on (a ray) rather than across the whole pane.
 */
interface OrthogonalShapeSpec {
  readonly axes: readonly PaneLine['orientation'][];
  readonly fromAnchor: boolean;
}

/** The four shapes a one-anchor line is: across, rightwards from the anchor, up and down, and both ways. */
const ORTHOGONAL_SHAPES: Readonly<Record<OrthogonalLineShape, OrthogonalShapeSpec>> = {
  horizontal: { axes: ['horizontal'], fromAnchor: false },
  horizontalRay: { axes: ['horizontal'], fromAnchor: true },
  vertical: { axes: ['vertical'], fromAnchor: false },
  cross: { axes: ['horizontal', 'vertical'], fromAnchor: false },
};

/** The pane geometry of an orthogonal line, or null while its anchor names no pane point. */
function orthogonalGeometryOf(
  context: GeometricDrawingContext,
  options: OrthogonalLinePluginOptions<string>,
): OrthogonalLineGeometry | null {
  const anchor = orthogonalAnchorOf(context);
  if (anchor === null) {
    return null;
  }
  const pane = context.host.geometry.viewport().chartRect;
  const shape = ORTHOGONAL_SHAPES[options.shape];
  const lines = paneLinesOf(shape, anchor, pane);
  return {
    lines,
    handle: handlePointOf(shape, anchor, pane),
    label: labelled(options) ? labelSegmentOf(shape, lines) : null,
    style: readLine(context.settings),
  };
}

/** The drawing's one anchor in pane px, or null while the scale cannot place the part it carries. */
function orthogonalAnchorOf(context: GeometricDrawingContext): OrthogonalAnchor | null {
  const [anchor] = context.anchors;
  if (anchor === undefined) {
    return null;
  }
  const x = 'timeMs' in anchor ? context.host.geometry.timeToX(anchor.timeMs) : Number.NaN;
  const y = 'price' in anchor ? context.host.geometry.priceToY(anchor.price) : Number.NaN;
  const placedX = !('timeMs' in anchor) || Number.isFinite(x);
  const placedY = !('price' in anchor) || Number.isFinite(y);
  return placedX && placedY ? { x, y } : null;
}

/** The lines the shape draws: each axis it spans, either wholly or from the anchor to the pane's far edge. */
function paneLinesOf(shape: OrthogonalShapeSpec, anchor: OrthogonalAnchor, pane: PaneSize): PaneLine[] {
  return shape.axes.map((orientation) => {
    const horizontal = orientation === 'horizontal';
    const extent = horizontal ? pane.width : pane.height;
    const start = horizontal ? anchor.x : anchor.y;
    return {
      orientation,
      pos: horizontal ? anchor.y : anchor.x,
      from: shape.fromAnchor ? insidePane(start, extent) : 0,
      to: extent,
    };
  });
}

/**
 * Where the drawing's handle sits: on the anchor of a ray or of the crossing pair, whose lines start there,
 * and otherwise in the middle of the one line it drags along the axis its anchor carries.
 */
function handlePointOf(shape: OrthogonalShapeSpec, anchor: OrthogonalAnchor, pane: PaneSize): PanePoint {
  if (shape.fromAnchor || shape.axes.length > 1) {
    return { x: anchor.x, y: anchor.y };
  }
  return shape.axes[0] === 'horizontal' ? { x: pane.width / 2, y: anchor.y } : { x: anchor.x, y: pane.height / 2 };
}

/** The segment a label runs along: the drawing's own line, and none for the crossing pair, which has two. */
function labelSegmentOf(shape: OrthogonalShapeSpec, lines: readonly PaneLine[]): PaneSegment | null {
  const [line] = lines;
  return line === undefined || shape.axes.length > 1 ? null : segmentOf(line);
}

/** Whether the pane point is close enough to any of the drawing's lines to select it. */
function nearOrthogonalLine(
  x: number,
  y: number,
  context: GeometricDrawingContext,
  options: OrthogonalLinePluginOptions<string>,
): boolean {
  const geometry = orthogonalGeometryOf(context, options);
  return geometry !== null && geometry.lines.some((line) => nearPaneLine(x, y, line));
}

/** Whether the pane point lies on one crisp line: inside its span and within the hit tolerance of it. */
function nearPaneLine(x: number, y: number, line: PaneLine): boolean {
  const { x1, y1, x2, y2 } = segmentOf(line);
  return distanceToSegment(x, y, x1, y1, x2, y2) <= HIT_TOLERANCE_PX;
}

/** The handles of an orthogonal line: its one anchor, which the whole drawing hangs from. */
function orthogonalHandles(
  context: GeometricDrawingContext,
  options: OrthogonalLinePluginOptions<string>,
): GeometricHandle[] {
  const geometry = orthogonalGeometryOf(context, options);
  return geometry === null ? [] : [singleAnchorHandle(geometry.handle, options.anchorKind)];
}

/**
 * The handle that drags the drawing's only anchor: a circle where the pointer moves it in both axes, and a
 * small square on the one axis a price-only or time-only anchor moves along.
 */
function singleAnchorHandle(at: PanePoint, kind: ChartDrawingAnchor): GeometricHandle {
  return {
    id: 'anchor',
    x: at.x,
    y: at.y,
    shape: kind === 'timePrice' ? 'circle' : 'square',
    onDrag: singleAnchorDrag,
  };
}

/** A drag of the drawing's only anchor puts it wherever the pointer is, on the parts its kind carries. */
const singleAnchorDrag: GeometricHandle['onDrag'] = (_startAnchors, target) => [target];

/** A pane coordinate held between the pane's near edge and its far one. */
function insidePane(value: number, extent: number): number {
  return Math.max(0, Math.min(value, extent));
}

/** The two ends of a pane line, as a segment the shared distance and text painters take. */
function segmentOf({ orientation, pos, from, to }: PaneLine): PaneSegment {
  return orientation === 'horizontal' ? { x1: from, y1: pos, x2: to, y2: pos } : { x1: pos, y1: from, x2: pos, y2: to };
}

/**
 * The inline text a line carries, drawn along the segment it was painted on, and the `+ Add text` cue while
 * it has none and is selected, which is also the box a press on the cue is matched against. A label written
 * along its line is the default every drawing without a Text orientation choice keeps.
 */
function paintLineText(
  context: GeometricDrawingContext,
  target: ChartDrawingPaintTarget,
  { x1, y1, x2, y2 }: PaneSegment,
  orientation: LineTextOrientation = 'alongLine',
): void {
  // While the app's editor is open on this drawing it draws the text itself, so the line paints none and
  // reports no cue: the press that ends the edit belongs to the pointerdown listener, not to the chart.
  if (context.editingText === true) {
    context.setTextHitBox?.(undefined);
    return;
  }
  const { hitBox } = drawAngledLineText(target.context, x1, y1, x2, y2, readLineText(context.settings), {
    color: readTextColor(context.settings),
    fontSize: readTextFontSize(context.settings),
    bold: readTextBold(context.settings),
    italic: readTextItalic(context.settings),
    vAlign: readTextVAlign(context.settings),
    hAlign: readTextHAlign(context.settings),
    orientation,
    selected: context.selected,
  });
  context.setTextHitBox?.(hitBox);
}
