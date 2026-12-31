import { expect, test, type Page } from '@playwright/test';
import { waitTwoAnimationFrames } from './helpers/animationFrames';
import { chooseBarStyle } from './helpers/barStyleMenu';
import { decodePng, parseHexColor, pixelAt, type DecodedPng } from './helpers/pngPixels';
import { chartScopeKey, expectNoErrors, gotoWithStub, windowCandles } from './helpers/tauriStub';
import type { ChartBidAskAppearance } from '../src/features/chart/engine/surface/chartScalesAppearance';

/**
 * The bars the chart draws once its saved bar style is not candles: a second series draws every other
 * style, while the anchor candle series stays in place to carry the primitives and the price fit.
 */

/** The account the stub's bridge status and account snapshot both report. */
const ACCOUNT_KEY = '50123456@Broker-Demo';
/** One chart is one account and one symbol, which is how the backend keys its settings. */
const EURUSD_CHART = chartScopeKey(ACCOUNT_KEY, 'EURUSD');
/** The bars the stub's snapshot holds. */
const STUB_BAR_COUNT = 10;
/** The palette pair the anchor's candles are drawn in. */
const UP_COLOR = '#26a69a';
const DOWN_COLOR = '#f7525f';
/** What the anchor paints once another series draws the bars. */
const HIDDEN_COLOR = 'transparent';
/** A fill colour no default draws, so an area chart drawn with it cannot be mistaken for a default one. */
const SEEDED_FILL_TOP = '#123456';

/** Waits for the stub's bars, so both series have points whose values can be read. */
async function openChart(page: Page, barCount = STUB_BAR_COUNT): Promise<void> {
  await expect.poll(() => page.evaluate(() => window.__chartTest?.data().length ?? 0)).toBe(barCount);
}

/** The bar style series as the hook shows it. */
async function barStyle(page: Page) {
  return page.evaluate(() => window.__chartTest!.barStyle());
}

/** The bar style series' whole state, as the hook reports it right after the chart opens. */
type BarStyleState = Awaited<ReturnType<typeof barStyle>>;

/** Waits for the bar style series to be the one the library draws `seriesType` with. */
async function waitForSeriesType(page: Page, seriesType: string): Promise<void> {
  await expect.poll(async () => (await barStyle(page)).seriesType).toBe(seriesType);
}

/** The level the baseline test saves, and how closely the drawn base price has to follow its range. */
const BASELINE_LEVEL_PERCENT = 25;
const BASE_PRICE_TOLERANCE = 1e-9;

/** The prices of one bar, which the Heikin Ashi formula reads and the drawn candle points carry. */
interface BarPrices {
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
}

/** The Heikin Ashi prices the chart is expected to draw, worked out from the raw bars it holds. */
function heikinAshiPrices(bars: readonly BarPrices[]): BarPrices[] {
  const heikinAshi: BarPrices[] = [];
  for (const bar of bars) {
    const previous = heikinAshi[heikinAshi.length - 1];
    const open = previous === undefined ? (bar.open + bar.close) / 2 : (previous.open + previous.close) / 2;
    const close = (bar.open + bar.high + bar.low + bar.close) / 4;
    heikinAshi.push({ open, high: Math.max(bar.high, open, close), low: Math.min(bar.low, open, close), close });
  }
  return heikinAshi;
}

/** The label the OHLC line carries, which its close value is read out of. */
const CANDLE_LEGEND_LABEL = 'Candle OHLC';

/** The digits the chart writes prices with, read off the bar style series' own price format. */
async function priceDigits(page: Page): Promise<number> {
  const { priceFormat } = (await barStyle(page)).options;
  const precision = (priceFormat as { precision?: number } | undefined)?.precision;
  if (typeof precision !== 'number') {
    throw new Error('The bar style series carries no price format.');
  }
  return precision;
}

/** The OHLC line's close value for `close`, as the line writes it at the chart's own precision. */
async function legendCloseText(page: Page, close: number): Promise<string> {
  return `C ${close.toFixed(await priceDigits(page))}`;
}

/** The stub's window of bars with every bar 0.001 above the one before it. */
function risingCandles(count: number) {
  return windowCandles(count).map((candle, index) => {
    const lift = (price: string) => (Number(price) + index * 0.001).toFixed(4);
    return {
      ...candle,
      open: lift(candle.open),
      high: lift(candle.high),
      low: lift(candle.low),
      close: lift(candle.close),
    };
  });
}

/** How far the drawn base price sits from the saved share of the price scale's visible range. */
async function basePriceGap(page: Page, levelPercent: number): Promise<number> {
  return page.evaluate((percent) => {
    const { range } = window.__chartTest!.priceScale();
    const { baseValue } = window.__chartTest!.barStyle().options;
    if (range === null || typeof baseValue !== 'object' || baseValue === null) {
      return Number.POSITIVE_INFINITY;
    }
    const { price } = baseValue as { price?: number };
    if (typeof price !== 'number') {
      return Number.POSITIVE_INFINITY;
    }
    return Math.abs(price - (range.from + ((range.to - range.from) * percent) / 100));
  }, levelPercent);
}

/** The bars one volume candle window holds, enough that a screenshot crosses several bodies of each volume. */
const VOLUME_CANDLE_BAR_COUNT = 30;
/** The tick volume of every other bar, so neighbouring bodies differ as far as the width rule allows. */
const BUSY_TICK_VOLUME = 1000;
const QUIET_TICK_VOLUME = 10;
/** The price band every seeded bar covers, so one row of pixels crosses every body on screen. */
const SHARED_OPEN = '1.0840';
const SHARED_CLOSE = '1.0860';
const SHARED_HIGH = '1.0865';
const SHARED_LOW = '1.0835';
/** How much wider the busy body has to be than the quiet one at the setting's default 80 %. */
const WIDEST_OVER_NARROWEST = 3;
/** How far two bodies of the same width may measure apart, which rounding and clipping can nudge. */
const SAME_BODY_WIDTH_TOLERANCE = 1;
/** The rising body colour as a screenshot decodes it, and how far a blended channel may stray from it. */
const RISING_BODY_RGB = parseHexColor(UP_COLOR);
const CHANNEL_TOLERANCE = 10;
/** How many pixel rows of the body band paint the same bodies, which a one-row quote line never does. */
const MIN_BAND_ROWS = 3;

/** The stub's window of bars, every one of them rising over the same band, their volumes alternating. */
function sameBodyBandCandles(count: number) {
  return windowCandles(count).map((candle, index) => ({
    ...candle,
    open: SHARED_OPEN,
    high: SHARED_HIGH,
    low: SHARED_LOW,
    close: SHARED_CLOSE,
    tickVolume: index % 2 === 0 ? BUSY_TICK_VOLUME : QUIET_TICK_VOLUME,
    realVolume: index % 2 === 0 ? BUSY_TICK_VOLUME : QUIET_TICK_VOLUME,
  }));
}

/** Whether a screenshot pixel is the rising body colour, within the tolerance a blend may stray. */
function isRisingBody([red, green, blue]: readonly [number, number, number]): boolean {
  return (
    Math.abs(red - RISING_BODY_RGB[0]) <= CHANNEL_TOLERANCE &&
    Math.abs(green - RISING_BODY_RGB[1]) <= CHANNEL_TOLERANCE &&
    Math.abs(blue - RISING_BODY_RGB[2]) <= CHANNEL_TOLERANCE
  );
}

/** The widths of the rising bodies one row of the plot area paints, its outermost runs left out. */
function risingBodyWidthsOfRow(image: DecodedPng, row: number, scanWidth: number): number[] {
  const widths: number[] = [];
  let runStart = -1;
  for (let column = 0; column <= scanWidth; column += 1) {
    const inBody = column < scanWidth && isRisingBody(pixelAt(image, column, row));
    if (inBody && runStart < 0) {
      runStart = column;
    }
    if (!inBody && runStart >= 0) {
      widths.push(column - runStart);
      runStart = -1;
    }
  }
  // A body at either end of the row can be cut by the pane's edge or by the price scale drawn over it.
  return widths.slice(1, -1);
}

/**
 * The widths of the bodies painted along a row of the band they all share. A row only counts when at least
 * MIN_BAND_ROWS rows paint the same number of body pixels, which leaves out the one-pixel dotted quote
 * lines: their dashes add up-coloured pixels between the bodies on their own row only.
 */
function drawnBodyWidths(image: DecodedPng, scanWidth: number): number[] {
  const rows = Array.from({ length: image.height }, (_, row) => risingBodyWidthsOfRow(image, row, scanWidth));
  const pixelsPerRow = rows.map((widths) => widths.reduce((painted, width) => painted + width, 0));
  let widthsOfBandRow: number[] = [];
  let bandRowBodyPixels = 0;
  for (const [row, bodyPixels] of pixelsPerRow.entries()) {
    const rowsWithSamePixels = pixelsPerRow.filter((pixels) => pixels === bodyPixels).length;
    if (bodyPixels > bandRowBodyPixels && rowsWithSamePixels >= MIN_BAND_ROWS) {
      bandRowBodyPixels = bodyPixels;
      widthsOfBandRow = rows[row] ?? [];
    }
  }
  return widthsOfBandRow;
}

/** The body widths one screenshot of the chart host's plot area measures right now, excluding the price scale. */
async function paneBodyWidths(page: Page): Promise<number[]> {
  await waitTwoAnimationFrames(page);
  const host = page.locator('.chart-host');
  const hostBox = await host.boundingBox();
  const plotBox = await host.locator('table tr').first().locator('td').nth(1).boundingBox();
  const image = decodePng(await host.screenshot());
  const scale = hostBox && hostBox.width > 0 ? image.width / hostBox.width : 1;
  const plotRight = hostBox && plotBox ? Math.floor((plotBox.x + plotBox.width - hostBox.x) * scale) : image.width;
  return drawnBodyWidths(image, Math.min(image.width, Math.max(0, plotRight)));
}

/** Waits for the pane to paint its bodies, then reports the widths one screenshot of it measures. */
async function paintedBodyWidths(page: Page): Promise<number[]> {
  await expect.poll(async () => (await paneBodyWidths(page)).length).toBeGreaterThan(0);
  return paneBodyWidths(page);
}

test('a default chart draws its candles on the anchor series and nothing else', async ({ page }) => {
  const collected = await gotoWithStub(page);
  await openChart(page);

  const state = await barStyle(page);
  expect(state.style).toBe('candles');
  expect(state.seriesType).toBeNull();
  expect(state.points).toEqual([]);

  const colors = await page.evaluate(() => window.__chartTest!.candles().colors);
  expect(colors.upColor).toBe(UP_COLOR);
  expect(colors.downColor).toBe(DOWN_COLOR);
  expect(colors.borderVisible).toBe(false);
  expect(colors.wickVisible).toBe(true);
  expectNoErrors(collected);
});

test('a chart saved on the line style plots every close on a line and empties the anchor', async ({ page }) => {
  const collected = await gotoWithStub(page, { chartSettingOverrides: { [EURUSD_CHART]: { barStyle: 'line' } } });
  await openChart(page);
  await waitForSeriesType(page, 'Line');

  const drawn = await page.evaluate(() => ({
    closes: window.__chartTest!.data().map((bar) => bar.close),
    values: window.__chartTest!.barStyle().points.map((point) => point.value),
    colors: window.__chartTest!.candles().colors,
  }));

  expect(drawn.values).toEqual(drawn.closes);
  expect(drawn.colors.upColor).toBe(HIDDEN_COLOR);
  expect(drawn.colors.downColor).toBe(HIDDEN_COLOR);
  expect(drawn.colors.borderVisible).toBe(false);
  expect(drawn.colors.wickVisible).toBe(false);
  expectNoErrors(collected);
});

test('a chart saved on the step line style draws the line in steps', async ({ page }) => {
  const collected = await gotoWithStub(page, { chartSettingOverrides: { [EURUSD_CHART]: { barStyle: 'stepLine' } } });
  await openChart(page);
  await waitForSeriesType(page, 'Line');

  const state = await barStyle(page);
  expect(state.style).toBe('stepLine');
  // LineType.WithSteps, which the library numbers 1.
  expect(state.options.lineType).toBe(1);
  expectNoErrors(collected);
});

test('the bars style saved with HLC bars leaves the open out', async ({ page }) => {
  const collected = await gotoWithStub(page, {
    chartSettingOverrides: { [EURUSD_CHART]: { barStyle: 'bars', barStyles: { bars: { hlcBars: true } } } },
  });
  await openChart(page);
  await waitForSeriesType(page, 'Bar');

  expect((await barStyle(page)).options.openVisible).toBe(false);
  expectNoErrors(collected);
});

test('a chart saved on the columns style draws a histogram', async ({ page }) => {
  const collected = await gotoWithStub(page, { chartSettingOverrides: { [EURUSD_CHART]: { barStyle: 'columns' } } });
  await openChart(page);
  await waitForSeriesType(page, 'Histogram');

  expect((await barStyle(page)).style).toBe('columns');
  expectNoErrors(collected);
});

test('the area style fills in the colours the chart was saved with', async ({ page }) => {
  const collected = await gotoWithStub(page, {
    chartSettingOverrides: { [EURUSD_CHART]: { barStyle: 'area', barStyles: { area: { fillTop: SEEDED_FILL_TOP } } } },
  });
  await openChart(page);
  await waitForSeriesType(page, 'Area');

  expect((await barStyle(page)).options.topColor).toBe(SEEDED_FILL_TOP);
  expectNoErrors(collected);
});

test('the heikin ashi style draws the candle series on the heikin ashi prices', async ({ page }) => {
  const collected = await gotoWithStub(page, {
    chartSettingOverrides: { [EURUSD_CHART]: { barStyle: 'heikinAshi' } },
  });
  await openChart(page);
  await waitForSeriesType(page, 'Candlestick');

  const drawn = await page.evaluate(() => ({
    bars: window.__chartTest!.data(),
    points: window.__chartTest!.barStyle().points,
    colors: window.__chartTest!.candles().colors,
  }));
  const expected = heikinAshiPrices(drawn.bars);

  expect(drawn.points).toHaveLength(expected.length);
  for (const [index, heikinAshiBar] of expected.entries()) {
    const point = drawn.points[index];
    expect(point?.open).toBeCloseTo(heikinAshiBar.open, 10);
    expect(point?.high).toBeCloseTo(heikinAshiBar.high, 10);
    expect(point?.low).toBeCloseTo(heikinAshiBar.low, 10);
    expect(point?.close).toBeCloseTo(heikinAshiBar.close, 10);
  }
  expect(drawn.colors.upColor).toBe(HIDDEN_COLOR);
  expect(drawn.colors.downColor).toBe(HIDDEN_COLOR);
  expectNoErrors(collected);
});

/**
 * Opens the chart on Heikin Ashi with its saved settings and any other saved override, such as the Bid and ask
 * setting, and reads its raw bars and its series' state.
 */
async function openHeikinAshi(
  page: Page,
  heikinAshiSettings: Record<string, unknown> = {},
  otherSettings: Record<string, unknown> = {},
) {
  const collected = await gotoWithStub(page, {
    chartSettingOverrides: {
      [EURUSD_CHART]: {
        barStyle: 'heikinAshi',
        barStyles: { heikinAshi: heikinAshiSettings },
        ...otherSettings,
      },
    },
  });
  await openChart(page);
  await waitForSeriesType(page, 'Candlestick');
  const bars = await page.evaluate(() => window.__chartTest!.data());
  return { collected, bars, state: await barStyle(page) };
}

/** Expects the series itself to label nothing on the price scale and the legend to print `lastClose`. */
async function expectLegendPrintsLastClose(page: Page, state: BarStyleState, lastClose: number): Promise<void> {
  expect(state.options.lastValueVisible).toBe(false);
  expect(state.options.priceLineVisible).toBe(false);
  await expect(page.getByLabel(CANDLE_LEGEND_LABEL)).toContainText(await legendCloseText(page, lastClose));
}

test('the heikin ashi legend prints the drawn prices while real prices are off the price scale', async ({ page }) => {
  const { collected, bars, state } = await openHeikinAshi(page);
  const drawn = heikinAshiPrices(bars);

  // Unticked by default, so the legend prints the drawn bar. The series labels nothing itself: the Bid tag
  // and its line mark the Heikin Ashi close instead.
  await expectLegendPrintsLastClose(page, state, drawn[drawn.length - 1]!.close);
  expectNoErrors(collected);
});

test('the heikin ashi legend prints the real prices once the real prices are on the price scale', async ({ page }) => {
  const { collected, bars, state } = await openHeikinAshi(page, { realPricesOnPriceScale: true });

  // Ticked: the price scale and the line keep the real MT5 prices.
  await expectLegendPrintsLastClose(page, state, bars[bars.length - 1]!.close);
  expectNoErrors(collected);
});

/** The Bid and ask setting the quote cases save: both its drawings on, in colours no default draws. */
const SAVED_QUOTE: ChartBidAskAppearance = { mode: 'lineAndLabel', bid: '#112233', ask: '#445566' };

/** The quote as the chart draws it now: whether its lines and its tags are on, and the colours it gave them. */
async function drawnQuote(page: Page) {
  return page.evaluate(() => window.__chartTest!.scales().bidAsk);
}

/** The real Bid and Ask the bridge sent, and where the chart draws them: on the Heikin Ashi close, or not. */
async function quotePrices(page: Page) {
  return page.evaluate(() => window.__chartTest!.quotePrices());
}

/** Waits for the stub's quote, then expects the pair drawn exactly on the real Bid and Ask. */
async function expectQuoteOnRealPrices(page: Page): Promise<void> {
  await expect.poll(async () => (await quotePrices(page)).real.bid).toBeDefined();
  const { real, drawn } = await quotePrices(page);
  expect({ bid: drawn.bid, ask: drawn.ask }).toEqual({ bid: real.bid, ask: real.ask });
}

/** Opens the chart on Heikin Ashi with the saved Bid and ask setting, and reads what the stub collected. */
async function openHeikinAshiWithSavedQuote(page: Page) {
  const { collected } = await openHeikinAshi(page, {}, { scales: { bidAsk: SAVED_QUOTE } });
  return collected;
}

test('a heikin ashi chart draws the Bid and Ask on its own close while real prices are off the scale', async ({
  page,
}) => {
  const collected = await openHeikinAshiWithSavedQuote(page);

  // Both are drawn, in the colours the saved Bid and ask setting gives them.
  expect(await drawnQuote(page)).toMatchObject({
    linesVisible: true,
    labelsVisible: true,
    bid: SAVED_QUOTE.bid,
    ask: SAVED_QUOTE.ask,
  });
  // The pair waits for the stub's quote, and is then drawn on the newest Heikin Ashi close.
  await expect.poll(async () => (await quotePrices(page)).real.bid).toBeDefined();
  const { real, drawn, bars } = await page.evaluate(() => {
    const quote = window.__chartTest!.quotePrices();
    return { real: quote.real, drawn: quote.drawn, bars: window.__chartTest!.data() };
  });

  expect(drawn.bid).toBeCloseTo(heikinAshiPrices(bars).at(-1)!.close, 10);
  // Only the two prices move onto the Heikin Ashi scale: the spread stays the real one.
  expect(drawn.ask! - drawn.bid!).toBeCloseTo(real.ask! - real.bid!, 10);
  expectNoErrors(collected);
});

test('the Bid and Ask lines and tags come back once the real prices are on the price scale', async ({ page }) => {
  const { collected } = await openHeikinAshi(
    page,
    { realPricesOnPriceScale: true },
    { scales: { bidAsk: SAVED_QUOTE } },
  );

  expect(await drawnQuote(page)).toMatchObject({ linesVisible: true, labelsVisible: true });
  // Ticked, the axis keeps the real prices, so the pair stays exactly where the bridge put it.
  await expectQuoteOnRealPrices(page);
  expectNoErrors(collected);
});

test('the Bid and Ask return to the real prices when the chart stops drawing Heikin Ashi', async ({ page }) => {
  const collected = await openHeikinAshiWithSavedQuote(page);
  // The Heikin Ashi chart draws both, marking its own close rather than the real Bid and Ask.
  expect(await drawnQuote(page)).toMatchObject({ linesVisible: true, labelsVisible: true });

  await chooseBarStyle(page, 'Candles');

  await expectQuoteOnRealPrices(page);
  expectNoErrors(collected);
});

test('a chart saved on the volume candles style draws each bar as a custom series candle', async ({ page }) => {
  const collected = await gotoWithStub(page, {
    chartSettingOverrides: { [EURUSD_CHART]: { barStyle: 'volumeCandles' } },
  });
  await openChart(page);
  await waitForSeriesType(page, 'Custom');

  const drawn = await page.evaluate(() => ({
    volumes: window.__chartTest!.data().map((bar) => ('volume' in bar ? bar.volume : undefined)),
    state: window.__chartTest!.barStyle(),
    colors: window.__chartTest!.candles().colors,
  }));

  expect(drawn.state.style).toBe('volumeCandles');
  expect(drawn.state.points).toHaveLength(STUB_BAR_COUNT);
  expect(drawn.state.points.map((point) => point.volume)).toEqual(drawn.volumes);
  expect(drawn.colors.upColor).toBe(HIDDEN_COLOR);
  expect(drawn.colors.downColor).toBe(HIDDEN_COLOR);
  expectNoErrors(collected);
});

test('a chart saved on the high-low style draws a custom series holding each bar range', async ({ page }) => {
  const collected = await gotoWithStub(page, {
    chartSettingOverrides: { [EURUSD_CHART]: { barStyle: 'highLow' } },
  });
  await openChart(page);
  await waitForSeriesType(page, 'Custom');

  const drawn = await page.evaluate(() => ({
    bars: window.__chartTest!.data(),
    state: window.__chartTest!.barStyle(),
  }));

  expect(drawn.state.style).toBe('highLow');
  expect(drawn.state.points).toHaveLength(STUB_BAR_COUNT);
  expect(drawn.state.points.map((point) => point.high)).toEqual(drawn.bars.map((bar) => bar.high));
  expect(drawn.state.points.map((point) => point.low)).toEqual(drawn.bars.map((bar) => bar.low));
  expectNoErrors(collected);
});

test('the baseline turns its fill at the saved share of the visible price range', async ({ page }) => {
  const collected = await gotoWithStub(page, {
    // Each bar sits higher than the one before, so a narrower window of bars spans another price range.
    historyByTimeframe: { M5: risingCandles(STUB_BAR_COUNT) },
    chartSettingOverrides: {
      [EURUSD_CHART]: { barStyle: 'baseline', barStyles: { baseline: { baseLevel: BASELINE_LEVEL_PERCENT } } },
    },
  });
  await openChart(page);
  await waitForSeriesType(page, 'Baseline');

  await expect.poll(() => basePriceGap(page, BASELINE_LEVEL_PERCENT)).toBeLessThan(BASE_PRICE_TOLERANCE);

  // The chart opens with auto scale on, so the scale keeps following the visible bars.
  await expect.poll(() => page.evaluate(() => window.__chartTest!.priceScale().autoScale)).toBe(true);
  await expect.poll(() => basePriceGap(page, BASELINE_LEVEL_PERCENT)).toBeLessThan(BASE_PRICE_TOLERANCE);

  const rangeBefore = await page.evaluate(() => window.__chartTest!.priceScale().range);
  // Scrolls the window onto another span of bars: another visible range, so another base price.
  await page.evaluate(() => window.__chartTest!.scrollToRange({ from: 2, to: 6 }));

  await expect.poll(() => page.evaluate(() => window.__chartTest!.priceScale().range)).not.toEqual(rangeBefore);
  await expect.poll(() => basePriceGap(page, BASELINE_LEVEL_PERCENT)).toBeLessThan(BASE_PRICE_TOLERANCE);
  expectNoErrors(collected);
});

/** Opens a chart of alternating-volume bars on the volume candles style and measures the bodies it paints. */
async function volumeCandleBodyWidths(page: Page, savedSettings: object): Promise<number[]> {
  const collected = await gotoWithStub(page, {
    historyByTimeframe: { M5: sameBodyBandCandles(VOLUME_CANDLE_BAR_COUNT) },
    chartSettingOverrides: { [EURUSD_CHART]: { barStyle: 'volumeCandles', ...savedSettings } },
  });
  await openChart(page, VOLUME_CANDLE_BAR_COUNT);
  await waitForSeriesType(page, 'Custom');

  const widths = await paintedBodyWidths(page);

  expect(widths.length, 'no rising body of the up colour was found in the pane').toBeGreaterThan(1);
  expectNoErrors(collected);
  return widths;
}

test('the volume candles draw a quiet bar narrower than the busiest one on screen', async ({ page }) => {
  const widths = await volumeCandleBodyWidths(page, {});

  expect(Math.max(...widths)).toBeGreaterThanOrEqual(WIDEST_OVER_NARROWEST * Math.min(...widths));
});

test('a width sensitivity of zero draws every volume candle body at the full width', async ({ page }) => {
  const widths = await volumeCandleBodyWidths(page, { barStyles: { volumeCandles: { widthSensitivity: 0 } } });

  expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(SAME_BODY_WIDTH_TOLERANCE);
});
