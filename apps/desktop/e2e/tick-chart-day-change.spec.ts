import { expect, test, type Page } from '@playwright/test';
import { openChart } from './helpers/openChart';
import { eurusd, openRangeChart, RANGE_LABEL, SMALL_FEED } from './helpers/rangeChart';
import { RecordingSeriesSource } from './helpers/recordingSeriesSource';
import { chartBars, chooseTypedInterval, invocationsOf } from './helpers/tickChartPage';
import {
  STUB_NOW,
  chartScopeKey,
  expectNoErrors,
  gotoWithStub,
  setIndicatorSeriesUnavailable,
  windowCandles,
  type RecordedHistory,
} from './helpers/tauriStub';
import type { Candle } from '../src/shared/bridge/types';
import type {
  IndicatorSeriesAnswer,
  IndicatorSeriesQuery,
} from '../src/features/chart/engine/indicators/indicatorSeriesSource';
import { brokerDayStartSeconds, formatPriceChange } from '../src/features/chart/engine/legend/legendValues';
import { PreviousDailyClose } from '../src/features/chart/engine/legend/previousDailyClose';
import { INITIAL_HISTORY_SYNC_TIMEOUT_MS } from '../src/shared/bridge/config';
import { MS_PER_SECOND, SECONDS_PER_DAY, SECONDS_PER_HOUR } from '../src/shared/time/units';

/**
 * The last day change of a chart built from ticks: its previous close is the host's daily candle, read
 * once per symbol and broker day and asked again whenever the host refuses or never answers the read.
 */

const SYMBOL = 'EURUSD';
const OTHER_SYMBOL = 'GBPUSD';
const ACCOUNT_KEY = '50123456@Broker-Demo';
const EURUSD_CHART = chartScopeKey(ACCOUNT_KEY, SYMBOL);
const FIRST_DAY = 10 * SECONDS_PER_DAY;
const SECOND_DAY = 11 * SECONDS_PER_DAY;
const THIRD_DAY = 12 * SECONDS_PER_DAY;
/** The close the stub's daily candle holds, and the same price as a bridge decimal string. */
const DAILY_CLOSE = 1.08;
const DAILY_CLOSE_TEXT = '1.08000';
const OTHER_CLOSE_TEXT = '1.09000';
/** The digits the stub's EURUSD prices carry, which the legend writes them with. */
const PRICE_DIGITS = 5;
/** Open and high of a daily candle whose low is above them, which the render barrier refuses. */
const IMPOSSIBLE_HIGH = '1.00000';
const IMPOSSIBLE_LOW = '2.00000';
/** The daily candle a unit test answers with; its time decides nothing, the answer's anchor does. */
const DAILY_CANDLE_MS = FIRST_DAY * MS_PER_SECOND;
/** Bars of the M5 record that stands in for the chart's own opening window. */
const OPENING_M5_CANDLES = 10;
/** The day before the stub clock's broker day, which the range chart's own bars never reach. */
const YESTERDAY_MS = (brokerDayStartSeconds(STUB_NOW / MS_PER_SECOND) - SECONDS_PER_DAY) * MS_PER_SECOND;
/** A little past the sync timeout, so the retry an ask scheduled is due after the jump. */
const RETRY_FORWARD_MS = INITIAL_HISTORY_SYNC_TIMEOUT_MS + MS_PER_SECOND;
/** The read itself and the one retry the jump lets through. */
const D1_ASKS_AFTER_RETRY = 2;
/** The one ask that reaches the stub after the page swallowed the read itself. */
const D1_ASKS_AFTER_SWALLOWED_READ = 1;
/** The global the page exposes to count the daily asks it swallowed before they reached the stub. */
const SWALLOWED_DAILY_ASKS_KEY = '__swallowedDailyAsks';

/** A history page as the host answers it: the anchor it echoes and the candles oldest first. */
function pageOf(beforeMs: number | null, candles: readonly Candle[]): IndicatorSeriesAnswer {
  return { kind: 'page', beforeMs, complete: true, candles };
}

/** A daily candle on the stub's own candle shape, closing on `close`. */
function dailyCandle(timeMs: number, close: string, overrides: Partial<Candle> = {}): Candle {
  const [shaped] = windowCandles(1);
  if (shaped === undefined) {
    throw new Error('The stub builds no candle.');
  }
  return { ...shaped, timeMs, open: close, high: close, low: close, close, ...overrides };
}

/**
 * A source that hands an answer to the listener of the key it was asked under. The listener outlives its
 * unsubscribe, so a test can deliver an answer the host had already queued.
 */
class FakeSeriesSource extends RecordingSeriesSource {
  override subscribe(key: string, listener: (answer: IndicatorSeriesAnswer) => void): () => void {
    super.subscribe(key, listener);
    return () => undefined;
  }

  answer(key: string, answer: IndicatorSeriesAnswer): void {
    this.listeners.get(key)?.(answer);
  }

  get lastQuery(): IndicatorSeriesQuery {
    const query = this.queries[this.queries.length - 1];
    if (query === undefined) {
      throw new Error('The source was asked nothing.');
    }
    return query;
  }
}

/** A source that answers inside the request, as a host holding the daily candle already does. */
class InstantSeriesSource extends FakeSeriesSource {
  override request(query: IndicatorSeriesQuery): void {
    super.request(query);
    this.answer(query.key, pageOf(query.beforeMs, [dailyCandle(DAILY_CANDLE_MS, DAILY_CLOSE_TEXT)]));
  }
}

/** The source, the reader and the reported change count of one daily read. */
interface DailyRead {
  source: FakeSeriesSource;
  previous: PreviousDailyClose;
  changeCount(): number;
}

/** One daily read under test: its fake source, the reader and the number of changes it reported. */
function openDailyRead(source: FakeSeriesSource = new FakeSeriesSource()): DailyRead {
  let changes = 0;
  const previous = new PreviousDailyClose(source, () => {
    changes += 1;
  });
  return { source, previous, changeCount: () => changes };
}

/** A daily read of the stub symbol's second day, with the ask it made for that day's close. */
interface SecondDayRead extends DailyRead {
  query: IndicatorSeriesQuery;
}

/** A daily read of the stub symbol's second day, asking the host for that day's close. */
function openSecondDayRead(): SecondDayRead {
  const dailyRead = openDailyRead();
  dailyRead.previous.closeBefore(SYMBOL, SECOND_DAY);
  return { ...dailyRead, query: dailyRead.source.lastQuery };
}

/** A daily read of the stub symbol's second day whose ask the host has refused. */
function refuseSecondDayRead(): SecondDayRead {
  const dailyRead = openSecondDayRead();
  dailyRead.source.answer(dailyRead.query.key, { kind: 'unavailable' });
  return dailyRead;
}

/** Expects the second-day read to keep no close, report no change and have asked the host only once. */
function expectSecondDayUnsettled(dailyRead: DailyRead): void {
  expect(dailyRead.previous.closeBefore(SYMBOL, SECOND_DAY)).toBeNull();
  expect(dailyRead.changeCount()).toBe(0);
  expect(dailyRead.source.queries).toHaveLength(1);
}

/** Answers `query` with a daily page closing on `close`, as the host hands one back. */
function answerDailyPage(source: FakeSeriesSource, query: IndicatorSeriesQuery, close = DAILY_CLOSE_TEXT): void {
  source.answer(query.key, pageOf(query.beforeMs, [dailyCandle(DAILY_CANDLE_MS, close)]));
}

/** Answers the source's last query with a daily page. */
function answerLastQuery(source: FakeSeriesSource): void {
  answerDailyPage(source, source.lastQuery);
}

test('the daily read asks one daily bar before the broker day of the newest bar', () => {
  const { source, previous } = openDailyRead();

  expect(previous.closeBefore(SYMBOL, SECOND_DAY + SECONDS_PER_HOUR)).toBeNull();

  const query = source.lastQuery;
  expect(query.symbol).toBe(SYMBOL);
  expect(query.timeframe).toBe('D1');
  expect(query.bars).toBe(1);
  expect(query.beforeMs).toBe(SECOND_DAY * MS_PER_SECOND);
  // Neither the symbol nor a dot may travel in a key, which the host accepts only from its own alphabet.
  expect(query.key).toMatch(/^[A-Za-z0-9_:-]{1,64}$/);
  previous.destroy();
});

test('the answered daily close is held and the readout is told once', () => {
  const { source, previous, changeCount } = openDailyRead();
  previous.closeBefore(SYMBOL, SECOND_DAY);

  answerLastQuery(source);

  expect(changeCount()).toBe(1);
  expect(previous.closeBefore(SYMBOL, SECOND_DAY + SECONDS_PER_HOUR)).toBe(DAILY_CLOSE);
  expect(changeCount()).toBe(1);
  previous.destroy();
});

test('a second bar of the same symbol and broker day asks for nothing more', () => {
  const { source, previous } = openDailyRead();

  previous.closeBefore(SYMBOL, SECOND_DAY);
  previous.closeBefore(SYMBOL, SECOND_DAY + SECONDS_PER_HOUR);

  expect(source.queries).toHaveLength(1);
  previous.destroy();
});

test('a new day and a new symbol each ask again, and the answer the old read still owed is ignored', () => {
  const { source, previous, changeCount } = openDailyRead();

  previous.closeBefore(SYMBOL, SECOND_DAY);
  const earlierDayRead = source.lastQuery;
  previous.closeBefore(SYMBOL, THIRD_DAY);
  const laterDayRead = source.lastQuery;
  expect(laterDayRead.key).not.toBe(earlierDayRead.key);
  expect(source.queries).toHaveLength(2);

  answerDailyPage(source, earlierDayRead);
  expect(changeCount()).toBe(0);
  expect(previous.closeBefore(SYMBOL, THIRD_DAY)).toBeNull();

  answerDailyPage(source, laterDayRead);
  expect(changeCount()).toBe(1);

  previous.closeBefore(OTHER_SYMBOL, THIRD_DAY);
  expect(source.queries).toHaveLength(3);
  expect(source.lastQuery.symbol).toBe(OTHER_SYMBOL);
  previous.destroy();
});

const unreadableDailyPages = [
  { label: 'an empty daily page means there is no earlier day and asks nothing more', candles: [] },
  {
    label: 'a daily candle the render barrier refuses means there is no earlier day either',
    candles: [dailyCandle(DAILY_CANDLE_MS, DAILY_CLOSE_TEXT, { high: IMPOSSIBLE_HIGH, low: IMPOSSIBLE_LOW })],
  },
];

for (const { label, candles } of unreadableDailyPages) {
  test(label, () => {
    const dailyRead = openSecondDayRead();

    dailyRead.source.answer(dailyRead.query.key, pageOf(dailyRead.query.beforeMs, candles));

    expectSecondDayUnsettled(dailyRead);
    dailyRead.previous.destroy();
  });
}

test('a daily page anchored on another day is not taken', () => {
  const dailyRead = openSecondDayRead();
  const anotherDayPage = pageOf(FIRST_DAY * MS_PER_SECOND, [dailyCandle(DAILY_CANDLE_MS, DAILY_CLOSE_TEXT)]);

  dailyRead.source.answer(dailyRead.query.key, anotherDayPage);

  expect(dailyRead.previous.closeBefore(SYMBOL, SECOND_DAY)).toBeNull();
  expect(dailyRead.changeCount()).toBe(0);
  dailyRead.previous.release();
});

test('a refused daily read keeps the close unread and reports no change', () => {
  const dailyRead = refuseSecondDayRead();

  // The refusal leaves the retry the ask already scheduled as the read's only next ask.
  expectSecondDayUnsettled(dailyRead);
  dailyRead.previous.release();
});

test('a refused daily read does not ask again at once', () => {
  const dailyRead = refuseSecondDayRead();

  expect(dailyRead.previous.closeBefore(SYMBOL, SECOND_DAY + SECONDS_PER_HOUR)).toBeNull();
  expect(dailyRead.source.queries).toHaveLength(1);
  dailyRead.previous.release();
});

test('a daily answer handed back inside the request is held at once', () => {
  const { previous, changeCount } = openDailyRead(new InstantSeriesSource());

  expect(previous.closeBefore(SYMBOL, SECOND_DAY)).toBe(DAILY_CLOSE);
  expect(changeCount()).toBe(1);
});

test('a released read forgets its close and ignores the answer it still owed', () => {
  const { source, previous, changeCount } = openDailyRead();
  previous.closeBefore(SYMBOL, SECOND_DAY);
  const query = source.lastQuery;
  answerDailyPage(source, query);
  expect(previous.closeBefore(SYMBOL, SECOND_DAY)).toBe(DAILY_CLOSE);

  previous.release();
  answerDailyPage(source, query, OTHER_CLOSE_TEXT);

  expect(changeCount()).toBe(1);
  // The forgotten day reads again from scratch, holding nothing of the read it replaced.
  expect(previous.closeBefore(SYMBOL, SECOND_DAY)).toBeNull();
  expect(source.queries).toHaveLength(2);
  previous.destroy();
});

test('a destroyed read starts none and heeds no answer', () => {
  const { source, previous, changeCount } = openDailyRead();
  previous.closeBefore(SYMBOL, SECOND_DAY);
  const query = source.lastQuery;

  previous.destroy();
  answerDailyPage(source, query);

  expect(changeCount()).toBe(0);
  expect(previous.closeBefore(SYMBOL, SECOND_DAY)).toBeNull();
  expect(source.queries).toHaveLength(1);
});

/** The chart's opening window, then the daily candle the host holds for an earlier broker day. */
function dailyHistory(): RecordedHistory[] {
  return [
    { symbol: SYMBOL, timeframe: 'M5', candles: windowCandles(OPENING_M5_CANDLES) },
    { symbol: SYMBOL, timeframe: 'D1', candles: [dailyCandle(YESTERDAY_MS, DAILY_CLOSE_TEXT)] },
  ];
}

/** The indicator-series reads the stub was asked for that want a daily candle. */
async function dailyAskCount(page: Page): Promise<number> {
  const calls = await invocationsOf(page, 'request_indicator_series');
  return calls.filter((call) => call.args.timeframe === 'D1').length;
}

/** Advances the stub clock past the sync timeout until the host was asked for a daily candle `expected` times. */
async function waitForDailyAsks(page: Page, expected: number): Promise<void> {
  await expect
    .poll(
      async () => {
        await page.clock.fastForward(RETRY_FORWARD_MS);
        await page.clock.resume();
        return dailyAskCount(page);
      },
      // Each turn gives the page real time to answer, so a retry scheduled after an earlier jump is read.
      { intervals: [100, 200, 500, 500, 1000], timeout: 15_000 },
    )
    .toBe(expected);
}

/** Drops the page's first daily series ask before it reaches the host, as a host that never answers would. */
async function swallowFirstDailyAsk(page: Page): Promise<void> {
  await page.addInitScript((counterKey) => {
    let swallowed = 0;
    Object.defineProperty(window, counterKey, {
      configurable: true,
      get: () => swallowed,
    });
    const asksDailySeries = (cmd: unknown, args: unknown): boolean => {
      if (cmd !== 'request_indicator_series') {
        return false;
      }
      const request = args as { timeframe?: unknown };
      return request.timeframe === 'D1';
    };
    const wrap = (internals: Record<string, unknown>): void => {
      const original = internals.invoke as (...call: unknown[]) => unknown;
      internals.invoke = (...call: unknown[]): unknown => {
        if (swallowed === 0 && asksDailySeries(call[0], call[1])) {
          swallowed += 1;
          return Promise.resolve(null);
        }
        return Reflect.apply(original, internals, call);
      };
    };
    let stored: Record<string, unknown> | undefined;
    Object.defineProperty(window, '__TAURI_INTERNALS__', {
      configurable: true,
      get: () => stored,
      set: (value: Record<string, unknown>) => {
        wrap(value);
        stored = value;
      },
    });
  }, SWALLOWED_DAILY_ASKS_KEY);
}

/** How many daily asks the page dropped before they reached the stub. */
function swallowedDailyAsks(page: Page): Promise<number> {
  return page.evaluate((counterKey) => {
    const count = (window as unknown as Record<string, unknown>)[counterKey];
    return typeof count === 'number' ? count : 0;
  }, SWALLOWED_DAILY_ASKS_KEY);
}

test('a range chart shows the last day change against the daily close the host holds', async ({ page }) => {
  await openRangeChart(page, SMALL_FEED, { recordedHistory: dailyHistory() });
  const bars = await chartBars(page);
  const newest = bars[bars.length - 1];
  if (newest === undefined) {
    throw new Error('The range chart drew no bar.');
  }

  await expect(page.locator('.chart-legend')).toContainText(
    `Day ${formatPriceChange(newest.close, DAILY_CLOSE, PRICE_DIGITS)}`,
  );
});

test('switching the last day change off asks the host for no daily candle', async ({ page }) => {
  await openRangeChart(page, SMALL_FEED, {
    recordedHistory: dailyHistory(),
    chartSettingOverrides: { [EURUSD_CHART]: { statusLine: { lastDayChange: false } } },
  });

  await expect(page.locator('.chart-legend')).not.toContainText('Day ');
  expect(await dailyAskCount(page)).toBe(0);
});

test('a refused daily read is asked again after the sync timeout, and then shown', async ({ page }) => {
  await page.clock.install();
  const collected = await gotoWithStub(page, {
    recordedTicks: SMALL_FEED,
    symbolInfo: eurusd,
    recordedHistory: dailyHistory(),
  });
  await openChart(page);
  // The chart is open on a chart of time bars, which asks the host for no daily candle; the refusal then
  // meets the range chart's own read alone.
  await setIndicatorSeriesUnavailable(page, true);
  await chooseTypedInterval(page, RANGE_LABEL);
  await expect.poll(() => dailyAskCount(page)).toBe(1);

  await setIndicatorSeriesUnavailable(page, false);
  await waitForDailyAsks(page, D1_ASKS_AFTER_RETRY);

  await expect(page.locator('.chart-legend')).toContainText('Day ');
  expectNoErrors(collected);
});

test('a daily read the host never answers is asked again after the sync timeout, and then shown', async ({ page }) => {
  await page.clock.install();
  await swallowFirstDailyAsk(page);
  const collected = await gotoWithStub(page, {
    recordedTicks: SMALL_FEED,
    symbolInfo: eurusd,
    recordedHistory: dailyHistory(),
  });
  await openChart(page);
  await chooseTypedInterval(page, RANGE_LABEL);
  await expect.poll(() => swallowedDailyAsks(page)).toBe(1);
  expect(await dailyAskCount(page)).toBe(0);

  await waitForDailyAsks(page, D1_ASKS_AFTER_SWALLOWED_READ);

  await expect(page.locator('.chart-legend')).toContainText('Day ');
  expectNoErrors(collected);
});
