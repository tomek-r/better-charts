import { withOpacityPercent } from '../../../shared/theme/hexColor';
import { MS_PER_SECOND } from '../../../shared/time/units';
import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { ChartDrawingPointRule } from '../../chart/engine/drawings/toolDrawings';
import {
  SETTING_INPUT_SOURCES,
  type SettingInputDefinition,
  type SettingInputSource,
  type SettingValues,
} from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget, ChartToolHost } from '../../chart/engine/tools/toolContract';
import { childColorStyle, SOURCE_INPUT, sourceInput } from '../../indicators/indicatorInputs';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { FORECAST_MEASURE_SECTIONS, forecastMeasureRailGroup } from '../forecastMeasureRailGroup';
import type { GeometricAnchor } from '../geometry/anchorPoint';
import { drawFillPolygon, strokePolyline } from '../geometry/canvasDraw';
import { nearPolyline, type PanePoint } from '../geometry/lineGeometry';
import { lineStyleDef, readFillStyle, readLineStyle } from '../geometry/lineSettingsSchemas';
import { nearPaneMessageCard, paintPaneMessageCard } from '../geometry/paneMessageCard';
import {
  anchorDragHandle,
  pointDrawingToolOf,
  type GeometricDrawingContext,
  type GeometricHandle,
  type GeometricToolSpec,
} from '../geometry/pointDrawingTool';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import {
  bandEdgesOf,
  bandsModeOf,
  barIndexHoldingTime,
  DEFAULT_BANDS_MODE,
  visibleBarWindow,
  type BandEdges,
  type BarWindow,
} from './anchoredVwapGeometry';
import {
  barSumsOf,
  DEFAULT_SOURCE_PRICE,
  vwapSumsSeriesOf,
  vwapValueOf,
  type VwapSumsSeries,
  type VwapValue,
} from './vwapSums';

/**
 * The anchored VWAP tool: the volume-weighted average price of every bar from one chosen bar to the
 * newest, with three bands around it. Its one anchor holds a time; the bar holding that time is the
 * first bar counted, and each band stands a number of deviations — or a percent of the VWAP — either
 * side of it. A drawing whose anchor predates the loaded history paints a card instead of a line, and
 * draws its line by itself once the older bars are there.
 */

/** The tool's id and the rail section it sits in: Volume-based, before the fixed range volume profile. */
const ANCHORED_VWAP_ID = 'anchoredVwap';
const ANCHORED_VWAP_RAIL_GROUP = forecastMeasureRailGroup(FORECAST_MEASURE_SECTIONS.volumeBased);

/** How many anchors an anchored VWAP holds: the one bar it counts from. */
const ANCHOR_COUNT = 1;

/** An anchored VWAP is stored as the instant it counts from, on a bar time. */
const ANCHORED_VWAP_POINTS: ChartDrawingPointRule = {
  min: ANCHOR_COUNT,
  max: ANCHOR_COUNT,
  anchor: 'time',
  timeCoordinate: 'bar',
};

/** The ids of the Inputs and of the style rows the drawing reads its paint back by. */
const BANDS_MODE_INPUT_ID = 'bandsMode';
const VWAP_STYLE_ID = 'vwap';

/** The one handle a selected anchored VWAP offers, and the anchor it drags. */
const ANCHOR_HANDLE_ID = 'anchor';
const ANCHOR_INDEX = 0;

/** The colours and widths the style rows start with. */
const VWAP_COLOR = '#2962ff';
const VWAP_LINE_WIDTH = 1;
const BAND_LINE_WIDTH = 1;
const BAND_FILL_OPACITY_PERCENT = 5;

/** The least a band's multiplier may be, and the step its field moves by: it has no upper limit. */
const BAND_MULTIPLIER_MIN = 0;
const BAND_MULTIPLIER_STEP = 0.1;

/** The message of the card that says why no line is drawn. */
const BEFORE_HISTORY_MESSAGE = 'Anchored VWAP starts before the loaded history';

/** The Bands calculation mode choices as the drop-down lists them. */
const BANDS_MODE_OPTIONS = [
  { value: 'standardDeviation', title: 'Standard deviation' },
  { value: 'percentage', title: 'Percentage' },
];

/** One band of the tool: the rows that style it, and the input that places it against the VWAP. */
interface BandRow {
  readonly lineId: string;
  readonly backgroundId: string;
  readonly title: string;
  readonly color: string;
  readonly visible: boolean;
  readonly multiplierId: string;
  readonly multiplierTitle: string;
  readonly multiplier: number;
}

/** The three bands, in the order their multipliers place them: the first shown, the other two off. */
const BAND_ROWS: readonly BandRow[] = [
  {
    lineId: 'band1',
    backgroundId: 'band1Background',
    title: 'Band #1',
    color: '#4caf50',
    visible: true,
    multiplierId: 'bandMultiplier1',
    multiplierTitle: 'Bands multiplier #1',
    multiplier: 1,
  },
  {
    lineId: 'band2',
    backgroundId: 'band2Background',
    title: 'Band #2',
    color: '#808000',
    visible: false,
    multiplierId: 'bandMultiplier2',
    multiplierTitle: 'Bands multiplier #2',
    multiplier: 2,
  },
  {
    lineId: 'band3',
    backgroundId: 'band3Background',
    title: 'Band #3',
    color: '#089981',
    visible: false,
    multiplierId: 'bandMultiplier3',
    multiplierTitle: 'Bands multiplier #3',
    multiplier: 3,
  },
];

/** The anchored VWAP's rail icon: an average over the bars, between the two bands that flank it. */
const ANCHORED_VWAP_ICON: ChartToolIconSpec = {
  node: (
    <>
      <path d="M4 9 10 6 14 7 20 3" />
      <path d="M4 14 10 11 14 12 20 8" />
      <path d="M4 19 10 16 14 17 20 13" />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** One bar of the line: where it sits across the pane and the VWAP it draws there. */
interface VwapSample {
  readonly x: number;
  readonly value: VwapValue;
}

/** One band's two lines on the pane, with the rows that style and place it. */
interface BandPane {
  readonly band: BandRow;
  readonly upper: readonly PanePoint[];
  readonly lower: readonly PanePoint[];
}

/** What an anchored VWAP draws on the pane: its VWAP line and every band's two lines. */
interface AnchoredVwapPane {
  readonly vwap: readonly PanePoint[];
  readonly bands: readonly BandPane[];
}

/** What one anchored VWAP paints, or why it paints no line at all. */
type AnchoredVwapGeometry =
  | { readonly kind: 'lines'; readonly pane: AnchoredVwapPane; readonly anchorPoint: PanePoint | undefined }
  | { readonly kind: 'beforeHistory' }
  | { readonly kind: 'none' };

const ANCHORED_VWAP_SPEC = anchoredVwapSpec();

/** The anchored VWAP tool: the rail, cursor, rules and drawing spec of the volume-weighted average. */
export const anchoredVwapPlugin: ChartToolPlugin<typeof ANCHORED_VWAP_ID> = {
  id: ANCHORED_VWAP_ID,
  label: 'Anchored VWAP',
  icon: ANCHORED_VWAP_ICON,
  railGroup: ANCHORED_VWAP_RAIL_GROUP,
  cursor: 'crosshair',
  placesDrawings: true,
  priceBarsOnly: true,
  toolbarStyle: { lineStyleId: VWAP_STYLE_ID },
  inputs: ANCHORED_VWAP_SPEC.rules.inputs,
  styles: ANCHORED_VWAP_SPEC.rules.styles,
  points: ANCHORED_VWAP_SPEC.rules.points,
  toolClass: pointDrawingToolOf(ANCHORED_VWAP_SPEC),
};

/** The drawing spec of an anchored VWAP: what it paints, catches and offers as its one handle. */
function anchoredVwapSpec(): GeometricToolSpec {
  return {
    toolId: ANCHORED_VWAP_ID,
    pointCount: ANCHOR_COUNT,
    anchorKind: 'time',
    rules: { inputs: anchoredVwapInputs(), styles: anchoredVwapStyleRows(), points: ANCHORED_VWAP_POINTS },
    paint: paintAnchoredVwap,
    hitTest: nearAnchoredVwap,
    handlesFor: anchoredVwapHandles,
  };
}

/** The Inputs of an anchored VWAP: the price it counts with, and how its bands are placed. */
function anchoredVwapInputs(): SettingInputDefinition[] {
  return [
    sourceInput(DEFAULT_SOURCE_PRICE),
    {
      kind: 'enum',
      id: BANDS_MODE_INPUT_ID,
      title: 'Bands calculation mode',
      defaultValue: DEFAULT_BANDS_MODE,
      options: BANDS_MODE_OPTIONS,
    },
    ...BAND_ROWS.map(bandMultiplierInput),
  ];
}

/** One band's multiplier: a decimal number of deviations or a percent of the VWAP, never below 0. */
function bandMultiplierInput(band: BandRow): SettingInputDefinition {
  return {
    kind: 'float',
    id: band.multiplierId,
    title: band.multiplierTitle,
    defaultValue: band.multiplier,
    minValue: BAND_MULTIPLIER_MIN,
    step: BAND_MULTIPLIER_STEP,
  };
}

/** The Style tab of an anchored VWAP: its VWAP line, then each band's two lines and the fill between them. */
function anchoredVwapStyleRows(): SettingStyleDefinition[] {
  return [
    lineStyleDef(VWAP_STYLE_ID, 'VWAP', {
      visible: true,
      color: VWAP_COLOR,
      width: VWAP_LINE_WIDTH,
      style: 'solid',
    }),
    ...BAND_ROWS.flatMap(bandStyleRows),
  ];
}

/** One band's two rows: the row both of its lines are drawn in, and the fill between them at 5 percent. */
function bandStyleRows(band: BandRow): SettingStyleDefinition[] {
  return [
    lineStyleDef(band.lineId, band.title, {
      visible: band.visible,
      color: band.color,
      width: BAND_LINE_WIDTH,
      style: 'solid',
    }),
    childColorStyle(
      band.backgroundId,
      `${band.title} background`,
      withOpacityPercent(band.color, BAND_FILL_OPACITY_PERCENT),
      band.lineId,
    ),
  ];
}

/** Paints an anchored VWAP: its bands and their fills, its VWAP line, or the card of a missing history. */
export function paintAnchoredVwap(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const geometry = anchoredVwapGeometryOf(context);
  if (geometry.kind === 'beforeHistory') {
    paintPaneMessageCard(target, context.host, BEFORE_HISTORY_MESSAGE);
    return;
  }
  if (geometry.kind === 'none') {
    return;
  }
  for (const band of geometry.pane.bands) {
    paintBandFill(target.context, band, context.settings);
  }
  for (const band of geometry.pane.bands) {
    paintBandLines(target.context, band, context.settings);
  }
  strokePolyline(target.context, geometry.pane.vwap, readLineStyle(context.settings, VWAP_STYLE_ID));
}

/**
 * The handle a selected anchored VWAP offers: on the VWAP at its anchor's bar, or on the first point of
 * its line while that bar has no volume yet. Dragging it moves the anchor to another bar.
 */
export function anchoredVwapHandles(context: GeometricDrawingContext): GeometricHandle[] {
  const geometry = anchoredVwapGeometryOf(context);
  if (geometry.kind !== 'lines') {
    return [];
  }
  const [firstLinePoint] = geometry.pane.vwap;
  const anchorPoint = geometry.anchorPoint ?? firstLinePoint;
  if (anchorPoint === undefined) {
    return [];
  }
  return [anchorDragHandle(ANCHOR_HANDLE_ID, ANCHOR_INDEX, anchorPoint)];
}

/** What one anchored VWAP paints: the lines it draws, or the card that says why it draws none. */
function anchoredVwapGeometryOf(context: GeometricDrawingContext): AnchoredVwapGeometry {
  const bars = context.host.barSeries.bars;
  const anchorTimeMs = anchorTimeMsOf(context.anchors);
  if (anchorTimeMs === undefined || bars.length === 0) {
    return { kind: 'none' };
  }
  const anchorIndex = barIndexHoldingTime(bars, anchorTimeMs);
  if (anchorIndex < 0) {
    return { kind: 'beforeHistory' };
  }
  const source = vwapSourceOf(context.settings);
  const series = vwapSumsSeriesOf(context.anchors, bars, anchorIndex, source);
  const barWindow = visibleBarWindow(context.host, anchorIndex, bars.length - 1);
  return {
    kind: 'lines',
    pane: paneOf(context, series, bars, barWindow),
    anchorPoint: anchorPointOf(context.host, series, bars, anchorIndex),
  };
}

/** The source price an anchored VWAP counts with: its stored source while the chart offers it. */
function vwapSourceOf(settings: SettingValues): SettingInputSource {
  const storedSource = settings[SOURCE_INPUT];
  return isSettingInputSource(storedSource) ? storedSource : DEFAULT_SOURCE_PRICE;
}

/** Whether a stored value names one of the price sources the chart offers. */
function isSettingInputSource(value: unknown): value is SettingInputSource {
  if (typeof value !== 'string') {
    return false;
  }
  return (SETTING_INPUT_SOURCES as readonly string[]).includes(value);
}

/** The point the drawing's handle sits on: the VWAP at its anchor's bar, while that bar has a value. */
function anchorPointOf(
  host: ChartToolHost,
  series: VwapSumsSeries,
  bars: readonly RenderBar[],
  anchorIndex: number,
): PanePoint | undefined {
  const value = vwapValueOf(barSumsOf(series, bars, anchorIndex));
  if (value === null) {
    return undefined;
  }
  const x = host.geometry.timeToX(bars[anchorIndex].time * MS_PER_SECOND);
  return panePointAt(host, x, value.vwap);
}

/** The lines of one anchored VWAP on the pane, over the bars a paint walks. */
function paneOf(
  context: GeometricDrawingContext,
  series: VwapSumsSeries,
  bars: readonly RenderBar[],
  barWindow: BarWindow,
): AnchoredVwapPane {
  const samples = vwapSamplesOf(context.host, series, bars, barWindow);
  return {
    vwap: samples.map((sample) => panePointAt(context.host, sample.x, sample.value.vwap)),
    bands: BAND_ROWS.map((band) => bandPaneOf(context, samples, band)),
  };
}

/** The VWAP of every bar a paint walks: a bar with no volume yet has no value, which starts the line later. */
function vwapSamplesOf(
  host: ChartToolHost,
  series: VwapSumsSeries,
  bars: readonly RenderBar[],
  barWindow: BarWindow,
): VwapSample[] {
  const samples: VwapSample[] = [];
  for (let barIndex = barWindow.from; barIndex <= barWindow.to; barIndex += 1) {
    const value = vwapValueOf(barSumsOf(series, bars, barIndex));
    if (value === null) {
      continue;
    }
    samples.push({ x: host.geometry.timeToX(bars[barIndex].time * MS_PER_SECOND), value });
  }
  return samples;
}

/** One band's two lines on the pane, at the multiplier its own input holds. */
function bandPaneOf(context: GeometricDrawingContext, samples: readonly VwapSample[], band: BandRow): BandPane {
  const mode = bandsModeOf(context.settings[BANDS_MODE_INPUT_ID]);
  const multiplier = bandMultiplierOf(context.settings[band.multiplierId], band.multiplier);
  const edgesAt = (sample: VwapSample): BandEdges => bandEdgesOf(sample.value, mode, multiplier);
  return {
    band,
    upper: samples.map((sample) => panePointAt(context.host, sample.x, edgesAt(sample).upper)),
    lower: samples.map((sample) => panePointAt(context.host, sample.x, edgesAt(sample).lower)),
  };
}

/** A band's multiplier as its input stores it: a finite number of at least 0, else the band's own default. */
function bandMultiplierOf(value: unknown, defaultValue: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return defaultValue;
  }
  return Math.max(0, value);
}

/** One point of a line on the pane: where its bar sits across the pane and where its price sits up it. */
function panePointAt(host: ChartToolHost, x: number, price: number): PanePoint {
  return { x, y: host.geometry.priceToY(price) };
}

/** A band's two lines, in the one row they share, while the band is shown. */
function paintBandLines(ctx: CanvasRenderingContext2D, band: BandPane, settings: SettingValues): void {
  const style = readLineStyle(settings, band.band.lineId);
  strokePolyline(ctx, band.upper, style);
  strokePolyline(ctx, band.lower, style);
}

/** The fill between a band's two lines, shown only with the band it lies inside. */
function paintBandFill(ctx: CanvasRenderingContext2D, band: BandPane, settings: SettingValues): void {
  if (!readLineStyle(settings, band.band.lineId).visible) {
    return;
  }
  const fill = readFillStyle(settings, band.band.backgroundId);
  if (!fill.visible) {
    return;
  }
  drawFillPolygon(ctx, [...band.upper, ...[...band.lower].reverse()], fill.color);
}

/** Whether a press at the pane point selects the drawing: within the tolerance of a line, or on its card. */
function nearAnchoredVwap(x: number, y: number, context: GeometricDrawingContext): boolean {
  const geometry = anchoredVwapGeometryOf(context);
  if (geometry.kind === 'beforeHistory') {
    return nearPaneMessageCard(context.host, BEFORE_HISTORY_MESSAGE, x, y);
  }
  if (geometry.kind === 'none') {
    return false;
  }
  if (nearPolyline(x, y, geometry.pane.vwap)) {
    return true;
  }
  return geometry.pane.bands.some((band) => nearBand(x, y, band, context.settings));
}

/** Whether a press lies within the tolerance of a shown band's two lines; the fill between them never selects. */
function nearBand(x: number, y: number, band: BandPane, settings: SettingValues): boolean {
  if (!readLineStyle(settings, band.band.lineId).visible) {
    return false;
  }
  return nearPolyline(x, y, band.upper) || nearPolyline(x, y, band.lower);
}

/** The instant the drawing's anchor holds, or undefined while it holds none. */
function anchorTimeMsOf(anchors: readonly GeometricAnchor[]): number | undefined {
  const [anchor] = anchors;
  return anchor !== undefined && 'timeMs' in anchor ? anchor.timeMs : undefined;
}
