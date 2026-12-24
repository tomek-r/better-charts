import { expect, test, type Page } from '@playwright/test';
import { OlderHistoryPager } from '../src/features/chart/engine/bars/olderHistoryPager';
import type { OlderHistoryHost } from '../src/features/chart/engine/bars/olderHistoryPager';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import { EmaIndicator, LENGTH_INPUT } from '../src/features/indicators/ema/emaIndicator';
import { emaPlugin } from '../src/features/indicators/ema/emaPlugin';
import { MS_PER_SECOND } from '../src/shared/time/units';
import { openSmaSettings, previewLength } from './helpers/indicatorSettingsDialog';
import { openChart } from './helpers/openChart';
import { EURUSD_CHART } from './helpers/savedIndicators';
import { gotoWithStub, STUB_NOW, windowCandles, stubInvocations } from './helpers/tauriStub';
import { chooseInterval, tickAt } from './helpers/tickChartPage';

const OLDEST_BAR_TIME_SECONDS = 1000;
const BARS_IN_VIEW = 100;

interface PagerScenario {
  /** Logical index of the first visible bar: 0 is the oldest bar, negative is empty space before it. */
  readonly barsBeforeView: number;
  readonly warmupBars: number;
  /** The chart's oldest bar in epoch seconds; `null` while the chart holds no bars. */
  readonly oldestBarTimeSeconds?: number | null;
}

interface PagerHarness {
  readonly pager: OlderHistoryPager;
  readonly requestedBeforeMs: number[];
  /** How many pages the pager said the chart had taken, which the view reads to know a page landed. */
  readonly pagesTaken: () => number;
}

function createPagerHarness(scenario: PagerScenario, barsKeptPerPage = 0): PagerHarness {
  const requestedBeforeMs: number[] = [];
  let pagesTaken = 0;
  const oldestBarTimeSeconds =
    scenario.oldestBarTimeSeconds === null ? undefined : (scenario.oldestBarTimeSeconds ?? OLDEST_BAR_TIME_SECONDS);
  const host: OlderHistoryHost = {
    isDestroyed: () => false,
    isBeforeHistory: () => scenario.barsBeforeView < 0,
    oldestBarTimeSeconds: () => oldestBarTimeSeconds,
    visibleRange: () => ({ from: scenario.barsBeforeView, to: scenario.barsBeforeView + BARS_IN_VIEW }),
    prependBars: () => barsKeptPerPage,
    anchorAfterPrepend: () => undefined,
    olderBarsAdded: () => undefined,
    pageTaken: () => {
      pagesTaken += 1;
    },
    warmupBars: () => scenario.warmupBars,
  };
  const pager = new OlderHistoryPager(host);
  pager.onNeeded = (beforeMs) => {
    requestedBeforeMs.push(beforeMs);
  };
  return { pager, requestedBeforeMs, pagesTaken: () => pagesTaken };
}

test('asks for an older page while fewer bars lie before the pane than the indicators warm up', () => {
  const harness = createPagerHarness({ barsBeforeView: 100, warmupBars: 600 });

  harness.pager.requestIfNeeded();

  expect(harness.requestedBeforeMs).toEqual([OLDEST_BAR_TIME_SECONDS * MS_PER_SECOND]);
});

test('asks for nothing once the warm-up bars lie before the pane', () => {
  const harness = createPagerHarness({ barsBeforeView: 600, warmupBars: 600 });

  harness.pager.requestIfNeeded();

  expect(harness.requestedBeforeMs).toEqual([]);
});

test('still asks on a revealed gap without any warm-up', () => {
  const harness = createPagerHarness({ barsBeforeView: -5, warmupBars: 0 });

  harness.pager.requestIfNeeded();

  expect(harness.requestedBeforeMs).toEqual([OLDEST_BAR_TIME_SECONDS * MS_PER_SECOND]);
});

test('asks for nothing once the history is exhausted, however short the warm-up', () => {
  const harness = createPagerHarness({ barsBeforeView: 0, warmupBars: 600 });
  harness.pager.append([], false);

  harness.pager.requestIfNeeded();

  expect(harness.requestedBeforeMs).toEqual([]);
});

test('asks for nothing while the chart holds no bars', () => {
  const harness = createPagerHarness({ barsBeforeView: 0, warmupBars: 600, oldestBarTimeSeconds: null });

  harness.pager.requestIfNeeded();

  expect(harness.requestedBeforeMs).toEqual([]);
});

test('counts the warm-up bars still missing before the first visible bar', () => {
  const harness = createPagerHarness({ barsBeforeView: 100, warmupBars: 600 });

  expect(harness.pager.olderBarsMissing()).toBe(500);
});

test('counts the empty space before the oldest bar as missing bars', () => {
  const harness = createPagerHarness({ barsBeforeView: -5, warmupBars: 0 });

  expect(harness.pager.olderBarsMissing()).toBe(5);
});

test('counts no missing bars once the warm-up lies before the pane', () => {
  const harness = createPagerHarness({ barsBeforeView: 600, warmupBars: 600 });

  expect(harness.pager.olderBarsMissing()).toBe(0);
});

const BARS_KEPT_PER_FULL_PAGE = 100; // a page the chart took whole, so older bars may still lie behind it

test('ends the history and tells the view once when a page adds no bar', () => {
  const harness = createPagerHarness({ barsBeforeView: 0, warmupBars: 600 });

  harness.pager.append([], false);

  expect(harness.pager.ended).toBe(true);
  expect(harness.pagesTaken()).toBe(1);
});

test('leaves the history open and tells the view once when a page added bars', () => {
  const harness = createPagerHarness({ barsBeforeView: 0, warmupBars: 600 }, BARS_KEPT_PER_FULL_PAGE);

  harness.pager.append([], true);

  expect(harness.pager.ended).toBe(false);
  expect(harness.pagesTaken()).toBe(1);
});

const EMA_LENGTH = 200; // long enough that its warm-up reaches far past the bars a chart starts with
const EMA_WARMUP_BARS = new EmaIndicator().warmupBars(resolveSettingValues(emaPlugin, { [LENGTH_INPUT]: EMA_LENGTH }));
const SMA_LENGTH = 600; // typed after load, so its warm-up reaches past the bars already drawn
const TICK_COUNT = 12_000; // recorded ticks, far more than the EMA warm-up in 10-tick bars
const TICK_STEP_MS = MS_PER_SECOND; // one recorded tick per second
const FIRST_TICK_PRICE = 1.085; // base of a steadily rising price series
const TICK_PRICE_STEP = 0.0001; // rise per tick, so no two bars repeat a close
const SNAPSHOT_BARS = 400; // M5 candles served in the snapshot and in the first history response
const OLDER_HISTORY_PAGES = 20; // older pages the stub serves before it reports the end of history
const OLDER_HISTORY_BARS = 100; // candles per older history page

type StubTick = ReturnType<typeof tickAt>;

async function barsBeforePane(page: Page): Promise<number> {
  const range = await page.evaluate(() => window.__chartTest!.visibleRange());
  return range === null ? 0 : Math.floor(range.from);
}

async function drawnBars(page: Page): Promise<number> {
  return page.evaluate(() => window.__chartTest!.data().length);
}

function risingTicks(): StubTick[] {
  const newestTickMs = STUB_NOW - TICK_STEP_MS; // the series ends one second before the broker clock
  const oldestTickMs = newestTickMs - (TICK_COUNT - 1) * TICK_STEP_MS;
  return Array.from({ length: TICK_COUNT }, (_unused, index) =>
    tickAt(oldestTickMs + index * TICK_STEP_MS, (FIRST_TICK_PRICE + index * TICK_PRICE_STEP).toFixed(4)),
  );
}

test('a tick chart opened with a long EMA reads older bars until its warm-up lies before the pane', async ({
  page,
}) => {
  await gotoWithStub(page, {
    recordedTicks: [{ symbol: 'EURUSD', ticks: risingTicks() }],
    chartSettingOverrides: {
      [EURUSD_CHART]: {
        indicators: [{ instanceId: 'ema-1', definitionId: 'ema', settings: { [LENGTH_INPUT]: EMA_LENGTH } }],
      },
    },
  });
  await openChart(page);

  await chooseInterval(page, '10 ticks');

  await expect.poll(() => barsBeforePane(page), { timeout: 60_000 }).toBeGreaterThanOrEqual(EMA_WARMUP_BARS);
});

test('lengthening the moving average after the chart loaded pages older bars until its warm-up lies before the pane', async ({
  page,
}) => {
  await gotoWithStub(page, {
    responses: {
      get_market_snapshot: {
        symbol: 'EURUSD',
        timeframe: 'M5',
        complete: true,
        candles: windowCandles(SNAPSHOT_BARS),
      },
    },
    historyByTimeframe: { M5: windowCandles(SNAPSHOT_BARS) },
    olderHistoryPages: OLDER_HISTORY_PAGES,
    olderHistoryBars: OLDER_HISTORY_BARS,
  });
  // The snapshot has to be drawn before the Indicators dialog can attach a moving average.
  await expect.poll(() => drawnBars(page), { timeout: 30_000 }).toBeGreaterThan(0);

  const dialog = await openSmaSettings(page);

  await previewLength(page, dialog, SMA_LENGTH);
  await dialog.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(dialog).toBeHidden();

  await expect.poll(() => barsBeforePane(page), { timeout: 30_000 }).toBeGreaterThanOrEqual(SMA_LENGTH);
  const historyPageRequests = (await stubInvocations(page)).filter((call) => call.cmd === 'request_history_page');
  expect(historyPageRequests.length).toBeGreaterThan(0);
});
