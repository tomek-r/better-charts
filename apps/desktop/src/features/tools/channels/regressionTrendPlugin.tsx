import { withMinusSign } from '../../../shared/format';
import { palette } from '../../../shared/theme/palette';
import type { ChartDrawingPointRule } from '../../chart/engine/drawings/toolDrawings';
import {
  SETTING_INPUT_SOURCES,
  type SettingInputDefinition,
  type SettingInputSource,
  type SettingValues,
} from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget, ChartToolGeometry } from '../../chart/engine/tools/toolContract';
import type { ChartToolPlugin } from '../chartToolPlugin';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import type { GeometricAnchor } from '../geometry/anchorPoint';
import { drawFillPolygon, drawStyledSegment } from '../geometry/canvasDraw';
import {
  clipLineToRect,
  distanceToLine,
  HIT_TOLERANCE_PX,
  pointAtX,
  pointInPolygon,
  polygonBetweenLines,
  type PanePoint,
  type PaneSegment,
} from '../geometry/lineGeometry';
import {
  fillColorDef,
  lineStyleDef,
  readFillStyle,
  readLineStyle,
  type LineDrawStyle,
} from '../geometry/lineSettingsSchemas';
import {
  anchorDragHandle,
  type GeometricDrawingContext,
  type GeometricHandle,
  type GeometricToolSpec,
} from '../geometry/pointDrawingTool';
import { computeLinearRegression } from './regressionMath';
import { channelPluginOf } from './channelPluginFactory';

/**
 * The regression trend: the least-squares line through the bars between its two time anchors, a deviation
 * band either side of it filled and bordered (each band switched on or off on its own), and Pearson's r
 * written under the lower band's left end — or under the fit itself while that band is off. The fit is read
 * from the bars themselves, so a new bar inside a placed window moves the line with it.
 */

/** The tool's id, which its rail entry and the owner of its drawings both name. */
const TOOL_ID = 'regressionTrend';

/** The style ids the regression's own line, its two bands and their backgrounds are stored under. */
const BASE_LINE_STYLE_ID = 'regressionLine';
const UPPER_LINE_STYLE_ID = 'upperBand';
const UPPER_FILL_STYLE_ID = 'upperBandFill';
const LOWER_LINE_STYLE_ID = 'lowerBand';
const LOWER_FILL_STYLE_ID = 'lowerBandFill';

/** The Inputs tab: the series the fit reads, how far each band sits from it, and what it reports. */
const SOURCE_INPUT_ID = 'source';
const UPPER_DEVIATION_INPUT_ID = 'upperDeviation';
const LOWER_DEVIATION_INPUT_ID = 'lowerDeviation';
const USE_UPPER_DEVIATION_INPUT_ID = 'useUpperDeviation';
const USE_LOWER_DEVIATION_INPUT_ID = 'useLowerDeviation';
const EXTEND_LINES_INPUT_ID = 'extendLines';
const SHOW_PEARSON_R_INPUT_ID = 'showPearsonR';

/** The deviations the bands start at: two standard deviations either side of the fit. */
const DEFAULT_UPPER_DEVIATION = 2;
const DEFAULT_LOWER_DEVIATION = -2;
const DEFAULT_SOURCE: SettingInputSource = 'close';

/** The colour Pearson's r is written in: the blue the bands are drawn in, before their alpha. */
const BAND_BLUE = palette.selection;

/**
 * The fit's colours as TradingView draws them: one blue for the upper band's border and background, one red
 * for the fitted line and the lower band's background, each at 30 percent alpha.
 */
const BAND_COLOR = '#2962ff4d';
const FIT_COLOR = '#f236454d';

/** How far below the lower band's left end the correlation is written, and the font it is written in. */
const PEARSON_GAP_PX = 4;
const PEARSON_FONT = '400 11px system-ui, sans-serif';

/** The two time anchors a regression reads: the window the fit covers, both ends included. */
const REGRESSION_POINTS: ChartDrawingPointRule = { min: 2, max: 2, anchor: 'time', timeCoordinate: 'bar' };

const REGRESSION_INPUTS: readonly SettingInputDefinition[] = [
  {
    kind: 'float',
    id: UPPER_DEVIATION_INPUT_ID,
    title: 'Upper Deviation',
    defaultValue: DEFAULT_UPPER_DEVIATION,
    step: 0.1,
    activeWhen: { inputId: USE_UPPER_DEVIATION_INPUT_ID, equals: true },
  },
  {
    kind: 'float',
    id: LOWER_DEVIATION_INPUT_ID,
    title: 'Lower Deviation',
    defaultValue: DEFAULT_LOWER_DEVIATION,
    step: 0.1,
    activeWhen: { inputId: USE_LOWER_DEVIATION_INPUT_ID, equals: true },
  },
  { kind: 'bool', id: USE_UPPER_DEVIATION_INPUT_ID, title: 'Use Upper Deviation', defaultValue: true },
  { kind: 'bool', id: USE_LOWER_DEVIATION_INPUT_ID, title: 'Use Lower Deviation', defaultValue: true },
  { kind: 'source', id: SOURCE_INPUT_ID, title: 'Source', defaultValue: DEFAULT_SOURCE },
  { kind: 'bool', id: EXTEND_LINES_INPUT_ID, title: 'Extend Lines', defaultValue: false },
  { kind: 'bool', id: SHOW_PEARSON_R_INPUT_ID, title: "Show Pearson's R", defaultValue: true },
];

const REGRESSION_STYLES: readonly SettingStyleDefinition[] = [
  lineStyleDef(UPPER_LINE_STYLE_ID, 'Upper Band', { visible: true, color: BAND_COLOR, width: 2, style: 'solid' }),
  fillColorDef(UPPER_FILL_STYLE_ID, 'Upper Band Background', BAND_COLOR),
  lineStyleDef(LOWER_LINE_STYLE_ID, 'Lower Band', { visible: true, color: BAND_COLOR, width: 2, style: 'solid' }),
  fillColorDef(LOWER_FILL_STYLE_ID, 'Lower Band Background', FIT_COLOR),
  lineStyleDef(BASE_LINE_STYLE_ID, 'Regression Line', {
    visible: true,
    color: FIT_COLOR,
    width: 1,
    style: 'dashed',
  }),
];

/** The window the fit covers, in epoch milliseconds. */
interface RegressionWindow {
  readonly startMs: number;
  readonly endMs: number;
}

/** The regression in pane CSS px: the fitted line, its two bands and the correlation the fit reads. */
interface PaneRegression {
  readonly base: PaneSegment;
  readonly upper: PaneSegment;
  readonly lower: PaneSegment;
  readonly upperBand: readonly PanePoint[];
  readonly lowerBand: readonly PanePoint[];
  readonly pearsonR: string;
}

export const regressionTrendPlugin: ChartToolPlugin<typeof TOOL_ID> = channelPluginOf({
  id: TOOL_ID,
  label: 'Regression trend',
  icon: {
    node: (
      <>
        <path d="M3.5 14 22.5 4.5" strokeDasharray="2 2.5" strokeWidth={1} />
        <path d="M3.5 19 22.5 9.5" />
        <path d="M3.5 24 22.5 14.5" strokeDasharray="2 2.5" strokeWidth={1} />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
  toolbarStyle: { lineStyleId: BASE_LINE_STYLE_ID },
  spec: {
    toolId: TOOL_ID,
    pointCount: 2,
    anchorKind: 'time',
    rules: { inputs: REGRESSION_INPUTS, styles: REGRESSION_STYLES, points: REGRESSION_POINTS },
    paint: paintRegression,
    hitTest: (x, y, context) => {
      const regression = paneRegressionOf(context);
      return regression !== null && nearRegression(x, y, context, regression);
    },
    handlesFor: (context) => {
      const regression = paneRegressionOf(context);
      return regression === null ? [] : regressionHandles(regression.base);
    },
  } satisfies GeometricToolSpec,
});

/** The regression on the pane: the bands' fills under their borders and the fitted line between them. */
function paintRegression(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const regression = paneRegressionOf(context);
  if (regression === null) {
    return;
  }
  const settings = context.settings;
  const extendLines = settings[EXTEND_LINES_INPUT_ID] === true;
  const useUpper = settings[USE_UPPER_DEVIATION_INPUT_ID] !== false;
  const useLower = settings[USE_LOWER_DEVIATION_INPUT_ID] !== false;
  const upperFill = readFillStyle(settings, UPPER_FILL_STYLE_ID);
  const lowerFill = readFillStyle(settings, LOWER_FILL_STYLE_ID);
  if (useUpper && upperFill.visible) {
    drawFillPolygon(target.context, regression.upperBand, upperFill.color);
  }
  if (useLower && lowerFill.visible) {
    drawFillPolygon(target.context, regression.lowerBand, lowerFill.color);
  }
  if (useUpper) {
    paintFitLine(target, regression.upper, readLineStyle(settings, UPPER_LINE_STYLE_ID), extendLines);
  }
  if (useLower) {
    paintFitLine(target, regression.lower, readLineStyle(settings, LOWER_LINE_STYLE_ID), extendLines);
  }
  paintFitLine(target, regression.base, readLineStyle(settings, BASE_LINE_STYLE_ID), extendLines);
  if (settings[SHOW_PEARSON_R_INPUT_ID] === true) {
    paintPearson(target, regression, useLower ? regression.lower : regression.base);
  }
}

/** One of the fit's lines, reached past its ends when Extend Lines is on. */
function paintFitLine(
  target: ChartDrawingPaintTarget,
  line: PaneSegment,
  style: LineDrawStyle,
  extendLines: boolean,
): void {
  const clipped = clipLineToRect(
    line.x1,
    line.y1,
    line.x2,
    line.y2,
    target.viewport.chartRect,
    extendLines,
    extendLines,
  );
  if (clipped !== null) {
    drawStyledSegment(target.context, clipped.x1, clipped.y1, clipped.x2, clipped.y2, style);
  }
}

/**
 * The fit's correlation, written under the left end of the band it hangs from: the lower band while it is
 * shown, and the fitted line itself once that band is switched off.
 */
function paintPearson(target: ChartDrawingPaintTarget, regression: PaneRegression, anchorLine: PaneSegment): void {
  const leftX = Math.min(anchorLine.x1, anchorLine.x2);
  const anchor = pointAtX(anchorLine, leftX);
  if (anchor === null) {
    return;
  }
  const { context } = target;
  context.save();
  context.font = PEARSON_FONT;
  context.fillStyle = BAND_BLUE;
  context.textAlign = 'left';
  context.textBaseline = 'top';
  context.fillText(regression.pearsonR, anchor.x, anchor.y + PEARSON_GAP_PX);
  context.restore();
}

/** Whether a pane point selects the regression: on one of its shown lines or inside one of its shown bands. */
function nearRegression(x: number, y: number, context: GeometricDrawingContext, regression: PaneRegression): boolean {
  const settings = context.settings;
  const extendLines = settings[EXTEND_LINES_INPUT_ID] === true;
  const useUpper = settings[USE_UPPER_DEVIATION_INPUT_ID] !== false;
  const useLower = settings[USE_LOWER_DEVIATION_INPUT_ID] !== false;
  const lines: ReadonlyArray<readonly [PaneSegment, string, boolean]> = [
    [regression.upper, UPPER_LINE_STYLE_ID, useUpper],
    [regression.lower, LOWER_LINE_STYLE_ID, useLower],
    [regression.base, BASE_LINE_STYLE_ID, true],
  ];
  const onLine = lines.some(
    ([line, styleId, shown]) =>
      shown && readLineStyle(settings, styleId).visible && isNearLine(x, y, line, extendLines),
  );
  const upperFill = readFillStyle(settings, UPPER_FILL_STYLE_ID);
  const lowerFill = readFillStyle(settings, LOWER_FILL_STYLE_ID);
  return (
    onLine ||
    (useUpper && upperFill.visible && pointInPolygon(x, y, regression.upperBand)) ||
    (useLower && lowerFill.visible && pointInPolygon(x, y, regression.lowerBand))
  );
}

/** Whether the point lies within the hit tolerance of a fit line, along the reach its ends have. */
function isNearLine(x: number, y: number, line: PaneSegment, extendLines: boolean): boolean {
  return distanceToLine(x, y, line.x1, line.y1, line.x2, line.y2, extendLines, extendLines) <= HIT_TOLERANCE_PX;
}

/** The two handles that move the fitted window's ends, sitting on the fit at each anchor. */
function regressionHandles(base: PaneSegment): GeometricHandle[] {
  const start = { x: base.x1, y: base.y1 };
  const end = { x: base.x2, y: base.y2 };
  if (![start.x, start.y, end.x, end.y].every(Number.isFinite)) {
    return [];
  }
  return [anchorDragHandle('start', 0, start, 'square'), anchorDragHandle('end', 1, end, 'square')];
}

/** The regression in pane px, or null while the window holds fewer than two bars or names no point. */
function paneRegressionOf(context: GeometricDrawingContext): PaneRegression | null {
  const window = regressionWindowOf(context.anchors);
  if (window === null) {
    return null;
  }
  const settings = context.settings;
  const result = computeLinearRegression(
    context.host.barSeries.bars,
    window.startMs,
    window.endMs,
    readSource(settings),
  );
  if (result === null) {
    return null;
  }
  const geometry = context.host.geometry;
  const startX = geometry.timeToX(result.startTimeMs);
  const endX = geometry.timeToX(result.endTimeMs);
  const upperShift = readNumber(settings, UPPER_DEVIATION_INPUT_ID, DEFAULT_UPPER_DEVIATION) * result.stdDev;
  const lowerShift = readNumber(settings, LOWER_DEVIATION_INPUT_ID, DEFAULT_LOWER_DEVIATION) * result.stdDev;
  const base = priceLineOf(geometry, startX, endX, result.startPrice, result.endPrice);
  const upper = priceLineOf(geometry, startX, endX, result.startPrice + upperShift, result.endPrice + upperShift);
  const lower = priceLineOf(geometry, startX, endX, result.startPrice + lowerShift, result.endPrice + lowerShift);
  const pane = geometry.viewport().chartRect;
  const extendLines = settings[EXTEND_LINES_INPUT_ID] === true;
  const from = extendLines ? 0 : Math.min(startX, endX);
  const to = extendLines ? pane.width : Math.max(startX, endX);
  return {
    base,
    upper,
    lower,
    upperBand: polygonBetweenLines(base, upper, from, to),
    lowerBand: polygonBetweenLines(base, lower, from, to),
    pearsonR: `r = ${withMinusSign(result.pearsonR.toFixed(2))}`,
  };
}

/** One of the fit's lines in pane px, from its price at the first bar of the window to its price at the last. */
function priceLineOf(
  geometry: ChartToolGeometry,
  x1: number,
  x2: number,
  startPrice: number,
  endPrice: number,
): PaneSegment {
  return { x1, y1: geometry.priceToY(startPrice), x2, y2: geometry.priceToY(endPrice) };
}

/** The window the two time anchors name, or null while either holds no instant. */
function regressionWindowOf(anchors: readonly GeometricAnchor[]): RegressionWindow | null {
  const startMs = timeOf(anchors[0]);
  const endMs = timeOf(anchors[1]);
  return startMs === undefined || endMs === undefined ? null : { startMs, endMs };
}

/** The instant a time anchor holds, or undefined while it holds none. */
function timeOf(anchor: GeometricAnchor | undefined): number | undefined {
  return anchor !== undefined && 'timeMs' in anchor ? anchor.timeMs : undefined;
}

/** The price series the fit reads, or close when the stored text names no source. */
function readSource(settings: SettingValues): SettingInputSource {
  const source = settings[SOURCE_INPUT_ID];
  return typeof source === 'string' && isSource(source) ? source : DEFAULT_SOURCE;
}

/** Whether the text is one of the price series the chart offers. */
function isSource(value: string): value is SettingInputSource {
  return (SETTING_INPUT_SOURCES as readonly string[]).includes(value);
}

/** A deviation input as the painter reads it; a value of the wrong kind reads as the default. */
function readNumber(settings: SettingValues, id: string, fallback: number): number {
  const value = settings[id];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}
