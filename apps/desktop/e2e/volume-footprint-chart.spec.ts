import { expect, test, type Page } from '@playwright/test';
import { barBodyWidth } from '../src/features/chart/engine/barStyle/barBodyWidth';
import { FOOTPRINT_BAR_SPACING } from '../src/features/chart/engine/barStyle/volumeFootprint/footprintZoom';
import { footprintBarColumns } from '../src/features/chart/engine/barStyle/volumeFootprint/footprintGeometry';
import { IMBALANCE_MARK_SPACE } from '../src/features/chart/engine/barStyle/volumeFootprint/footprintImbalance';
import { FOOTPRINT_NEUTRAL_COLOR } from '../src/features/chart/engine/barStyle/volumeFootprint/footprintShades';
import { VALUE_AREA_OVERHANG } from '../src/features/chart/engine/barStyle/volumeFootprint/footprintValueArea';
import { footprintVolumeText } from '../src/features/chart/engine/barStyle/volumeFootprint/footprintVolumeText';
import type {
  ChartFootprintClosedEvent,
  ChartFootprintEvent,
  ChartFootprintFormingEvent,
  ChartFootprintRow,
  Candle,
  IndicatorTick,
} from '../src/shared/bridge/types';
import { palette } from '../src/shared/theme/palette';
import { waitTwoAnimationFrames } from './helpers/animationFrames';
import { chooseBarStyle } from './helpers/barStyleMenu';
import { observeFillText } from './helpers/canvasText';
import { openChartSettingsTab } from './helpers/chartSettingsDialog';
import { chooseOption } from './helpers/select';
import { chartBars, chooseInterval, tickAt } from './helpers/tickChartPage';
import { DEFAULT_FOOTPRINT_SETTINGS } from './helpers/footprintFixtures';
import { openChart } from './helpers/openChart';
import {
  decodePng,
  horizontalRunsPainting,
  parseHexColor,
  sitesPainting,
  sitesTintedToward,
  type DecodedPng,
  type PixelChannels,
  type PixelRegion,
  type PixelSite,
} from './helpers/pngPixels';
import {
  chartScopeKey,
  expectNoErrors,
  gotoWithStub,
  pushEvent,
  STUB_M5_INTERVAL_MS,
  STUB_NOW,
  stubInvocations,
  type RecordedHistory,
} from './helpers/tauriStub';
import { MS_PER_SECOND } from '../src/shared/time/units';

/**
 * The volume footprint bar style on a live chart: the host's chart footprint follows the style, the bars'
 * footprints reach the custom series, a bar the host holds none for draws the footprint bars' own thin candle on
 * its column, and the totals, delta box, imbalance marks and legend notice are painted. The Symbol tab edits what
 * the cells write, and a setting the host computes rows with reaches it at once.
 */

/** The account the stub's bridge status and account snapshot both report. */
const ACCOUNT_KEY = '50123456@Broker-Demo';
/** One chart is one account and one symbol, which is how the backend keys its settings. */
const EURUSD_CHART = chartScopeKey(ACCOUNT_KEY, 'EURUSD');
/** What the style asks the host for while it draws, which is the appearance's own defaults. */
const DEFAULT_FOOTPRINT_REQUEST = {
  rowSize: { kind: 'auto', atrLength: 14 },
  vaPercent: 70,
  imbalancePercent: 300,
};
/** The opening time of the newest bar of the stub's default window, which the fixture footprint belongs to. */
const NEWEST_BAR_OPEN_MS = STUB_NOW - STUB_M5_INTERVAL_MS;
/** The row width the fixture's host resolved, in the symbol's ticks. */
const TICKS_PER_ROW = 20;
/**
 * The prices the fixture's rows span, lowest first: the range the newest bar of the window opened and closed on, so
 * that bar's own candle body paints across every row.
 */
const ROW_PRICES = [1.0852, 1.0853, 1.0854];
/** The volume every fixture row traded, so all of a side's cells take the same shade. */
const ROW_VOLUME = 480;
/** The trades behind each side of a fixture row's volume, one trade per ten lots. */
const ROW_TRADES = 48;
/** The lightest shade of each side, which cells of equal volume are drawn in. */
const SELL_LIGHTEST = parseHexColor('#ff99a0');
const BUY_LIGHTEST = parseHexColor('#5cc4b4');
/** The neutral shade a cell with no side to shade is drawn in, which a balanced delta of the fixture takes. */
const NEUTRAL_CELL = parseHexColor(FOOTPRINT_NEUTRAL_COLOR);
/** The body colour the anchor's default candles rise in. */
const UP_CANDLE = parseHexColor('#26a69a');
/** A cell paints far wider than this; a sloping line's anti-aliased edge is 1-2 px. */
const MIN_CELL_RUN = 6;
/** The colour of each side's total under its own column, and of the delta of a bar that traded both alike. */
const SELL_TOTAL = parseHexColor('#F23645');
const BUY_TOTAL = parseHexColor('#089981');
const DELTA_NEUTRAL = parseHexColor('#c4c9d0');
/** The value area's dotted lines share the neutral delta's colour, palette.textTertiary, and so does their marker. */
const VALUE_AREA_LINE = DELTA_NEUTRAL;
/** The colour of the imbalance mark each side's cells are marked with. */
const SELL_IMBALANCE = parseHexColor('#F23645');
const BUY_IMBALANCE = parseHexColor('#089981');
/**
 * The pane background the bars and the summary under them are painted on, which a glyph's edges blend into:
 * the chart's default solid background, palette.overlay.
 */
const PANE_BACKGROUND = parseHexColor(palette.overlay);
/** The outline of the box the delta and the total sit in: a palette token no cell or axis draws. */
const SUMMARY_BOX_BORDER = parseHexColor(palette.borderStrong);
/** An imbalance mark is three css px wide, which the suite's one-to-one pixel ratio keeps in device pixels. */
const IMBALANCE_MARK_RUN = 3;
/** The box spans a bar's columns, so its outline paints a run far longer than a glyph's stroke. */
const MIN_SUMMARY_BOX_RUN = 20;
/** The share a stacked zone's 20 % wash is read at, allowing for the pane's own background and a rounded channel. */
const MIN_ZONE_FILL_SHARE = 0.15;
/** A zone's top and bottom edges paint the full colour, so their runs reach far past an imbalance mark's. */
const MIN_ZONE_EDGE_RUN = 20;
/** How far past its rows a zone's top and bottom edges paint, in css px, which the suite's pixel ratio keeps. */
const ZONE_EDGE_MARGIN = 2;
/** The body one footprint bar is drawn at, in css px: four fifths of its spacing, at the suite's pixel ratio. */
const BAR_BODY_WIDTH = barBodyWidth(FOOTPRINT_BAR_SPACING, 1);
/** How few css px of background the reference leaves between the candle body and either column. */
const MIN_CANDLE_GAP = 5;
/** The device pixels one css px of the suite's screenshots covers, which Playwright keeps at its default ratio. */
const PANE_PIXEL_RATIO = 1;
/** How many device px tall a candle body is read at least, so the row read across its middle lies inside it. */
const MIN_BODY_HEIGHT = 3;
/** How far into a cell row the gap is read, in css px, clear of the number written in the middle of the cell. */
const CELL_ROW_INSET = 4;
/** The one device px a dot of a value area line paints, in css px, which only a dotted line paints as a run. */
const VALUE_AREA_DASH_RUN = 1;
/** The pitch of the value area line's dot pattern, in css px: one dot drawn, two clear, then the next dot. */
const VALUE_AREA_DOT_PITCH = 3;
/** The dots one bar's value area line paints, a shade under the forty-six its 136 device px span counts. */
const MIN_VALUE_AREA_DASHES = 40;
/** The rows either side of the value area line's own that a read covers, in css px, so a rounding still lands in. */
const VALUE_AREA_ROW_SLACK = 2;
/** A solid line would paint a run this long across the bar, which a dot pattern never reaches. */
const SOLID_LINE_RUN = 16;
/** The share of the bar body the line's dots reach across, which the overhang past both columns carries it past. */
const MIN_VALUE_AREA_SPREAD_SHARE = 1;
/** The month and weekday names the chart's default time labels write. */
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * The chart tab bar takes 32px, so the viewport is that much taller than the default and the file reads the pixels
 * of a pane as tall as before.
 */
const VIEWPORT_WIDTH = 1280;
const VIEWPORT_HEIGHT = 752;

test.use({ viewport: { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT } });

/** The rows of the fixture footprint, one per consecutive pair of prices, as decimal strings the host sends. */
function fixtureRows(): ChartFootprintRow[] {
  const rows: ChartFootprintRow[] = [];
  for (let index = 0; index < ROW_PRICES.length - 1; index += 1) {
    rows.push({
      row: index,
      downPrice: ROW_PRICES[index].toFixed(4),
      upPrice: ROW_PRICES[index + 1].toFixed(4),
      buyVolume: ROW_VOLUME.toFixed(2),
      sellVolume: ROW_VOLUME.toFixed(2),
      buyTrades: ROW_TRADES,
      sellTrades: ROW_TRADES,
      buyImbalance: false,
      sellImbalance: false,
    });
  }
  return rows;
}

/** The window the host publishes: one footprint, for the newest bar of the stub's window. */
const FOOTPRINT_EVENT: ChartFootprintEvent = {
  symbol: 'EURUSD',
  timeframe: 'M5',
  ticksPerRow: TICKS_PER_ROW,
  bars: [
    {
      openMs: NEWEST_BAR_OPEN_MS,
      rows: fixtureRows(),
      buyVolume: (ROW_VOLUME * (ROW_PRICES.length - 1)).toFixed(2),
      sellVolume: (ROW_VOLUME * (ROW_PRICES.length - 1)).toFixed(2),
      buyTrades: ROW_TRADES * (ROW_PRICES.length - 1),
      sellTrades: ROW_TRADES * (ROW_PRICES.length - 1),
      poc: 1,
      vah: 1,
      val: 0,
      volume: 'real',
    },
  ],
  incompleteBefore: null,
  incomplete: [],
};

/** The footprint of the newest bar with each side of one row imbalanced, and the other one balanced. */
function imbalancedFootprintEvent(): ChartFootprintEvent {
  const rows = fixtureRows();
  rows[0] = { ...rows[0], sellImbalance: true };
  rows[1] = { ...rows[1], buyImbalance: true };
  return { ...FOOTPRINT_EVENT, bars: [{ ...FOOTPRINT_EVENT.bars[0], rows }] };
}

/** The footprint of the newest bar whose volumes count trades, read only part way into its oldest bar. */
function incompleteFootprintEvent(): ChartFootprintEvent {
  return {
    ...FOOTPRINT_EVENT,
    bars: [{ ...FOOTPRINT_EVENT.bars[0], volume: 'ticks' }],
    incompleteBefore: NEWEST_BAR_OPEN_MS,
    incomplete: [NEWEST_BAR_OPEN_MS],
  };
}

/** The opening time of the bar before the newest one, which the write tests' window holds a footprint for too. */
const PREVIOUS_BAR_OPEN_MS = NEWEST_BAR_OPEN_MS - STUB_M5_INTERVAL_MS;
/** The volume both sides of every row traded once the host re-read the forming bar. */
const FORMED_ROW_VOLUME = 960;
/** The volume both sides of every row traded in the window the host republishes with other rows. */
const REPUBLISHED_ROW_VOLUME = 1440;

/** `rows` with both sides of each one trading `volume`, so a re-read differs from the fixture's own copy. */
function rowsTrading(rows: readonly ChartFootprintRow[], volume: number): ChartFootprintRow[] {
  return rows.map((row) => ({ ...row, buyVolume: volume.toFixed(2), sellVolume: volume.toFixed(2) }));
}

/** One footprint with both sides of every row trading `volume`, and its two totals summed over them. */
function footprintTrading(bar: ChartFootprintEvent['bars'][number], volume: number) {
  const traded = (volume * bar.rows.length).toFixed(2);
  return { ...bar, rows: rowsTrading(bar.rows, volume), buyVolume: traded, sellVolume: traded };
}

/**
 * The window the write tests drive: a footprint on the newest bar of the stub's window and one on the bar before
 * it, so a write that touches the wrong bar is visible in the other footprint's point.
 */
const TWO_BAR_FOOTPRINT_EVENT: ChartFootprintEvent = {
  ...FOOTPRINT_EVENT,
  bars: [{ ...FOOTPRINT_EVENT.bars[0], openMs: PREVIOUS_BAR_OPEN_MS }, FOOTPRINT_EVENT.bars[0]],
};

/** The bar before the newest bar of that window, and the newest bar itself, which its bars list in that order. */
const OLDER_FIXTURE_BAR = TWO_BAR_FOOTPRINT_EVENT.bars[0];
const NEWEST_FIXTURE_BAR = TWO_BAR_FOOTPRINT_EVENT.bars[1];

/** The forming bar the host re-read, whose rows trade another volume than the window's copy of it. */
function formingFootprintEvent(): ChartFootprintFormingEvent {
  return {
    symbol: 'EURUSD',
    timeframe: 'M5',
    ticksPerRow: TICKS_PER_ROW,
    bar: footprintTrading(FOOTPRINT_EVENT.bars[0], FORMED_ROW_VOLUME),
  };
}

/** The whole window again, with every row of both its footprints trading another volume. */
function republishedFootprintEvent(): ChartFootprintEvent {
  return {
    ...TWO_BAR_FOOTPRINT_EVENT,
    bars: TWO_BAR_FOOTPRINT_EVENT.bars.map((bar) => footprintTrading(bar, REPUBLISHED_ROW_VOLUME)),
  };
}

/**
 * The window again while the newest bar is still forming, so it lists only the bar before it: a window carries the
 * complete bars alone, and its own rows for them.
 */
function completeBarsFootprintEvent(): ChartFootprintEvent {
  const republished = republishedFootprintEvent();
  return { ...republished, bars: republished.bars.slice(0, -1) };
}

/**
 * The closed bars the host publishes right after the window of the same draw: the footprints of the bars that draw
 * finished, oldest first.
 */
function closedFootprintEvent(bars: ChartFootprintEvent['bars']): ChartFootprintClosedEvent {
  return { symbol: 'EURUSD', timeframe: 'M5', ticksPerRow: TICKS_PER_ROW, bars };
}

/** The M5 window the stacked-zone fixture draws, and the place in it of the bar the footprint belongs to. */
const ZONE_WINDOW_BARS = 10;
const ZONE_BAR_INDEX = 6;
/** The high the fixture bar reached, which holds the zone's prices, and the high every other bar stayed under. */
const ZONE_BAR_HIGH = '1.0860';
const LATER_BAR_HIGH = '1.0835';

/** The opening time of the `index`-th bar of the stacked-zone window, its newest bar opening one interval ago. */
function zoneWindowOpenMs(index: number): number {
  return STUB_NOW - (ZONE_WINDOW_BARS - index) * STUB_M5_INTERVAL_MS;
}

/** One candle of the stacked-zone window: its prices as the wire carries them, opening and closing on its low. */
function zoneWindowCandle(index: number, low: string, high: string): Candle {
  return {
    timeMs: zoneWindowOpenMs(index),
    open: low,
    high,
    low,
    close: low,
    tickVolume: 120,
    spread: 2,
    realVolume: 120,
  };
}

/** The window the zone is drawn in: the fixture bar reaching up through it, every other bar well below it. */
function zoneWindow(): Candle[] {
  return Array.from({ length: ZONE_WINDOW_BARS }, (_, index) =>
    index === ZONE_BAR_INDEX
      ? zoneWindowCandle(index, '1.0840', ZONE_BAR_HIGH)
      : zoneWindowCandle(index, '1.0825', LATER_BAR_HIGH),
  );
}

/** One fixture row the host flagged as a buy imbalance: both sides traded alike, so only the flag marks it. */
function stackedRow(rowNumber: number, downPrice: string, upPrice: string): ChartFootprintRow {
  return {
    row: rowNumber,
    downPrice,
    upPrice,
    buyVolume: ROW_VOLUME.toFixed(2),
    sellVolume: ROW_VOLUME.toFixed(2),
    buyTrades: ROW_TRADES,
    sellTrades: ROW_TRADES,
    buyImbalance: true,
    sellImbalance: false,
  };
}

/** The footprint of the fixture bar: three consecutive rows of one side, which stack into one zone. */
function stackedFootprintEvent(): ChartFootprintEvent {
  return {
    ...FOOTPRINT_EVENT,
    bars: [
      {
        ...FOOTPRINT_EVENT.bars[0],
        openMs: zoneWindowOpenMs(ZONE_BAR_INDEX),
        rows: [stackedRow(0, '1.085', '1.0852'), stackedRow(1, '1.0852', '1.0854'), stackedRow(2, '1.0854', '1.0856')],
        buyVolume: (ROW_VOLUME * 3).toFixed(2),
        sellVolume: (ROW_VOLUME * 3).toFixed(2),
        buyTrades: ROW_TRADES * 3,
        sellTrades: ROW_TRADES * 3,
      },
    ],
  };
}

/** `Wed 21 Oct '26  21:15`: the chart's default time format for a bar time, computed here from the stub clock. */
function chartTimeLabelOf(timeMs: number): string {
  const moment = new Date(timeMs);
  const clock = `${String(moment.getUTCHours()).padStart(2, '0')}:${String(moment.getUTCMinutes()).padStart(2, '0')}`;
  const year = String(moment.getUTCFullYear()).slice(-2);
  const weekday = WEEKDAY_NAMES[moment.getUTCDay()];
  return `${weekday} ${moment.getUTCDate()} ${MONTH_NAMES[moment.getUTCMonth()]} '${year}  ${clock}`;
}

/** The bar time the host stopped reading inside, as the chart's own time format writes it. */
const INCOMPLETE_BEFORE_LABEL = chartTimeLabelOf(NEWEST_BAR_OPEN_MS);
/**
 * The notice the legend shows while the host read the window only part way in. The fixture's bars count trades
 * (`volume: 'ticks'`), and the notice says nothing about that.
 */
const EXPECTED_NOTICE = `Footprint: incomplete tick data before ${INCOMPLETE_BEFORE_LABEL}`;
/** The notice the legend shows once the host's read stopped inside the bar before the newest instead. */
const EARLIER_NOTICE = `Footprint: incomplete tick data before ${chartTimeLabelOf(PREVIOUS_BAR_OPEN_MS)}`;

/** The settings every `set_chart_footprint` call carried, oldest first, as the stub recorded them. */
async function footprintSettings(page: Page): Promise<unknown[]> {
  const invocations = await stubInvocations(page);
  return invocations.filter((entry) => entry.cmd === 'set_chart_footprint').map((entry) => entry.args.settings);
}

/** The bar style series as the dev hook shows it. */
async function barStyle(page: Page) {
  return page.evaluate(() => window.__chartTest!.barStyle());
}

/** How many points of the bar style series carry a footprint, which is one per bar the host read whole. */
async function footprintPointCount(page: Page): Promise<number> {
  return (await barStyle(page)).points.filter((point) => 'footprint' in point).length;
}

/** The footprint a point of the bar style series carries, as the dev hook copies it out of the custom series. */
interface FootprintPointState {
  readonly rows: readonly { readonly buyVolume: number }[];
}

/** How many points back from the newest a read of the series looks: the newest bar itself, and the one before it. */
const NEWEST_POINT = 0;
const OLDER_POINT = 1;
/** The frames the bars are watched for after a window read lands: the frame it lands in and the next three. */
const WATCHED_FRAMES = 3;

/** The footprint the `fromNewest`-th newest point of the bar style series carries; null while it carries none. */
async function footprintOfPoint(page: Page, fromNewest: number): Promise<FootprintPointState | null> {
  const points = (await barStyle(page)).points;
  const footprint = points.at(-1 - fromNewest)?.footprint as FootprintPointState | undefined;
  return footprint ?? null;
}

/** The volume the lowest row of the `fromNewest`-th newest point's footprint traded into the ask. */
async function rowVolumeOfPoint(page: Page, fromNewest: number): Promise<number> {
  return (await footprintOfPoint(page, fromNewest))?.rows[0]?.buyVolume ?? Number.NaN;
}

/** The volume the lowest row of the newest bar's drawn footprint traded into the ask. */
async function newestRowVolume(page: Page): Promise<number> {
  return rowVolumeOfPoint(page, NEWEST_POINT);
}

/**
 * Opens the chart on the window the write tests drive and waits until every footprint of it is drawn, returning
 * the bar style series as the dev hook first shows it.
 */
async function openFootprintWindow(page: Page) {
  const collected = await gotoWithStub(page, {
    chartFootprintEvent: TWO_BAR_FOOTPRINT_EVENT,
    chartSettingOverrides: { [EURUSD_CHART]: { barStyle: 'volumeFootprint' } },
  });
  await openChart(page);
  await expect.poll(() => footprintPointCount(page)).toBe(TWO_BAR_FOOTPRINT_EVENT.bars.length);
  return { collected, drawn: await barStyle(page) };
}

/** The notice as the page watches it: the count of the DOM writes it took since `watchNotice`. */
interface NoticeWatch {
  __noticeMutations?: number;
}

/** Counts every DOM write the notice takes from now on, so a republish of what it says must add none. */
async function watchNotice(page: Page): Promise<void> {
  await page.evaluate(() => {
    const notice = document.querySelector('.chart-footprint-notice');
    const watch = window as unknown as NoticeWatch;
    watch.__noticeMutations = 0;
    if (notice === null) {
      return;
    }
    new MutationObserver((records) => {
      watch.__noticeMutations = (watch.__noticeMutations ?? 0) + records.length;
    }).observe(notice, { childList: true, characterData: true, subtree: true });
  });
}

/** How many DOM writes the notice took since `watchNotice`. */
function noticeMutations(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as NoticeWatch).__noticeMutations ?? 0);
}

/** The bar spacing the dev hook's latest time-scale write left, in css px per bar. */
async function barSpacing(page: Page): Promise<number> {
  const spacing = await page.evaluate(() => window.__chartTest!.viewportChanges().at(-1)?.after.barSpacing);
  if (spacing === undefined) {
    throw new Error('The dev hook recorded no time-scale write to read the bar spacing from.');
  }
  return spacing;
}

/** Every pixel of a screenshot. */
function wholeImage(image: DecodedPng): PixelRegion {
  return { left: 0, right: image.width, top: 0, bottom: image.height - 1 };
}

/** The pane as one screenshot, decoded after the browser painted the frame it should show. */
async function paneImage(page: Page): Promise<DecodedPng> {
  await waitTwoAnimationFrames(page);
  return decodePng(await page.locator('.chart-host').screenshot());
}

/**
 * The lowest screenshot row the cells of the bar opening at `timeMs` paint in `colors`, which the summary under
 * them starts below. Only the bar's own columns are read, so the price axis' last-value tag and any other bar can
 * never count as a cell.
 */
async function cellsBottom(
  page: Page,
  image: DecodedPng,
  timeMs: number,
  colors: readonly PixelChannels[],
): Promise<number> {
  const barX = await barTimeX(page, timeMs);
  const region = { ...barColumns(image, barX), top: 0, bottom: image.height - 1 };
  const rows = colors.flatMap((color) => sitesPainting(image, color, region).map((site) => site.y));
  if (rows.length === 0) {
    throw new Error('The bar painted none of its cells in the fixture colours.');
  }
  return Math.max(...rows);
}

/** The part of the pane above the cells, where only the cells' own paint sits. */
function aboveCells(image: DecodedPng, boundary: number): PixelRegion {
  return { left: 0, right: image.width, top: 0, bottom: boundary - 1 };
}

/** The part of the pane under the cells, where the side totals and the summary box are written. */
function belowCells(image: DecodedPng, boundary: number): PixelRegion {
  return { left: 0, right: image.width, top: boundary + 2, bottom: image.height - 1 };
}

/**
 * Opens the chart on the saved footprint style and waits for the fixture footprint to reach its series, over the
 * stub's own window or over the recorded history a test scripts.
 */
async function openFootprintChart(page: Page, event: ChartFootprintEvent, recordedHistory?: RecordedHistory[]) {
  const collected = await gotoWithStub(page, {
    chartFootprintEvent: event,
    chartSettingOverrides: { [EURUSD_CHART]: { barStyle: 'volumeFootprint' } },
    ...(recordedHistory === undefined ? {} : { recordedHistory }),
  });
  await openChart(page);
  await expect.poll(async () => (await barStyle(page)).points.filter((point) => 'footprint' in point)).toHaveLength(1);
  return collected;
}

/** The pane's own columns of a screenshot, without the price axis the last-value label is drawn on. */
async function paneColumns(page: Page, image: DecodedPng): Promise<PixelRegion> {
  const axisWidth = await page.evaluate(() => window.__chartTest!.priceScale().axisWidth);
  return { left: 0, right: image.width - axisWidth, top: 0, bottom: image.height - 1 };
}

/** The pane's columns right of the fixture bar's body, which only a zone reaching right of it paints in its colour. */
function rightOfBar(pane: PixelRegion, barX: number): PixelRegion {
  // At the footprint zoom a body covers four fifths of the bar spacing around its x, so half a spacing clears it.
  return { ...pane, left: Math.ceil(barX + FOOTPRINT_BAR_SPACING / 2) };
}

/** The screenshot row inside the fixture cell row whose top price is `topPrice`, clear of the number in its middle. */
async function cellRowY(page: Page, topPrice: number): Promise<number> {
  return Math.floor(await panePriceY(page, topPrice)) + CELL_ROW_INSET;
}

/**
 * The screenshot columns one bar's own paint covers: half a bar spacing either side of its x, clamped to the image,
 * so that no other bar's paint can be read as this one's.
 */
function barColumns(image: DecodedPng, barX: number): Pick<PixelRegion, 'left' | 'right'> {
  // Half a spacing holds the body, which the footprint zoom draws four fifths of a spacing wide around its x.
  const half = Math.ceil(FOOTPRINT_BAR_SPACING / 2);
  const left = Math.max(0, Math.floor(barX) - half);
  return { left, right: Math.min(image.width, Math.floor(barX) + half) };
}

/** The screenshot columns one bar's own paint covers in row `y`: half a bar spacing either side of its x. */
function barRowRegion(image: DecodedPng, barX: number, y: number): PixelRegion {
  return { ...barColumns(image, barX), top: y, bottom: y };
}

/** How far one colour reaches across a screenshot row, in its screenshot columns. */
interface ColourSpan {
  readonly left: number;
  readonly right: number;
}

/** The leftmost and rightmost column of `region` that paint `color`; null while none of them does. */
function colourSpan(image: DecodedPng, color: PixelChannels, region: PixelRegion): ColourSpan | null {
  const columns = sitesPainting(image, color, region).map((site) => site.x);
  if (columns.length === 0) {
    return null;
  }
  return { left: Math.min(...columns), right: Math.max(...columns) };
}

/** The media x of the bar opening at `timeMs`, in the pixels the pane's screenshot is taken in. */
function barTimeX(page: Page, timeMs: number): Promise<number> {
  return page.evaluate((time) => window.__chartTest!.timeToX(time), timeMs);
}

/** The media x of the bar the stacked footprint belongs to, in the pixels the pane's screenshot is taken in. */
function stackedZoneBarX(page: Page): Promise<number> {
  return barTimeX(page, zoneWindowOpenMs(ZONE_BAR_INDEX));
}

/** The media y of `price`, in the pixels the pane's screenshot is taken in. */
function panePriceY(page: Page, price: number): Promise<number> {
  return page.evaluate((value) => window.__chartTest!.priceToY(value), price);
}

/** The bar prices one point of the bar style series carries, and the bar time they belong to. */
interface BarPrices {
  readonly time: number;
  readonly open: number;
  readonly close: number;
}

/** The prices and the bar time a point of the bar style series carries, or null while any of them is no number. */
function barPricesOf(point: Record<string, unknown>): BarPrices | null {
  const { time, open, close } = point;
  if (typeof time !== 'number' || typeof open !== 'number' || typeof close !== 'number') {
    return null;
  }
  return { time, open, close };
}

/**
 * One bar the host holds no footprint for, read off the pane: the span its own body paints, the candle column a
 * footprint bar keeps, and the bar's whole body width.
 */
interface PendingCandle {
  readonly body: ColourSpan;
  readonly columnWidth: number;
  readonly fullWidth: number;
}

/**
 * The newest up bar of the window whose whole body stands inside the pane, read as the candle a bar without a
 * footprint draws: the span its body paints across the middle row of that body, and the candle column a footprint bar
 * at the same bar spacing keeps. One bar alone is read, so no other bar's paint can be taken for its own.
 */
async function pendingCandle(page: Page, image: DecodedPng): Promise<PendingCandle> {
  const pane = await paneColumns(page, image);
  const fullWidth = barBodyWidth(await barSpacing(page), PANE_PIXEL_RATIO);
  const columnWidth = footprintBarColumns(0, fullWidth, PANE_PIXEL_RATIO).candle.width;
  // The newest bars are read first, since they stand past the legend the pane draws over its left side.
  for (const point of [...(await barStyle(page)).points].reverse()) {
    const bar = barPricesOf(point);
    if (bar === null || bar.close <= bar.open) {
      continue;
    }
    const barX = await barTimeX(page, bar.time * MS_PER_SECOND);
    // A bar the pane cuts off would paint a body of its own, clipped by the pane's edge, rather than the whole column.
    const standsInPane = barX - fullWidth / 2 >= pane.left && barX + fullWidth / 2 <= pane.right;
    if (!standsInPane) {
      continue;
    }
    const openY = await panePriceY(page, bar.open);
    const closeY = await panePriceY(page, bar.close);
    if (Math.abs(closeY - openY) < MIN_BODY_HEIGHT) {
      continue;
    }
    const row = barRowRegion(image, barX, Math.floor((openY + closeY) / 2));
    const body = colourSpan(image, UP_CANDLE, row);
    if (body !== null) {
      return { body, columnWidth, fullWidth };
    }
  }
  throw new Error('The pane painted no up bar body standing inside it, so no pending candle was read.');
}

/**
 * The pane rows the stacked zone spans: from the y of its highest row's upPrice to the y of its lowest row's
 * downPrice, plus the css px the edge lines above and below it paint in.
 */
function stackedZoneRows(topY: number, bottomY: number): Pick<PixelRegion, 'top' | 'bottom'> {
  // The suite's one-to-one pixel ratio keeps a css px in one device pixel, as it does for the imbalance marks.
  return { top: Math.floor(topY) - ZONE_EDGE_MARGIN, bottom: Math.ceil(bottomY) + ZONE_EDGE_MARGIN };
}

/**
 * The pane region the stacked zone paints on `image`: the fixture bar's x, the y of the run's highest upPrice and
 * lowest downPrice, and the pane's own columns, each read from the live chart rather than kept from an earlier
 * frame, since the footprint zoom and the price autoscale can settle after the style's first paint.
 */
async function stackedZoneRegion(page: Page, image: DecodedPng): Promise<PixelRegion> {
  const rows = stackedFootprintEvent().bars[0].rows;
  return {
    ...rightOfBar(await paneColumns(page, image), await stackedZoneBarX(page)),
    ...stackedZoneRows(
      await panePriceY(page, Number(rows.at(-1)!.upPrice)),
      await panePriceY(page, Number(rows[0].downPrice)),
    ),
  };
}

/** Every pixel of `region` that lies on the wash a stacked zone's fill leaves over the pane's background. */
function zoneWashes(image: DecodedPng, region: PixelRegion): PixelSite[] {
  return sitesTintedToward(image, BUY_IMBALANCE, PANE_BACKGROUND, region, MIN_ZONE_FILL_SHARE);
}

/** The start of every horizontal run of `region` that paints a stacked zone's full-colour edge. */
function zoneEdges(image: DecodedPng, region: PixelRegion): PixelSite[] {
  return horizontalRunsPainting(image, BUY_IMBALANCE, region, MIN_ZONE_EDGE_RUN);
}

test('choosing Volume footprint asks the host for the default rows and paints both cells', async ({ page }) => {
  const collected = await gotoWithStub(page, { chartFootprintEvent: FOOTPRINT_EVENT });
  await openChart(page);

  await chooseBarStyle(page, 'Volume footprint');

  await expect.poll(async () => (await footprintSettings(page))[0]).toEqual(DEFAULT_FOOTPRINT_REQUEST);
  await expect.poll(async () => (await barStyle(page)).points.filter((point) => 'footprint' in point)).toHaveLength(1);

  const image = await paneImage(page);
  const region = wholeImage(image);
  expect(horizontalRunsPainting(image, SELL_LIGHTEST, region, MIN_CELL_RUN).length).toBeGreaterThan(0);
  expect(horizontalRunsPainting(image, BUY_LIGHTEST, region, MIN_CELL_RUN).length).toBeGreaterThan(0);
  expectNoErrors(collected);
});

test('choosing Volume footprint keeps the newest bar in view when the pane shows empty space past it', async ({
  page,
}) => {
  const collected = await gotoWithStub(page, { chartFootprintEvent: FOOTPRINT_EVENT });
  await openChart(page);
  // Most of the pane is the empty future space past the newest bar.
  await page.evaluate(() => {
    const newest = window.__chartTest!.data().length - 1;
    window.__chartTest!.scrollToRange({ from: newest - 40, to: newest + 60 });
  });
  await waitTwoAnimationFrames(page);

  await chooseBarStyle(page, 'Volume footprint');

  await expect.poll(() => barSpacing(page)).toBe(FOOTPRINT_BAR_SPACING);
  const view = await page.evaluate(() => ({
    newest: window.__chartTest!.data().length - 1,
    range: window.__chartTest!.visibleRange(),
  }));
  expect(view.range).not.toBeNull();
  expect(view.newest).toBeGreaterThanOrEqual(view.range!.from);
  expect(view.newest).toBeLessThanOrEqual(view.range!.to);
  expectNoErrors(collected);
});

/** The interval code a tick chart's snapshot carries while the 10-tick interval is shown. */
const TICK_INTERVAL_CODE = 'T10';
/** How many ticks one bar of the 10-tick interval is built from. */
const TICKS_PER_TICK_BAR = 10;
/** How many tick bars the recorded ticks build, so each publishes one footprint bar. */
const TICK_BARS_DRAWN = 2;
/** How many ticks the stub records, enough for every drawn tick bar. */
const TICK_CHART_TICK_COUNT = TICKS_PER_TICK_BAR * TICK_BARS_DRAWN;
/** How many seconds before `STUB_NOW` the older drawn tick bar opens. */
const OLDER_TICK_BAR_SECONDS_BEFORE_NOW = 19;
/** How many seconds before `STUB_NOW` the newer drawn tick bar opens. */
const NEWER_TICK_BAR_SECONDS_BEFORE_NOW = 9;
/** The price every recorded tick quotes, on the fixture rows' lowest price. */
const TICK_CHART_PRICE = '1.0852';
/** The opening time of the older tick bar the host's closed footprint for a tick chart belongs to. */
const OLDER_TICK_BAR_OPEN_MS = STUB_NOW - OLDER_TICK_BAR_SECONDS_BEFORE_NOW * MS_PER_SECOND;
/** The opening time of the newer tick bar the host's forming footprint for a tick chart belongs to. */
const NEWER_TICK_BAR_OPEN_MS = STUB_NOW - NEWER_TICK_BAR_SECONDS_BEFORE_NOW * MS_PER_SECOND;

/** The recorded ticks, one a second and ending at `STUB_NOW`, that build the drawn tick bars. */
function tickChartTicks(): IndicatorTick[] {
  const ticks: IndicatorTick[] = [];
  for (let index = 0; index < TICK_CHART_TICK_COUNT; index += 1) {
    ticks.push(tickAt(STUB_NOW - (OLDER_TICK_BAR_SECONDS_BEFORE_NOW - index) * MS_PER_SECOND, TICK_CHART_PRICE));
  }
  return ticks;
}

/** The closed footprint window naming `timeframe`, its one bar standing on the older tick bar. */
function tickChartFootprintEvent(timeframe: string): ChartFootprintEvent {
  return {
    ...FOOTPRINT_EVENT,
    timeframe,
    bars: [{ ...FOOTPRINT_EVENT.bars[0], openMs: OLDER_TICK_BAR_OPEN_MS }],
  };
}

/** The forming footprint naming `timeframe`, its bar standing on the newer tick bar. */
function tickChartFormingEvent(timeframe: string): ChartFootprintFormingEvent {
  return {
    symbol: 'EURUSD',
    timeframe,
    ticksPerRow: TICKS_PER_ROW,
    bar: { ...FOOTPRINT_EVENT.bars[0], openMs: NEWER_TICK_BAR_OPEN_MS },
  };
}

/**
 * Opens a 10-tick chart the host publishes a closed and a forming footprint for, both named `timeframe`, and draws
 * the bars as volume footprints.
 */
async function openTickChartWithFootprints(page: Page, timeframe: string) {
  const collected = await gotoWithStub(page, {
    recordedTicks: [{ symbol: 'EURUSD', ticks: tickChartTicks() }],
    chartFootprintEvent: tickChartFootprintEvent(timeframe),
    chartFootprintFormingEvent: tickChartFormingEvent(timeframe),
  });
  await openChart(page);
  await chooseInterval(page, '10 ticks');
  await expect.poll(async () => await chartBars(page)).toHaveLength(TICK_BARS_DRAWN);

  await chooseBarStyle(page, 'Volume footprint');
  return collected;
}

test('a 10-tick chart draws the footprints the host publishes for its own interval', async ({ page }) => {
  const collected = await openTickChartWithFootprints(page, TICK_INTERVAL_CODE);

  await expect.poll(() => footprintPointCount(page)).toBe(TICK_BARS_DRAWN);
  expect(await footprintOfPoint(page, NEWEST_POINT)).not.toBeNull();
  expect(await footprintOfPoint(page, OLDER_POINT)).not.toBeNull();
  expectNoErrors(collected);
});

test('a 10-tick chart leaves out a footprint named for an MT5 timeframe', async ({ page }) => {
  const collected = await openTickChartWithFootprints(page, 'M5');

  await expect.poll(async () => await footprintSettings(page)).toHaveLength(1);
  await waitTwoAnimationFrames(page);
  expect(await footprintPointCount(page)).toBe(0);
  expectNoErrors(collected);
});

/**
 * Opens the chart on `event`'s footprint and screenshots the pane, with the lowest row its lightest cells paint: the
 * row every test of what is written above or below the cells measures from.
 */
async function openFootprintCells(page: Page, event: ChartFootprintEvent) {
  const collected = await openFootprintChart(page, event);
  const image = await paneImage(page);
  const boundary = await cellsBottom(page, image, NEWEST_BAR_OPEN_MS, [SELL_LIGHTEST, BUY_LIGHTEST]);
  return { collected, image, boundary };
}

test('a bar writes each side total under its column and the delta box below them', async ({ page }) => {
  const { collected, image, boundary } = await openFootprintCells(page, FOOTPRINT_EVENT);
  const above = aboveCells(image, boundary);
  const below = belowCells(image, boundary);

  // The appearance's defaults reach the series' own options, which the renderer paints from.
  expect((await barStyle(page)).options).toMatchObject(DEFAULT_FOOTPRINT_SETTINGS);

  // The two totals and the box's two lines are written under the lowest row, and nowhere above it. Twelve px text
  // is anti-aliased onto the pane background, so only its cores reach the colour exactly: each is read as the pixels
  // lying on the blend from the pane background toward its colour.
  expect(sitesTintedToward(image, SELL_TOTAL, PANE_BACKGROUND, below).length).toBeGreaterThan(0);
  expect(sitesTintedToward(image, BUY_TOTAL, PANE_BACKGROUND, below).length).toBeGreaterThan(0);
  expect(sitesTintedToward(image, DELTA_NEUTRAL, PANE_BACKGROUND, below).length).toBeGreaterThan(0);
  expect(horizontalRunsPainting(image, SUMMARY_BOX_BORDER, below, MIN_SUMMARY_BOX_RUN).length).toBeGreaterThan(0);
  expect(sitesTintedToward(image, SELL_TOTAL, PANE_BACKGROUND, above)).toEqual([]);
  expect(sitesTintedToward(image, BUY_TOTAL, PANE_BACKGROUND, above)).toEqual([]);
  expectNoErrors(collected);
});

/** Records every canvas text the pane paints from navigation on, so a test can read what the bar wrote. */
async function recordPaintedTexts(page: Page): Promise<void> {
  await observeFillText(page, () => {
    const texts: string[] = [];
    (window as unknown as { __footprintPaintedTexts: string[] }).__footprintPaintedTexts = texts;
    return (_context, text) => {
      texts.push(String(text));
    };
  });
}

/** Every canvas text recorded so far. */
function paintedTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __footprintPaintedTexts: string[] }).__footprintPaintedTexts);
}

test('a bar writes every cell number and side total, however wide', async ({ page }) => {
  // Written at the size the row height alone allows, these numbers are wider than their columns.
  const wideRowVolumes = [
    { sell: 24682, buy: 28462 },
    { sell: 28462, buy: 128462 },
  ];
  const rows = fixtureRows().map((row, index) => ({
    ...row,
    sellVolume: wideRowVolumes[index].sell.toFixed(2),
    buyVolume: wideRowVolumes[index].buy.toFixed(2),
  }));
  const buyVolume = wideRowVolumes.reduce((sum, row) => sum + row.buy, 0);
  const sellVolume = wideRowVolumes.reduce((sum, row) => sum + row.sell, 0);
  const wideEvent: ChartFootprintEvent = {
    ...FOOTPRINT_EVENT,
    bars: [
      {
        ...FOOTPRINT_EVENT.bars[0],
        rows,
        buyVolume: buyVolume.toFixed(2),
        sellVolume: sellVolume.toFixed(2),
      },
    ],
  };
  await recordPaintedTexts(page);

  const { collected } = await openFootprintCells(page, wideEvent);
  const painted = await paintedTexts(page);
  for (const { sell, buy } of wideRowVolumes) {
    expect(painted).toContain(footprintVolumeText(sell));
    expect(painted).toContain(footprintVolumeText(buy));
  }
  expect(painted).toContain(footprintVolumeText(sellVolume));
  expect(painted).toContain(footprintVolumeText(buyVolume));
  expectNoErrors(collected);
});

test('the thin candle stands free, a gap of background either side of its body', async ({ page }) => {
  const collected = await openFootprintChart(page, FOOTPRINT_EVENT);
  const image = await paneImage(page);
  const row = barRowRegion(image, await barTimeX(page, NEWEST_BAR_OPEN_MS), await cellRowY(page, ROW_PRICES[1]));

  const sell = colourSpan(image, SELL_LIGHTEST, row);
  const candle = colourSpan(image, UP_CANDLE, row);
  const buy = colourSpan(image, BUY_LIGHTEST, row);
  expect(sell).not.toBeNull();
  expect(candle).not.toBeNull();
  expect(buy).not.toBeNull();
  // The two columns stop a gap short of the candle body on either side, so it stands on the pane's own background.
  expect(candle!.left - sell!.right - 1).toBeGreaterThanOrEqual(MIN_CANDLE_GAP);
  expect(buy!.left - candle!.right - 1).toBeGreaterThanOrEqual(MIN_CANDLE_GAP);
  expectNoErrors(collected);
});

/** The row most of `sites` stand on: the one a line's dots share. */
function mostCommonRow(sites: readonly PixelSite[]): number {
  const counts = new Map<number, number>();
  for (const site of sites) {
    counts.set(site.y, (counts.get(site.y) ?? 0) + 1);
  }
  let best = sites[0]?.y ?? 0;
  for (const [y, count] of counts) {
    if (count > (counts.get(best) ?? 0)) {
      best = y;
    }
  }
  return best;
}

/** `region` narrowed to the one screenshot row `y`. */
function rowBand(region: PixelRegion, y: number): PixelRegion {
  return { ...region, top: y, bottom: y };
}

test('the value area is marked by a dotted line across the bar and past both of its columns', async ({ page }) => {
  const collected = await openFootprintChart(page, FOOTPRINT_EVENT);
  // The footprint zoom settles after the style's first paint, so the columns and the line are read only once the pane
  // draws at the spacing the renderer lays them out with.
  await expect.poll(() => barSpacing(page)).toBe(FOOTPRINT_BAR_SPACING);
  const image = await paneImage(page);
  const barX = Math.round(await barTimeX(page, NEWEST_BAR_OPEN_MS));
  const vahY = Math.round(await panePriceY(page, Number(FOOTPRINT_EVENT.bars[0].rows.at(-1)!.upPrice)));
  // The bar's columns at the pane's own zoom, and the line they carry: the overhang past the sell column's left edge
  // and the same past the buy column's right one.
  const columns = footprintBarColumns(barX, BAR_BODY_WIDTH, PANE_PIXEL_RATIO);
  const overhang = VALUE_AREA_OVERHANG * PANE_PIXEL_RATIO;
  const lineLeft = columns.sell.left - overhang;
  const lineRight = columns.buy.left + columns.buy.width + overhang;
  // Only the line's own columns are read, so the marker standing left of it is never counted as one of its dots.
  const band = {
    left: Math.max(0, lineLeft),
    right: Math.min(image.width, lineRight),
    top: vahY - VALUE_AREA_ROW_SLACK,
    bottom: vahY + VALUE_AREA_ROW_SLACK,
  };

  // The band leaves the line's row room to round either way; the row it actually stands on is the one most of its
  // dots share, so a pixel of a number or a cell edge the band also holds is never read as one of its dots.
  const row = rowBand(band, mostCommonRow(horizontalRunsPainting(image, VALUE_AREA_LINE, band, VALUE_AREA_DASH_RUN)));
  const dashes = horizontalRunsPainting(image, VALUE_AREA_LINE, row, VALUE_AREA_DASH_RUN);
  // The line is dotted rather than dashed or solid: one device px on, two off, across the bar and both overhangs.
  // Every run it paints is that one px, so the runs and the painted pixels are as many as each other.
  expect(dashes.length).toBeGreaterThanOrEqual(MIN_VALUE_AREA_DASHES);
  expect(sitesPainting(image, VALUE_AREA_LINE, row)).toHaveLength(dashes.length);
  expect(horizontalRunsPainting(image, VALUE_AREA_LINE, row, SOLID_LINE_RUN)).toEqual([]);
  const dots = dashes.map((dash) => dash.x);
  expect(dots.slice(1).every((x, index) => x - dots[index] === VALUE_AREA_DOT_PITCH)).toBe(true);
  // The dots start the overhang left of the sell column and run on to the last of them the widened line holds, which
  // reaches the overhang past the buy column.
  const lastDot = dots[dots.length - 1];
  const spanLength = lineRight - lineLeft;
  expect(dots[0]).toBe(lineLeft);
  expect(lastDot).toBe(lineLeft + VALUE_AREA_DOT_PITCH * Math.floor((spanLength - 1) / VALUE_AREA_DOT_PITCH));
  // They therefore reach further across than the bar's body, which the overhang at either end carries them.
  const spread = lastDot - dots[0];
  expect(spread).toBeGreaterThanOrEqual(BAR_BODY_WIDTH * MIN_VALUE_AREA_SPREAD_SHARE);
  expectNoErrors(collected);
});

test('an imbalanced cell is marked in the candle gap at its inner edge, in its own side colour', async ({ page }) => {
  const collected = await openFootprintChart(page, imbalancedFootprintEvent());
  // The footprint zoom settles after the style's first paint, so the columns are read only once the pane draws at the
  // spacing the renderer lays them out with.
  await expect.poll(() => barSpacing(page)).toBe(FOOTPRINT_BAR_SPACING);
  const image = await paneImage(page);
  // The bar's columns at the pane's own zoom: the sell column, the gap the thin candle leaves it, the candle, another
  // gap and the buy column.
  const barX = Math.round(await barTimeX(page, NEWEST_BAR_OPEN_MS));
  const columns = footprintBarColumns(barX, BAR_BODY_WIDTH, PANE_PIXEL_RATIO);
  const space = IMBALANCE_MARK_SPACE * PANE_PIXEL_RATIO;
  const sellEdge = columns.sell.left + columns.sell.width;
  // Three css px wide, one css px of the gap kept between each mark and its own column's inner edge: right of the
  // sell column, left of the buy one.
  const sellMark = { left: sellEdge + space, right: sellEdge + space + IMBALANCE_MARK_RUN - 1 };
  const buyMark = { left: columns.buy.left - space - IMBALANCE_MARK_RUN, right: columns.buy.left - space - 1 };
  const group = { left: columns.sell.left, right: columns.buy.left + columns.buy.width };
  // The fixture flags the sell side of its lowest row and the buy side of the row above it, so each mark is read in
  // the row of the cell it marks.
  const sellRow = await cellRowY(page, ROW_PRICES[1]);
  const buyRow = await cellRowY(page, ROW_PRICES[2]);

  // Either mark stands inside its gap, clear of the thin candle that gap belongs to.
  expect(sellMark.right).toBeLessThan(columns.candle.left);
  expect(buyMark.left).toBeGreaterThan(columns.candle.left + columns.candle.width - 1);
  // It is the only paint of its colour across the bar's whole group of columns, so no mark is left on an outer edge.
  expect(colourSpan(image, SELL_IMBALANCE, { ...group, top: sellRow, bottom: sellRow })).toEqual(sellMark);
  expect(colourSpan(image, BUY_IMBALANCE, { ...group, top: buyRow, bottom: buyRow })).toEqual(buyMark);
  expectNoErrors(collected);
});

/**
 * Opens the chart on the fixture the host read only part way in, draws its bars as volume footprints, and returns
 * the legend's incomplete-data notice once it says the read was incomplete.
 */
async function openIncompleteFootprintNotice(page: Page) {
  const collected = await gotoWithStub(page, { chartFootprintEvent: incompleteFootprintEvent() });
  await openChart(page);
  await chooseBarStyle(page, 'Volume footprint');
  const notice = page.locator('.chart-footprint-notice');
  await expect(notice).toHaveText(EXPECTED_NOTICE);
  return { collected, notice };
}

test('the legend says the data is incomplete, and clears when the style leaves', async ({ page }) => {
  const { collected, notice } = await openIncompleteFootprintNotice(page);

  await chooseBarStyle(page, 'Candles');
  // A quiet legend holds only its own spans, so the notice leaves the DOM rather than staying empty.
  await expect(notice).toHaveCount(0);
  expectNoErrors(collected);
});

test('choosing Volume footprint zooms the bars in, and leaving it restores the user zoom', async ({ page }) => {
  const collected = await gotoWithStub(page, { chartFootprintEvent: FOOTPRINT_EVENT });
  await openChart(page);
  const userSpacing = await barSpacing(page);
  expect(userSpacing).toBeLessThan(FOOTPRINT_BAR_SPACING);

  await chooseBarStyle(page, 'Volume footprint');
  await expect.poll(() => barSpacing(page)).toBe(FOOTPRINT_BAR_SPACING);

  await chooseBarStyle(page, 'Candles');
  await expect.poll(() => barSpacing(page)).toBe(userSpacing);
  expectNoErrors(collected);
});

test('a bar the host holds no footprint for draws as a plain candle', async ({ page }) => {
  const collected = await gotoWithStub(page, {
    chartSettingOverrides: { [EURUSD_CHART]: { barStyle: 'volumeFootprint' } },
  });
  await openChart(page);
  await expect.poll(async () => (await barStyle(page)).seriesType).toBe('Custom');

  const points = (await barStyle(page)).points;
  expect(points.length).toBeGreaterThan(0);
  expect(points.filter((point) => 'footprint' in point)).toEqual([]);

  const image = await paneImage(page);
  const region = wholeImage(image);
  expect(sitesPainting(image, UP_CANDLE, region).length).toBeGreaterThan(0);
  expect(horizontalRunsPainting(image, SELL_LIGHTEST, region, MIN_CELL_RUN)).toEqual([]);
  expect(horizontalRunsPainting(image, BUY_LIGHTEST, region, MIN_CELL_RUN)).toEqual([]);

  // The bar draws no plain full-body candle: its body is painted on the very candle column a footprint bar keeps its
  // own thin candle on, at that column's width, so a bar still being read lines up with the footprint bars beside it.
  const pending = await pendingCandle(page, image);
  expect(pending.body.right - pending.body.left + 1).toBe(pending.columnWidth);
  expect(pending.columnWidth).toBeLessThan(pending.fullWidth);
  expectNoErrors(collected);
});

/** Switches the app's appearance to the light theme through App settings, until the page itself is light. */
async function switchAppToLightTheme(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'App settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'App settings' });
  await dialog.getByRole('button', { name: 'Appearance', exact: true }).click();
  await dialog.getByRole('radio', { name: 'Light' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
}

test('switching the app theme keeps the footprints drawn and asks the host for nothing', async ({ page }) => {
  const { collected } = await openFootprintWindow(page);
  await expect.poll(async () => (await footprintSettings(page)).at(-1)).toEqual(DEFAULT_FOOTPRINT_REQUEST);
  const asked = await footprintSettings(page);

  await switchAppToLightTheme(page);
  await waitTwoAnimationFrames(page);

  // The light palette repaints the cells the series already holds, so no bar of the window is published again.
  expect(await footprintPointCount(page)).toBe(TWO_BAR_FOOTPRINT_EVENT.bars.length);
  expect(await footprintSettings(page)).toEqual(asked);
  expectNoErrors(collected);
});

test('a forming footprint rewrites the newest bar alone', async ({ page }) => {
  const { collected, drawn } = await openFootprintWindow(page);

  await pushEvent(page, 'chart-footprint-forming', formingFootprintEvent());
  await expect.poll(() => newestRowVolume(page)).toBe(FORMED_ROW_VOLUME);

  const after = await barStyle(page);
  expect(after.points).toHaveLength(drawn.points.length);
  // Every other bar kept the very point it was drawn with; only the forming bar's own point was written again.
  expect(after.points.slice(0, -1)).toEqual(drawn.points.slice(0, -1));
  expect(after.points.at(-1)).not.toEqual(drawn.points.at(-1));
  // One point written and no whole rewrite, so the columns of the other bars were never thrown away and redrawn.
  expect(after.writes).toEqual({ data: drawn.writes.data, update: drawn.writes.update + 1 });
  expectNoErrors(collected);
});

test('a window that lists only the complete bars keeps the forming bar footprint', async ({ page }) => {
  const { collected } = await openFootprintWindow(page);
  await pushEvent(page, 'chart-footprint-forming', formingFootprintEvent());
  await expect.poll(() => newestRowVolume(page)).toBe(FORMED_ROW_VOLUME);
  const formed = await footprintOfPoint(page, NEWEST_POINT);
  expect(formed).not.toBeNull();

  // The host's next window read still finds the newest bar forming, so it lists only the bar before it, with rows of
  // its own. The forming bar keeps the footprint its own read gave it, on the frame the window lands in and after it:
  // dropping it would redraw that bar as a plain candle until the next forming read, up to a second later.
  await pushEvent(page, 'chart-footprint', completeBarsFootprintEvent());
  for (let frame = 0; frame <= WATCHED_FRAMES; frame += 1) {
    expect(await footprintOfPoint(page, NEWEST_POINT)).toEqual(formed);
    await waitTwoAnimationFrames(page);
  }
  // The complete bar the window did list takes the window's own rows, so the newest bar alone was kept.
  expect(await rowVolumeOfPoint(page, OLDER_POINT)).toBe(REPUBLISHED_ROW_VOLUME);
  expect(await footprintPointCount(page)).toBe(TWO_BAR_FOOTPRINT_EVENT.bars.length);
  // A window another symbol publishes describes a chart that is not this one, so the kept footprint still stands.
  await pushEvent(page, 'chart-footprint', { ...completeBarsFootprintEvent(), symbol: 'NAS100' });
  expect(await footprintOfPoint(page, NEWEST_POINT)).toEqual(formed);
  expectNoErrors(collected);
});

test('a closed-bars event rewrites the bars it lists and keeps every other footprint', async ({ page }) => {
  const { collected } = await openFootprintWindow(page);
  const newest = await footprintOfPoint(page, NEWEST_POINT);
  expect(newest).not.toBeNull();
  const olderBar = footprintTrading(OLDER_FIXTURE_BAR, REPUBLISHED_ROW_VOLUME);

  await pushEvent(page, 'chart-footprint-closed', closedFootprintEvent([olderBar]));

  await expect.poll(() => rowVolumeOfPoint(page, OLDER_POINT)).toBe(REPUBLISHED_ROW_VOLUME);
  // The event lists the bar before the newest alone, so that bar takes its rows and the newest keeps the window's.
  expect(await footprintOfPoint(page, NEWEST_POINT)).toEqual(newest);
  expect(await footprintPointCount(page)).toBe(TWO_BAR_FOOTPRINT_EVENT.bars.length);
  expectNoErrors(collected);
});

test('a closed-bars event finishes the bar that was forming', async ({ page }) => {
  const { collected } = await openFootprintWindow(page);
  await pushEvent(page, 'chart-footprint-forming', formingFootprintEvent());
  await expect.poll(() => newestRowVolume(page)).toBe(FORMED_ROW_VOLUME);

  // The bar's draw finished, so the host's closed footprint for it replaces the forming one it was drawn with.
  const finishedBar = footprintTrading(NEWEST_FIXTURE_BAR, REPUBLISHED_ROW_VOLUME);
  await pushEvent(page, 'chart-footprint-closed', closedFootprintEvent([finishedBar]));

  await expect.poll(() => newestRowVolume(page)).toBe(REPUBLISHED_ROW_VOLUME);
  expectNoErrors(collected);
});

test('a closed-bars event of another symbol or timeframe changes nothing', async ({ page }) => {
  const { collected, drawn } = await openFootprintWindow(page);
  const closed = closedFootprintEvent(republishedFootprintEvent().bars);

  await pushEvent(page, 'chart-footprint-closed', { ...closed, symbol: 'NAS100' });
  await pushEvent(page, 'chart-footprint-closed', { ...closed, timeframe: 'M15' });

  await waitTwoAnimationFrames(page);
  const unchanged = await barStyle(page);
  expect(unchanged.points).toEqual(drawn.points);
  expectNoErrors(collected);
});

test('republishing the identical window rewrites no point', async ({ page }) => {
  const { collected, drawn } = await openFootprintWindow(page);

  await pushEvent(page, 'chart-footprint', TWO_BAR_FOOTPRINT_EVENT);
  const republished = await barStyle(page);
  expect(republished.writes).toEqual(drawn.writes);
  expect(republished.points).toEqual(drawn.points);

  // A window the host read with other rows does rewrite it, so the identical one wrote nothing at all.
  await pushEvent(page, 'chart-footprint', republishedFootprintEvent());
  await expect.poll(() => newestRowVolume(page)).toBe(REPUBLISHED_ROW_VOLUME);
  expect((await barStyle(page)).writes).toEqual({ data: drawn.writes.data + 1, update: drawn.writes.update });
  expectNoErrors(collected);
});

test('republishing a window the notice already shows leaves the legend alone', async ({ page }) => {
  const { collected, notice } = await openIncompleteFootprintNotice(page);
  // The footprint zoom settles after the style's first paint, so the watch starts on a chart that is at rest.
  await waitTwoAnimationFrames(page);

  await watchNotice(page);
  await pushEvent(page, 'chart-footprint', incompleteFootprintEvent());
  // Writing the text the notice already shows would take it out of the legend and put it back, re-laying the
  // whole legend out for a frame the chart then has to repaint.
  expect(await noticeMutations(page)).toBe(0);

  // A read that stopped inside another bar does rewrite the notice, so the watch was armed the whole time.
  await pushEvent(page, 'chart-footprint', {
    ...incompleteFootprintEvent(),
    incompleteBefore: PREVIOUS_BAR_OPEN_MS,
    incomplete: [PREVIOUS_BAR_OPEN_MS],
  });
  await expect(notice).toHaveText(EARLIER_NOTICE);
  expect(await noticeMutations(page)).toBeGreaterThan(0);
  expectNoErrors(collected);
});

test('leaving the style turns the host footprint off again', async ({ page }) => {
  const collected = await gotoWithStub(page, {
    chartFootprintEvent: FOOTPRINT_EVENT,
    chartSettingOverrides: { [EURUSD_CHART]: { barStyle: 'volumeFootprint' } },
  });
  await openChart(page);
  await expect.poll(async () => (await footprintSettings(page)).at(-1)).toEqual(DEFAULT_FOOTPRINT_REQUEST);

  await chooseBarStyle(page, 'Candles');

  await expect.poll(async () => (await footprintSettings(page)).at(-1)).toBeNull();
  expectNoErrors(collected);
});

/**
 * How many cell columns one row of the pane paints in `colors`: the fewest runs any painted row holds, so the
 * numbers written inside the cells cannot split one column into more.
 */
function paintedColumns(image: DecodedPng, colors: readonly PixelChannels[], region: PixelRegion): number {
  const runsPerRow = new Map<number, number>();
  for (const site of colors.flatMap((color) => horizontalRunsPainting(image, color, region, MIN_CELL_RUN))) {
    runsPerRow.set(site.y, (runsPerRow.get(site.y) ?? 0) + 1);
  }
  if (runsPerRow.size === 0) {
    return 0;
  }
  return Math.min(...runsPerRow.values());
}

test('the Symbol tab lists the footprint, imbalance and label rows with the defaults the bars are drawn with', async ({
  page,
}) => {
  const collected = await openFootprintChart(page, FOOTPRINT_EVENT);
  const dialog = await openChartSettingsTab(page, 'Symbol');

  for (const heading of ['Volume footprint', 'Imbalance', 'Labels']) {
    await expect(dialog.getByRole('heading', { name: heading, exact: true })).toBeVisible();
  }
  await expect(dialog.getByRole('button', { name: 'Row size', exact: true })).toHaveText('Auto (ATR)');
  await expect(dialog.getByRole('spinbutton', { name: 'ATR length', exact: true })).toHaveValue('14');
  // Only one of the two row widths is drawn: the manual one appears with the manual row size.
  await expect(dialog.getByRole('spinbutton', { name: 'Ticks per row', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Display', exact: true })).toHaveText('Cluster');
  await expect(dialog.getByRole('button', { name: 'Type', exact: true })).toHaveText('Buy and Sell');
  await expect(dialog.getByRole('button', { name: 'Values', exact: true })).toHaveText('Volume');
  await expect(dialog.getByRole('checkbox', { name: 'Apply gradient to background', exact: true })).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: 'Value area', exact: true })).toBeChecked();
  await expect(dialog.getByRole('spinbutton', { name: 'Value area size', exact: true })).toHaveValue('70');
  await expect(dialog.getByRole('spinbutton', { name: 'Imbalance', exact: true })).toHaveValue('300');
  await expect(dialog.getByRole('checkbox', { name: 'Highlighting', exact: true })).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: 'Stacked levels', exact: true })).not.toBeChecked();
  await expect(dialog.getByRole('spinbutton', { name: 'Levels in a stack', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('checkbox', { name: 'POC', exact: true })).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: 'Show summary info', exact: true })).toBeChecked();

  // Four shades a side, each a swatch of its own, from the lightest to the darkest.
  for (const side of ['Sell background', 'Buy background']) {
    await expect(dialog.getByRole('button', { name: new RegExp(`^${side} colour \\d$`) })).toHaveCount(4);
  }
  const sellLightest = dialog.getByRole('button', { name: 'Sell background colour 1', exact: true });
  const buyDarkest = dialog.getByRole('button', { name: 'Buy background colour 4', exact: true });
  await expect(sellLightest.locator('.color-face-fill')).toHaveCSS('background-color', 'rgb(255, 153, 160)');
  await expect(buyDarkest.locator('.color-face-fill')).toHaveCSS('background-color', 'rgb(0, 77, 64)');
  expectNoErrors(collected);
});

test('choosing Delta redraws the bar as one column where Buy and Sell drew two', async ({ page }) => {
  const collected = await openFootprintChart(page, FOOTPRINT_EVENT);

  const before = await paneImage(page);
  const beforeRegion = wholeImage(before);
  expect(paintedColumns(before, [SELL_LIGHTEST, BUY_LIGHTEST], beforeRegion)).toBe(2);

  const dialog = await openChartSettingsTab(page, 'Symbol');
  await chooseOption(dialog.getByRole('button', { name: 'Type', exact: true }), 'Delta');
  await expect.poll(async () => (await barStyle(page)).options.type).toBe('delta');
  // OK keeps the edit and closes the dialog, so the pane is read with no backdrop over it.
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toHaveCount(0);

  const after = await paneImage(page);
  const afterRegion = wholeImage(after);
  // The fixture's rows traded both sides alike, so every delta is zero: one neutral column right of the candle.
  expect(paintedColumns(after, [NEUTRAL_CELL], afterRegion)).toBe(1);
  expect(horizontalRunsPainting(after, SELL_LIGHTEST, afterRegion, MIN_CELL_RUN)).toEqual([]);
  expect(horizontalRunsPainting(after, BUY_LIGHTEST, afterRegion, MIN_CELL_RUN)).toEqual([]);
  expectNoErrors(collected);
});

test('choosing manual rows sends the host the tick count it must compute the rows with', async ({ page }) => {
  const collected = await openFootprintChart(page, FOOTPRINT_EVENT);
  const dialog = await openChartSettingsTab(page, 'Symbol');

  await chooseOption(dialog.getByRole('button', { name: 'Row size', exact: true }), 'Manual');
  const manualRequest = { ...DEFAULT_FOOTPRINT_REQUEST, rowSize: { kind: 'manual', ticksPerRow: 10 } };
  await expect.poll(async () => (await footprintSettings(page)).at(-1)).toEqual(manualRequest);

  await dialog.getByRole('spinbutton', { name: 'Ticks per row', exact: true }).fill('5');
  const tickRequest = { ...DEFAULT_FOOTPRINT_REQUEST, rowSize: { kind: 'manual', ticksPerRow: 5 } };
  await expect.poll(async () => (await footprintSettings(page)).at(-1)).toEqual(tickRequest);
  expectNoErrors(collected);
});

/** How many sites `sites` finds in the zone's rows of a fresh pane image, read against that image's own layout. */
async function zoneSiteCount(
  page: Page,
  sites: (image: DecodedPng, region: PixelRegion) => PixelSite[],
): Promise<number> {
  const image = await paneImage(page);
  return sites(image, await stackedZoneRegion(page, image)).length;
}

test('Stacked levels bands a run of buy imbalances right of its bar, and no band draws while it is off', async ({
  page,
}) => {
  const collected = await openFootprintChart(page, stackedFootprintEvent(), [
    { symbol: 'EURUSD', timeframe: 'M5', candles: zoneWindow() },
  ]);

  // The footprint zoom can still settle after the style's first paint, so no region is taken until the bar's x
  // reads the same twice in a row.
  await expect
    .poll(async () => {
      const barX = await stackedZoneBarX(page);
      await page.waitForTimeout(100);
      return barX === (await stackedZoneBarX(page));
    })
    .toBe(true);

  // The style starts with stacked levels off, so nothing in the zone's own rows right of the fixture bar carries
  // its side's colour. The rows are bounded to the zone's prices, since the whole pane height right of the bar also
  // holds the legend's notice and other paint of that colour.
  const off = await paneImage(page);
  const offRegion = await stackedZoneRegion(page, off);
  expect(zoneWashes(off, offRegion)).toEqual([]);
  expect(zoneEdges(off, offRegion)).toEqual([]);

  const dialog = await openChartSettingsTab(page, 'Symbol');
  await dialog.getByRole('checkbox', { name: 'Stacked levels', exact: true }).check();
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await barStyle(page)).options.stackedImbalance).toMatchObject({ visible: true });

  // The bar's three imbalanced rows stack into a zone, which washes the pane from the bar's right edge to the
  // pane's own edge and is edged on its top and bottom by the full colour the imbalance marks are drawn in.
  await expect.poll(() => zoneSiteCount(page, zoneWashes)).toBeGreaterThan(0);
  await expect.poll(() => zoneSiteCount(page, zoneEdges)).toBeGreaterThan(0);

  // Highlighting off takes the cells' marks away and leaves the zones, which no highlighting switch reaches.
  await openChartSettingsTab(page, 'Symbol');
  await dialog.getByRole('checkbox', { name: 'Highlighting', exact: true }).uncheck();
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await barStyle(page)).options.imbalanceHighlight).toMatchObject({ visible: false });

  await expect.poll(() => zoneSiteCount(page, zoneWashes)).toBeGreaterThan(0);
  expectNoErrors(collected);
});
