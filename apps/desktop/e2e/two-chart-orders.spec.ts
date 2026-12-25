import { expect, test, type Page } from '@playwright/test';
import type { AccountSnapshot } from '../src/shared/bridge/types';
import { gotoHarness, type HarnessWindow } from './helpers/harnessPage';
import { listenerCount, pushEvent, stubInvocations, windowCandles } from './helpers/tauriStub';
import { tradingPortfolio } from './helpers/tradingPortfolio';
import type {
  ChartKey,
  IntervalCode,
  ShownWindow,
  SymbolName,
  TicketDraftSnapshot,
  TwoChartOrderProbe,
} from './helpers/twoChartOrderHarness';

const LEFT: ChartKey = 'left';
const RIGHT: ChartKey = 'right';
/** The bridge id the window draws each chart on, which every pushed window has to name. */
const CHART_IDS: Record<ChartKey, string> = { left: 'chart-left', right: 'chart-right' };
const EURUSD = 'EURUSD';
const NAS100 = 'NAS100';
const M5_TIMEFRAME = 'M5';
const M15_TIMEFRAME = 'M15';
/** Bars one pushed window holds, the depth the stub itself answers a snapshot with. */
const WINDOW_BARS = 10;
const EURUSD_BASE = 1.085;
const NAS100_BASE = 30432;

/** What a ticket with nothing staged holds: the draft a chart of another symbol leaves behind. */
const EMPTIED_DRAFT: TicketDraftSnapshot = { entry: '', stopLoss: '', takeProfit: '', stagedOnChart: false };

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

type ProbeWindow = { __twoChartOrderProbe: TwoChartOrderProbe };

/** One call into the probe the harness mounted, answering once the app's own surface has answered it. */
async function callProbe<Method extends keyof TwoChartOrderProbe>(
  page: Page,
  method: Method,
  ...args: Parameters<TwoChartOrderProbe[Method]>
): Promise<Awaited<ReturnType<TwoChartOrderProbe[Method]>>> {
  return page.evaluate(
    (call) => {
      const probe = (window as unknown as ProbeWindow).__twoChartOrderProbe;
      const run = probe[call.method] as unknown as (...params: unknown[]) => Promise<unknown>;
      return run(...call.args);
    },
    { method, args },
  ) as Promise<Awaited<ReturnType<TwoChartOrderProbe[Method]>>>;
}

const shownWindowOf = (page: Page, key: ChartKey) => callProbe(page, 'shownWindowOf', key);
const readDraft = (page: Page) => callProbe(page, 'draft');
const readStagedOrder = (page: Page, key: ChartKey) => callProbe(page, 'stagedOrderOf', key);

/** Mounts the two-chart window on the page, which keeps the probe every spec call goes through. */
async function openTwoChartOrders(page: Page): Promise<void> {
  await gotoHarness(page, { responses: { get_quote_snapshot: null, request_history: null } });
  await page.evaluate(async () => {
    const harness = (window as unknown as HarnessWindow).__E2E_HARNESS__;
    const { mountTwoChartOrderHarness } = await harness.twoChartOrder();
    const container = document.body.appendChild(document.createElement('div'));
    container.style.height = '600px';
    (window as unknown as ProbeWindow).__twoChartOrderProbe = mountTwoChartOrderHarness(container);
  });
  await expect.poll(() => shownWindowOf(page, LEFT)).toEqual({ symbol: EURUSD, timeframe: M5_TIMEFRAME });
  await expect.poll(() => shownWindowOf(page, RIGHT)).toEqual({ symbol: EURUSD, timeframe: M5_TIMEFRAME });
  await settle(page);
}

/** Opens the window, stages a buy draft on the left chart and answers the draft it holds. */
async function openWithStagedDraft(page: Page): Promise<TicketDraftSnapshot> {
  await openTwoChartOrders(page);
  await callProbe(page, 'stage', 'buy');
  await expect.poll(() => readStagedOrder(page, LEFT)).not.toBeNull();
  return readDraft(page);
}

/** Answers one chart's pick with the only window that chart then accepts, and waits for it to show. */
async function showWindow(page: Page, key: ChartKey, shown: ShownWindow): Promise<void> {
  await pushEvent(page, 'market-snapshot', {
    chartId: CHART_IDS[key],
    symbol: shown.symbol,
    timeframe: shown.timeframe,
    complete: true,
    candles: windowCandles(WINDOW_BARS, shown.symbol === NAS100 ? NAS100_BASE : EURUSD_BASE),
  });
  await expect.poll(() => shownWindowOf(page, key)).toEqual(shown);
}

/** Makes one chart pick a symbol, as a user's pick does, and answers it with the window that pick needs. */
async function switchSymbol(page: Page, key: ChartKey, symbol: SymbolName): Promise<void> {
  const timeframe = (await shownWindowOf(page, key))?.timeframe ?? M5_TIMEFRAME;
  await callProbe(page, 'chooseSymbol', key, symbol);
  await showWindow(page, key, { symbol, timeframe });
}

/** Makes one chart request a time frame, as a user's pick does, and answers it with the window that pick needs. */
async function switchInterval(page: Page, key: ChartKey, timeframe: IntervalCode): Promise<void> {
  const symbol = (await shownWindowOf(page, key))?.symbol ?? EURUSD;
  await callProbe(page, 'chooseInterval', key, timeframe);
  await showWindow(page, key, { symbol, timeframe });
}

/** Lets the app finish the work a pushed event scheduled, before reading state no event reports. */
async function settle(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
}

/** How many listeners the window holds for each event its shared surfaces follow. */
async function listenerCounts(page: Page): Promise<Record<string, number>> {
  const shared = ['bridge-status', 'account-snapshot', 'portfolio-snapshot', 'risk-preview'];
  const perEvent = shared.map(async (event) => [event, await listenerCount(page, event)] as const);
  return Object.fromEntries(await Promise.all(perEvent));
}

test('a draft staged on the left chart is painted there and not on the right one', async ({ page }) => {
  await openWithStagedDraft(page);
  expect(await readStagedOrder(page, RIGHT)).toBeNull();
  expect(await readDraft(page)).toMatchObject({ stagedOnChart: true });
});

test('activating the right chart paints the staged order there and clears the left', async ({ page }) => {
  const staged = await openWithStagedDraft(page);
  const paintedOnLeft = await readStagedOrder(page, LEFT);
  const geometry = { entry: staged.entry, stopLoss: staged.stopLoss, takeProfit: staged.takeProfit };

  await callProbe(page, 'activate', RIGHT);
  await expect.poll(() => readStagedOrder(page, RIGHT)).toEqual(paintedOnLeft);
  expect(await readStagedOrder(page, LEFT)).toBeNull();
  expect(await readDraft(page)).toMatchObject(geometry);

  await callProbe(page, 'activate', LEFT);
  await expect.poll(() => readStagedOrder(page, LEFT)).toEqual(paintedOnLeft);
  await expect.poll(() => readStagedOrder(page, RIGHT)).toBeNull();

  await switchInterval(page, RIGHT, M15_TIMEFRAME);
  await callProbe(page, 'activate', RIGHT);
  await expect.poll(() => readStagedOrder(page, RIGHT)).toEqual(paintedOnLeft);
  expect(await readStagedOrder(page, LEFT)).toBeNull();
  expect(await readDraft(page)).toMatchObject(geometry);
});

test('activating a chart of another symbol empties the draft and paints it nowhere', async ({ page }) => {
  await openTwoChartOrders(page);
  await switchSymbol(page, RIGHT, NAS100);
  await callProbe(page, 'stage', 'buy');
  await expect.poll(() => readStagedOrder(page, LEFT)).not.toBeNull();

  await callProbe(page, 'activate', RIGHT);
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

  await switchSymbol(page, RIGHT, NAS100);
  await settle(page);
  expect(await readDraft(page)).toEqual(staged);
  expect(await readStagedOrder(page, LEFT)).not.toBeNull();
  expect(await readStagedOrder(page, RIGHT)).toBeNull();
});

test('a portfolio snapshot clears the sent-order flag once and unstages the chart', async ({ page }) => {
  await openWithStagedDraft(page);
  await callProbe(page, 'setPendingSwap');
  expect(await callProbe(page, 'pendingSwap')).toBe(true);

  await pushEvent(page, 'portfolio-snapshot', tradingPortfolio);
  await expect.poll(() => callProbe(page, 'pendingSwap')).toBe(false);
  await expect.poll(() => readStagedOrder(page, LEFT)).toBeNull();

  await pushEvent(page, 'portfolio-snapshot', tradingPortfolio);
  await settle(page);
  expect(await callProbe(page, 'pendingSwap')).toBe(false);
  expect(await readStagedOrder(page, LEFT)).toBeNull();
});

test('a symbol change of the inactive chart leaves a sent order waiting for its fill', async ({ page }) => {
  await openWithStagedDraft(page);
  await callProbe(page, 'setPendingSwap');
  await switchSymbol(page, RIGHT, NAS100);
  await settle(page);
  expect(await callProbe(page, 'pendingSwap')).toBe(true);
  expect(await readStagedOrder(page, LEFT)).not.toBeNull();
});

test('activating another chart leaves the shared listeners and account requests as they were', async ({ page }) => {
  await openWithStagedDraft(page);
  await expect.poll(() => listenerCount(page, 'account-snapshot')).toBeGreaterThan(0);
  const listenersBefore = await listenerCounts(page);
  const invokesBefore = await stubInvocations(page);

  await callProbe(page, 'activate', RIGHT);
  await expect.poll(() => readStagedOrder(page, RIGHT)).not.toBeNull();
  await settle(page);

  expect(await listenerCounts(page)).toEqual(listenersBefore);
  const invokesAfter = (await stubInvocations(page)).slice(invokesBefore.length);
  expect(invokesAfter.filter((entry) => entry.cmd === 'get_account_snapshot').length).toBe(0);
});

test('an account switch clears the pending modification of both charts', async ({ page }) => {
  await openTwoChartOrders(page);
  await callProbe(page, 'setPendingModification', LEFT);
  await callProbe(page, 'setPendingModification', RIGHT);
  expect(await callProbe(page, 'pendingModificationOf', LEFT)).not.toBeNull();
  expect(await callProbe(page, 'pendingModificationOf', RIGHT)).not.toBeNull();

  await pushEvent(page, 'account-snapshot', ACCOUNT_SNAPSHOT);
  await settle(page);
  await pushEvent(page, 'account-snapshot', { ...ACCOUNT_SNAPSHOT, accountLogin: '50999999' });

  await expect.poll(() => callProbe(page, 'pendingModificationOf', LEFT)).toBeNull();
  await expect.poll(() => callProbe(page, 'pendingModificationOf', RIGHT)).toBeNull();
});

test('a workspace change that re-renders the active chart keeps the staged order painted', async ({ page }) => {
  await openWithStagedDraft(page);
  const painted = await readStagedOrder(page, LEFT);

  await callProbe(page, 'rerender');
  await settle(page);

  expect(await readStagedOrder(page, LEFT)).toEqual(painted);
  expect(await readStagedOrder(page, RIGHT)).toBeNull();
  expect(await readDraft(page)).toMatchObject({ stagedOnChart: true });
});
