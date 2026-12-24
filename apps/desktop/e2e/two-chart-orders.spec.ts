import { expect, test, type Page } from '@playwright/test';
import type { AccountSnapshot } from '../src/shared/bridge/types';
import { gotoHarness } from './helpers/harnessPage';
import { listenerCount, pushEvent, windowCandles, type StubInternals } from './helpers/tauriStub';
import { tradingPortfolio } from './helpers/tradingPortfolio';
import type {
  ChartKey,
  IntervalCode,
  OrderSide,
  SymbolName,
  TicketDraftSnapshot,
  TwoChartOrderProbe,
} from './helpers/twoChartOrderHarness';
import type { E2EHarnessMap } from './harnessEntry';

const LEFT: ChartKey = 'left';
const RIGHT: ChartKey = 'right';
const LEFT_CHART_ID = 'chart-left';
const RIGHT_CHART_ID = 'chart-right';
/** The bridge id the window draws each chart on, which every pushed window has to name. */
const CHART_IDS: Record<ChartKey, string> = { left: LEFT_CHART_ID, right: RIGHT_CHART_ID };
const EURUSD = 'EURUSD';
const NAS100 = 'NAS100';
const M5_TIMEFRAME = 'M5';
const M15_TIMEFRAME = 'M15';
/** Bars one pushed window holds, the depth the stub itself answers a snapshot with. */
const WINDOW_BARS = 10;
const EURUSD_BASE = 1.085;
const NAS100_BASE = 30432;
const SWITCHED_ACCOUNT_LOGIN = '50999999';

/** The events the window's shared surfaces listen to, whose counts activating a chart must leave alone. */
const SHARED_EVENTS = ['bridge-status', 'account-snapshot', 'portfolio-snapshot', 'risk-preview'];

/** What a ticket with nothing staged holds: the draft a chart of another symbol leaves behind. */
const EMPTIED_DRAFT: TicketDraftSnapshot = { entry: '', stopLoss: '', takeProfit: '', stagedOnChart: false };

/** The account the window connects to, as the bridge reports it. */
const ACCOUNT_SNAPSHOT: AccountSnapshot = {
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  accountTradeMode: 0,
  accountTradeModeName: 'demo',
  currency: 'USD',
  currencyDigits: 2,
  balance: '10000.00',
  equity: '10000.00',
  margin: '500.00',
  freeMargin: '9500.00',
  marginLevel: '2000.00',
  leverage: 100,
  marginMode: 2,
  tradeAllowed: true,
  expertAllowed: true,
  marginCallLevel: '100.00',
  stopOutLevel: '50.00',
  marginLevelsMode: 0,
  marginLevelsUnit: 'percent',
};

type HarnessLoaderWindow = { __E2E_HARNESS__: Pick<E2EHarnessMap, 'twoChartOrder'> };
type ProbeWindow = { __twoChartOrderProbe: TwoChartOrderProbe };
type InvokeCounterWindow = { __accountSnapshotRequests: number };

interface ChartWindow {
  chartId: string;
  symbol: string;
  timeframe: string;
  base: number;
}

/** Mounts the two-chart window on the page, which keeps the probe every spec call goes through. */
async function openTwoChartOrders(page: Page): Promise<void> {
  await gotoHarness(page, { responses: { get_quote_snapshot: null, request_history: null } });
  await page.evaluate(async () => {
    const harness = (window as unknown as HarnessLoaderWindow).__E2E_HARNESS__;
    const { mountTwoChartOrderHarness } = await harness.twoChartOrder();
    const container = document.createElement('div');
    container.style.height = '600px';
    document.body.append(container);
    (window as unknown as ProbeWindow).__twoChartOrderProbe = mountTwoChartOrderHarness(container);
  });
  await expect.poll(() => shownWindowOf(page, LEFT)).toEqual({ symbol: EURUSD, timeframe: M5_TIMEFRAME });
  await expect.poll(() => shownWindowOf(page, RIGHT)).toEqual({ symbol: EURUSD, timeframe: M5_TIMEFRAME });
  await settle(page);
}

const activateChart = (page: Page, key: ChartKey) =>
  page.evaluate((chartKey) => (window as unknown as ProbeWindow).__twoChartOrderProbe.activate(chartKey), key);

const stageOrder = (page: Page, side: OrderSide) =>
  page.evaluate((orderSide) => (window as unknown as ProbeWindow).__twoChartOrderProbe.stage(orderSide), side);

const shownWindowOf = (page: Page, key: ChartKey) =>
  page.evaluate((chartKey) => (window as unknown as ProbeWindow).__twoChartOrderProbe.shownWindowOf(chartKey), key);

const chooseSymbolOn = (page: Page, key: ChartKey, symbol: SymbolName) =>
  page.evaluate((pick) => (window as unknown as ProbeWindow).__twoChartOrderProbe.chooseSymbol(pick.key, pick.symbol), {
    key,
    symbol,
  });

const chooseIntervalOn = (page: Page, key: ChartKey, code: IntervalCode) =>
  page.evaluate((pick) => (window as unknown as ProbeWindow).__twoChartOrderProbe.chooseInterval(pick.key, pick.code), {
    key,
    code,
  });

const readDraft = (page: Page) => page.evaluate(() => (window as unknown as ProbeWindow).__twoChartOrderProbe.draft());

const readStagedOrder = (page: Page, key: ChartKey) =>
  page.evaluate((chartKey) => (window as unknown as ProbeWindow).__twoChartOrderProbe.stagedOrderOf(chartKey), key);

const markSwapPending = (page: Page) =>
  page.evaluate(() => (window as unknown as ProbeWindow).__twoChartOrderProbe.setPendingSwap());

const swapPending = (page: Page) =>
  page.evaluate(() => (window as unknown as ProbeWindow).__twoChartOrderProbe.pendingSwap());

const markPendingModification = (page: Page, key: ChartKey) =>
  page.evaluate(
    (chartKey) => (window as unknown as ProbeWindow).__twoChartOrderProbe.setPendingModification(chartKey),
    key,
  );

const readPendingModification = (page: Page, key: ChartKey) =>
  page.evaluate(
    (chartKey) => (window as unknown as ProbeWindow).__twoChartOrderProbe.pendingModificationOf(chartKey),
    key,
  );

const rerenderChartScopes = (page: Page) =>
  page.evaluate(() => (window as unknown as ProbeWindow).__twoChartOrderProbe.rerender());

/** Opens the window, stages a buy draft on the left chart and answers the draft it holds. */
async function openWithStagedDraft(page: Page): Promise<TicketDraftSnapshot> {
  await openTwoChartOrders(page);
  await stageOrder(page, 'buy');
  await expect.poll(() => readStagedOrder(page, LEFT)).not.toBeNull();
  return readDraft(page);
}

/** Pushes the complete window one chart accepts once the bridge has its series. */
async function pushChartWindow(page: Page, { chartId, symbol, timeframe, base }: ChartWindow): Promise<void> {
  await pushEvent(page, 'market-snapshot', {
    chartId,
    symbol,
    timeframe,
    complete: true,
    candles: windowCandles(WINDOW_BARS, base),
  });
}

/**
 * Makes one chart pick a symbol, as a user's pick does, answers it with the only window that chart then
 * accepts, and answers once the chart shows that window.
 */
async function switchSymbol(page: Page, key: ChartKey, symbol: SymbolName, base: number): Promise<void> {
  const shown = await shownWindowOf(page, key);
  const timeframe = shown === null ? M5_TIMEFRAME : shown.timeframe;

  await chooseSymbolOn(page, key, symbol);
  await pushChartWindow(page, { chartId: CHART_IDS[key], symbol, timeframe, base });
  await expect.poll(() => shownWindowOf(page, key)).toEqual({ symbol, timeframe });
}

/**
 * Makes one chart request a time frame, as a user's pick does, answers it with the only window that chart
 * then accepts, and answers once the chart shows that window.
 */
async function switchInterval(page: Page, key: ChartKey, timeframe: IntervalCode): Promise<void> {
  const shown = await shownWindowOf(page, key);
  const symbol = shown === null ? EURUSD : shown.symbol;
  const base = symbol === NAS100 ? NAS100_BASE : EURUSD_BASE;

  await chooseIntervalOn(page, key, timeframe);
  await pushChartWindow(page, { chartId: CHART_IDS[key], symbol, timeframe, base });
  await expect.poll(() => shownWindowOf(page, key)).toEqual({ symbol, timeframe });
}

/** Lets the app finish the work a pushed event scheduled, before reading state no event reports. */
async function settle(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
}

/** How many listeners the window holds for each event its shared surfaces follow. */
async function listenerCounts(page: Page): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const event of SHARED_EVENTS) {
    counts[event] = await listenerCount(page, event);
  }
  return counts;
}

/** Wraps the stub's invoke, so the spec counts the account-snapshot requests the app makes from now on. */
async function countAccountSnapshotRequests(page: Page): Promise<void> {
  await page.evaluate(() => {
    const internals = (window as unknown as StubInternals).__TAURI_INTERNALS__;
    const invoke = internals.invoke;
    const counter = window as unknown as InvokeCounterWindow;
    counter.__accountSnapshotRequests = 0;
    internals.invoke = (cmd, args) => {
      if (cmd === 'get_account_snapshot') {
        counter.__accountSnapshotRequests += 1;
      }
      return invoke(cmd, args);
    };
  });
}

const accountSnapshotRequests = (page: Page) =>
  page.evaluate(() => (window as unknown as InvokeCounterWindow).__accountSnapshotRequests);

test('a draft staged on the left chart is painted there and not on the right one', async ({ page }) => {
  await openWithStagedDraft(page);
  expect(await readStagedOrder(page, RIGHT)).toBeNull();
  expect(await readDraft(page)).toMatchObject({ stagedOnChart: true });
});

test('activating the right chart paints the staged order there and clears the left', async ({ page }) => {
  const staged = await openWithStagedDraft(page);
  const paintedOnLeft = await readStagedOrder(page, LEFT);
  const geometry = { entry: staged.entry, stopLoss: staged.stopLoss, takeProfit: staged.takeProfit };

  await activateChart(page, RIGHT);
  await expect.poll(() => readStagedOrder(page, RIGHT)).toEqual(paintedOnLeft);
  expect(await readStagedOrder(page, LEFT)).toBeNull();
  expect(await readDraft(page)).toMatchObject(geometry);

  await activateChart(page, LEFT);
  await expect.poll(() => readStagedOrder(page, LEFT)).toEqual(paintedOnLeft);
  await expect.poll(() => readStagedOrder(page, RIGHT)).toBeNull();

  await switchInterval(page, RIGHT, M15_TIMEFRAME);
  await activateChart(page, RIGHT);
  await expect.poll(() => readStagedOrder(page, RIGHT)).toEqual(paintedOnLeft);
  expect(await readStagedOrder(page, LEFT)).toBeNull();
  expect(await readDraft(page)).toMatchObject(geometry);
});

test('activating a chart of another symbol empties the draft and paints it nowhere', async ({ page }) => {
  await openTwoChartOrders(page);
  await switchSymbol(page, RIGHT, NAS100, NAS100_BASE);
  await stageOrder(page, 'buy');
  await expect.poll(() => readStagedOrder(page, LEFT)).not.toBeNull();

  await activateChart(page, RIGHT);
  await expect.poll(() => readDraft(page)).toEqual(EMPTIED_DRAFT);
  await expect.poll(() => readStagedOrder(page, LEFT)).toBeNull();
  await expect.poll(() => readStagedOrder(page, RIGHT)).toBeNull();
});

test('an active chart timeframe change clears the draft, an inactive one leaves it', async ({ page }) => {
  const staged = await openWithStagedDraft(page);

  await switchInterval(page, RIGHT, M15_TIMEFRAME);
  await settle(page);
  expect(await readDraft(page)).toEqual(staged);
  expect(await readStagedOrder(page, LEFT)).not.toBeNull();

  await switchInterval(page, LEFT, M15_TIMEFRAME);
  await expect.poll(() => readDraft(page)).toEqual(EMPTIED_DRAFT);
  await expect.poll(() => readStagedOrder(page, LEFT)).toBeNull();
});

test('a symbol change of the inactive chart leaves the draft', async ({ page }) => {
  const staged = await openWithStagedDraft(page);

  await switchSymbol(page, RIGHT, NAS100, NAS100_BASE);
  await settle(page);
  expect(await readDraft(page)).toEqual(staged);
  expect(await readStagedOrder(page, LEFT)).not.toBeNull();
  expect(await readStagedOrder(page, RIGHT)).toBeNull();
});

test('a portfolio snapshot clears the sent-order flag once and unstages the chart', async ({ page }) => {
  await openWithStagedDraft(page);
  await markSwapPending(page);
  expect(await swapPending(page)).toBe(true);

  await pushEvent(page, 'portfolio-snapshot', tradingPortfolio);
  await expect.poll(() => swapPending(page)).toBe(false);
  await expect.poll(() => readStagedOrder(page, LEFT)).toBeNull();

  await pushEvent(page, 'portfolio-snapshot', tradingPortfolio);
  await settle(page);
  expect(await swapPending(page)).toBe(false);
  expect(await readStagedOrder(page, LEFT)).toBeNull();
});

test('a symbol change of the inactive chart leaves a sent order waiting for its fill', async ({ page }) => {
  await openWithStagedDraft(page);
  await markSwapPending(page);
  await switchSymbol(page, RIGHT, NAS100, NAS100_BASE);
  await settle(page);
  expect(await swapPending(page)).toBe(true);
  expect(await readStagedOrder(page, LEFT)).not.toBeNull();
});

test('activating another chart leaves the shared listeners and account requests as they were', async ({ page }) => {
  await openWithStagedDraft(page);
  await expect.poll(() => listenerCount(page, 'account-snapshot')).toBeGreaterThan(0);
  const listenersBefore = await listenerCounts(page);
  await countAccountSnapshotRequests(page);

  await activateChart(page, RIGHT);
  await expect.poll(() => readStagedOrder(page, RIGHT)).not.toBeNull();
  await settle(page);

  expect(await listenerCounts(page)).toEqual(listenersBefore);
  expect(await accountSnapshotRequests(page)).toBe(0);
});

test('an account switch clears the pending modification of both charts', async ({ page }) => {
  await openTwoChartOrders(page);
  await markPendingModification(page, LEFT);
  await markPendingModification(page, RIGHT);
  expect(await readPendingModification(page, LEFT)).not.toBeNull();
  expect(await readPendingModification(page, RIGHT)).not.toBeNull();

  await pushEvent(page, 'account-snapshot', ACCOUNT_SNAPSHOT);
  await settle(page);
  await pushEvent(page, 'account-snapshot', { ...ACCOUNT_SNAPSHOT, accountLogin: SWITCHED_ACCOUNT_LOGIN });

  await expect.poll(() => readPendingModification(page, LEFT)).toBeNull();
  await expect.poll(() => readPendingModification(page, RIGHT)).toBeNull();
});

test('a workspace change that re-renders the active chart keeps the staged order painted', async ({ page }) => {
  await openWithStagedDraft(page);
  const painted = await readStagedOrder(page, LEFT);

  await rerenderChartScopes(page);
  await settle(page);

  expect(await readStagedOrder(page, LEFT)).toEqual(painted);
  expect(await readStagedOrder(page, RIGHT)).toBeNull();
  expect(await readDraft(page)).toMatchObject({ stagedOnChart: true });
});
