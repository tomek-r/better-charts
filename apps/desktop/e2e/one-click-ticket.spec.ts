import { test, expect, type Page } from '@playwright/test';
import type { OrderKind } from '../src/shared/bridge/types';
import { seedOneClickTradingOn } from './helpers/oneClickTrading';
import { fillExitPrice, openTradePanel } from './helpers/panel';
import {
  brokerSymbolFixture,
  expectNoErrors,
  gotoWithStub,
  pausePageClockAhead,
  STUB_NOW,
  stubInvocations,
  type TauriStubOptions,
} from './helpers/tauriStub';

// One-click trading in the order ticket: the CTA runs the fresh MT5 OrderCheck
// and sends the draft it accepts, so the review screen never opens.

const eurusd = brokerSymbolFixture('EURUSD', 'Euro / US Dollar', { stopsLevel: 10 });

/** The symbol's minimum volume, which replaces the ticket's pre-metadata fallback once it arrives. */
const MINIMUM_VOLUME = '0.01';

/** How long the stub holds the OrderCheck answer while a spec edits the draft underneath it. */
const ORDER_CHECK_ANSWER_MS = 5_000;

const COMMAND_IN_FLIGHT_TEXT = 'Order not sent — another command is already in flight.';
const DISPATCH_DISABLED_TEXT = 'Order dispatch is disabled. Check trading permissions and reconciliation.';

type CollectedErrors = Awaited<ReturnType<typeof gotoWithStub>>;

type OrderKindCase = {
  kind: OrderKind;
  side: 'buy' | 'sell';
  orderPrice?: string;
  limitPrice?: string;
};

const ORDER_KIND_CASES: readonly OrderKindCase[] = [
  { kind: 'market', side: 'buy' },
  { kind: 'limit', side: 'sell', orderPrice: '1.09000' },
  { kind: 'stop', side: 'buy', orderPrice: '1.09500' },
  { kind: 'stop_limit', side: 'buy', orderPrice: '1.09000', limitPrice: '1.08000' },
];

const ORDER_KIND_TAB_LABELS: Record<OrderKind, string> = {
  market: 'Market',
  limit: 'Limit',
  stop: 'Stop',
  stop_limit: 'Stop Limit',
};

const ticket = (page: Page) => page.locator('section.order-ticket');
const cta = (page: Page) => ticket(page).locator('.ticket-cta');
const alerts = (page: Page) => page.locator('.notification-region [role=alert]');

async function invocationCount(page: Page, cmd: string): Promise<number> {
  return (await stubInvocations(page)).filter((entry) => entry.cmd === cmd).length;
}

/** Waits until the symbol metadata sized the ticket, so no draft field moves under a one-click send. */
async function waitForTicketVolume(page: Page): Promise<void> {
  await openTradePanel(page);
  await expect(ticket(page).getByLabel('Units')).toHaveValue(MINIMUM_VOLUME);
}

/** Seeds one-click, boots the stub and stages a buy on the sized ticket; the CTA is ready to press. */
async function stageOneClickBuy(page: Page, options: TauriStubOptions): Promise<CollectedErrors> {
  await seedOneClickTradingOn(page);
  const collected = await gotoWithStub(page, { symbolInfo: eurusd, ...options });
  await waitForTicketVolume(page);
  await ticket(page).locator('.ticket-quote-side.buy').click();
  await expect(cta(page)).toBeEnabled();
  return collected;
}

/** Presses the one-click CTA of a staged buy: the OrderCheck runs and its accepted result sends. */
async function pressOneClickBuy(page: Page, options: TauriStubOptions): Promise<CollectedErrors> {
  const collected = await stageOneClickBuy(page, options);
  await cta(page).click();
  return collected;
}

/** Stages the side and drafts the prices `order` needs; the quote seeds a market order's entry. */
async function draftOrder(page: Page, order: OrderKindCase): Promise<void> {
  const panel = ticket(page);
  await panel.locator(`.ticket-quote-side.${order.side}`).click();
  if (order.kind !== 'market') {
    await panel.getByRole('button', { name: ORDER_KIND_TAB_LABELS[order.kind], exact: true }).click();
  }
  if (order.orderPrice !== undefined) {
    await panel.getByLabel('Order price').fill(order.orderPrice);
  }
  if (order.limitPrice !== undefined) {
    await panel.getByLabel('Limit price').fill(order.limitPrice);
  }
}

/** Presses the one-click CTA while the queue status blocks it, and checks nothing reached MT5. */
async function expectOneClickRefused(
  page: Page,
  queueStatus: { pending: number; inFlight: string | null; dispatchEnabled: boolean },
  expectedText: string,
): Promise<void> {
  const collected = await pressOneClickBuy(page, {
    responses: { get_execution_queue_status: queueStatus },
  });
  await expect(alerts(page)).toHaveText(expectedText);
  expect(await invocationCount(page, 'request_order_check')).toBe(0);
  expect(await invocationCount(page, 'submit_order')).toBe(0);
  expectNoErrors(collected);
}

for (const order of ORDER_KIND_CASES) {
  test(`one-click ${order.kind} order checks and sends without the review screen`, async ({ page }) => {
    await seedOneClickTradingOn(page);
    const collected = await gotoWithStub(page, { symbolInfo: eurusd });
    await waitForTicketVolume(page);
    await draftOrder(page, order);
    await expect(cta(page)).toHaveText(order.side === 'sell' ? 'Sell' : 'Buy');
    await expect(cta(page)).toBeEnabled();
    await cta(page).click();
    await expect.poll(() => invocationCount(page, 'submit_order')).toBe(1);
    await expect(page.getByText('Review order', { exact: true })).toHaveCount(0);
    const invocations = await stubInvocations(page);
    const check = invocations.filter((entry) => entry.cmd === 'request_order_check').at(-1);
    const submit = invocations.find((entry) => entry.cmd === 'submit_order');
    expect(check?.args).toMatchObject({ orderKind: order.kind, side: order.side });
    expect(submit?.args).toMatchObject({ draftId: 'draft-001', orderKind: order.kind, side: order.side });
    expectNoErrors(collected);
  });
}

test('a failed OrderCheck refuses the one-click send and shows the broker comment', async ({ page }) => {
  const collected = await pressOneClickBuy(page, {
    orderCheckResult: { checkPassed: false, retcode: 10019, comment: 'No money' },
  });
  await expect(alerts(page).filter({ hasText: 'No money' })).toBeVisible();
  expect(await invocationCount(page, 'submit_order')).toBe(0);
  await expect(page.getByText('Review order', { exact: true })).toHaveCount(0);
  expectNoErrors(collected);
});

test('one-click refuses to send while the dispatch gate is disabled', async ({ page }) => {
  await expectOneClickRefused(page, { pending: 0, inFlight: null, dispatchEnabled: false }, DISPATCH_DISABLED_TEXT);
});

test('one-click refuses to send into a closed market session', async ({ page }) => {
  const collected = await pressOneClickBuy(page, {
    responses: {
      get_bridge_status: {
        state: 'connected',
        protocolVersion: '2.1',
        terminal: 'MetaTrader 5 (demo)',
        account: '50123456',
        server: 'Broker-Demo',
        lastHeartbeat: STUB_NOW,
        tradingEnabled: true,
        message: 'Bridge connected — market data is flowing.',
        marketSession: { symbol: 'EURUSD', isOpen: false, tradeMode: 4, serverTimeMs: STUB_NOW },
      },
    },
  });
  await expect(alerts(page).filter({ hasText: 'Market is closed' })).toBeVisible();
  expect(await invocationCount(page, 'submit_order')).toBe(0);
  expectNoErrors(collected);
});

test('one-click refuses to send while another command is in flight', async ({ page }) => {
  await expectOneClickRefused(page, { pending: 1, inFlight: 'cmd-1', dispatchEnabled: true }, COMMAND_IN_FLIGHT_TEXT);
});

test('editing the draft while the OrderCheck is pending cancels the one-click send', async ({ page }) => {
  const collected = await stageOneClickBuy(page, { orderCheckDelayMs: ORDER_CHECK_ANSWER_MS });
  await pausePageClockAhead(page, 1_000);
  await cta(page).click();
  await expect(page.getByText('Checking with MT5…', { exact: true })).toBeVisible();
  // The draft moves while the run still waits on MT5, so the accepted check can no longer send.
  await fillExitPrice(page, 'Take profit', '1.0900');
  await expect(page.getByText('Checking with MT5…', { exact: true })).toHaveCount(0);
  await page.clock.runFor(ORDER_CHECK_ANSWER_MS + 1);
  expect(await invocationCount(page, 'submit_order')).toBe(0);
  await expect(alerts(page)).toHaveCount(0);
  expectNoErrors(collected);
});
