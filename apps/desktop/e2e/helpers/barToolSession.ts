/** The series, the host, the default settings, the context and the slot presses the bar-tool specs drive a tool with. */

import type { ChartDrawingPoint } from '../../src/features/chart/engine/drawings/drawingRecord';
import type { SettingValues } from '../../src/features/chart/engine/settings/settingInputs';
import { resolveSettingValues } from '../../src/features/chart/engine/settings/settingsSchema';
import type { ChartTool, ChartToolHost } from '../../src/features/chart/engine/tools/toolContract';
import type { GeometricAnchor } from '../../src/features/tools/geometry/anchorPoint';
import type { GeometricDrawingContext } from '../../src/features/tools/geometry/pointDrawingTool';
import { MS_PER_SECOND } from '../../src/shared/time/units';
import { SLOT_WIDTH_PX, paneHostAxesOf, type PaneBar, type PanePriceAxis, type PaneSeries } from './positionPane';

/** The settings rules a plugin declares, which the default settings of its tool resolve from. */
type SettingsRules = Parameters<typeof resolveSettingValues>[0];

/** The instant the series of a bar-tool spec starts at, and how many seconds one of its bars spans. */
export const SERIES_FIRST_BAR_SECONDS = 1_700_000_000;
export const SERIES_BAR_SECONDS = 60;

/** The instant the bar at a slot of a spec's series prints at, in whole milliseconds. */
export function barTimeMs(slot: number): number {
  return (SERIES_FIRST_BAR_SECONDS + slot * SERIES_BAR_SECONDS) * MS_PER_SECOND;
}

/** A session over one bar tool: the host over a series, the defaults of its plugin and the context it draws in. */
export interface BarToolSession {
  /** A chart host over a series: the pane's bar and price mapping, and callbacks the checks never read. */
  hostOf(series: PaneSeries): ChartToolHost;
  /** The settings the tool paints from while its record stores none: the defaults it declares. */
  defaultSettings(): SettingValues;
  /** The context the tool paints, hits and offers handles in, drawn as selected and never as a preview. */
  contextOf(
    host: ChartToolHost,
    anchors: readonly GeometricAnchor[],
    settings?: SettingValues,
    drawingId?: string,
  ): GeometricDrawingContext;
}

/** A drawing a tool placed: the host it sits on, its collection, its id and the points its record stores. */
export interface PlacedDrawing {
  readonly host: ChartToolHost;
  readonly drawings: NonNullable<ChartTool['drawings']>;
  readonly drawingId: string;
  readonly points: readonly ChartDrawingPoint[];
}

/** The four prices of one bar of a spec's series. */
export interface BarPrices {
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
}

/** The session of one bar tool: its plugin's defaults, its pane's price axis and the id its drawing stores under. */
export function createBarToolSession(
  plugin: Partial<SettingsRules>,
  priceAxis: PanePriceAxis,
  defaultDrawingId: string,
): BarToolSession {
  return {
    hostOf: (series) => hostOverSeries(series, priceAxis),
    defaultSettings: () => defaultSettingsOf(plugin),
    contextOf: (host, anchors, settings = defaultSettingsOf(plugin), drawingId = defaultDrawingId) =>
      drawingContextOf(host, anchors, settings, drawingId),
  };
}

/** A chart series of the given bars, a bar length apart from its first bar's instant. */
export function paneSeriesOf(bars: readonly PaneBar[], intervalSeconds: number): PaneSeries {
  const [first] = bars;
  if (first === undefined) {
    throw new Error('A series of the test holds at least one bar.');
  }
  return { bars, intervalSeconds, firstBarSeconds: first.time };
}

/** One bar of a spec's series at a bar slot, a bar length on from the first bar's instant, with a volume of one. */
export function barAtSlot(slot: number, prices: BarPrices): PaneBar {
  return { time: SERIES_FIRST_BAR_SECONDS + slot * SERIES_BAR_SECONDS, volume: 1, ...prices };
}

/** A chart series of bars given by their prices, a bar length apart from the first bar's instant. */
export function seriesOf(prices: readonly BarPrices[]): PaneSeries {
  return paneSeriesOf(
    prices.map((barPrices, slot) => barAtSlot(slot, barPrices)),
    SERIES_BAR_SECONDS,
  );
}

/** Places one drawing with a press on each bar slot, failing loudly while the presses placed none. */
export function placeDrawingOnSlots(tool: ChartTool, host: ChartToolHost, slots: readonly number[]): PlacedDrawing {
  for (const slot of slots) {
    pressOnSlot(tool, slot);
  }
  const drawings = tool.drawings;
  const records = drawings?.exportRecords() ?? [];
  const record = records[records.length - 1];
  if (drawings === undefined || record === undefined) {
    throw new Error('The presses placed no drawing to read back.');
  }
  return { host, drawings, drawingId: record.id, points: record.points };
}

/** One press and release of a tool on a bar slot. */
function pressOnSlot(tool: ChartTool, slot: number): void {
  tool.pointerDown?.(slot * SLOT_WIDTH_PX, 0, 'startNewDrawing');
  tool.pointerUp?.('released');
}

/** A chart callback these checks never read. */
function inert(): void {
  // The chart callbacks of these checks answer nothing.
}

/** A chart host over a series: the pane's bar and price mapping, and callbacks the checks never read. */
function hostOverSeries(series: PaneSeries, priceAxis: PanePriceAxis): ChartToolHost {
  return {
    ...paneHostAxesOf(series, priceAxis),
    requestRepaint: inert,
    returnToDefaultTool: inert,
    notifyError: inert,
    drawingPlaced: inert,
    drawingsChanged: inert,
    drawingShownOnTimeframe: () => true,
  } as unknown as ChartToolHost;
}

/** The settings a tool with no stored values paints from: the defaults its record declares. */
function defaultSettingsOf(plugin: Partial<SettingsRules>): SettingValues {
  const { inputs, styles } = plugin;
  if (inputs === undefined || styles === undefined) {
    throw new Error('The tool declares no rules to resolve its settings from.');
  }
  return resolveSettingValues({ inputs, styles }, undefined);
}

/** The context a tool paints, hits and offers handles in, drawn as selected and never as a preview. */
function drawingContextOf(
  host: ChartToolHost,
  anchors: readonly GeometricAnchor[],
  settings: SettingValues,
  drawingId: string,
): GeometricDrawingContext {
  return { host, anchors, settings, drawingId, selected: true, hovered: false, isPreview: false };
}
