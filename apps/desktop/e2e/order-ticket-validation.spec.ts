import { defaultStopLossPrice } from '../src/features/order-ticket/exits/defaultStopLoss';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { deriveOrderTicket } from '../src/features/order-ticket/derivation/deriveOrderTicket';
import { stopDistanceGuard } from '../src/features/order-ticket/exits/stopDistance';
import { orderEntryPrice } from '../src/features/order-ticket/pricing/orderEntryPrice';
import { orderVolumeIssue } from '../src/features/order-ticket/sizing/volumeRules';
import type { QuoteSnapshot } from '../src/shared/bridge/types';
import { riskRewardRatio } from '../src/shared/trading/riskReward';
import { fillExitPrice, openTradePanel } from './helpers/panel';
import { chooseOption, escapeOpenList, expectOptionLabels } from './helpers/select';
import {
  brokerSymbolFixture,
  gotoWithStub,
  pushEvent,
  STUB_NOW,
  stubInvocations,
  wasInvoked,
} from './helpers/tauriStub';

const instrument = brokerSymbolFixture('TEST', 'Test instrument', {
  digits: 2,
  tickSize: '0.01',
  pointSize: '0.01',
  contractSize: '1',
  tickValueProfit: '0.01',
  tickValueLoss: '0.01',
});

const quote: QuoteSnapshot = {
  symbol: 'TEST',
  timeMs: 0,
  bid: '100.00',
  ask: '101.00',
  last: '100.50',
  volume: 0,
  volumeReal: '0',
  flags: 0,
};

const eurusd = brokerSymbolFixture('EURUSD', 'Euro / US Dollar', { stopsLevel: 10 });

async function openTicket(page: Parameters<typeof gotoWithStub>[0]) {
  const collected = await gotoWithStub(page, { symbolInfo: eurusd });
  await openTradePanel(page);
  const ticket = page.locator('section.order-ticket');
  await expect(ticket.getByLabel('Take profit enabled')).toBeVisible();
  await expect(ticket.locator('.ticket-tick-value')).toBeVisible();
  return { collected, ticket };
}

async function latestInvoke(page: Parameters<typeof stubInvocations>[0], command: string) {
  const invokes = await stubInvocations(page);
  return invokes.filter((invoke) => invoke.cmd === command).at(-1);
}

/** Sends the ticket to OrderCheck once enabled and returns the request arguments the stub saw. */
async function sendOrderCheck(page: Page, ticket: Locator) {
  const cta = ticket.locator('.ticket-cta');
  await expect(cta).toBeEnabled();
  await cta.click();
  await expect(page.locator('.order-check-result')).toBeVisible();
  return (await wasInvoked(page, 'request_order_check'))?.args;
}

/** Stages a pending Buy Limit draft at `price`, the shared start of the Buy Limit scenarios. */
async function stageBuyLimit(page: Page, ticket: Locator, price: string) {
  await ticket.locator('.ticket-quote-side.buy').click();
  await ticket.getByRole('button', { name: 'Limit', exact: true }).click();
  await page.getByLabel('Order price').fill(price);
}

/** NAS100 quote with a 0.50 spread, shared by the default-SL scenarios. */
const nasdaqQuote: QuoteSnapshot = {
  symbol: 'NAS100',
  bid: '30431.74',
  ask: '30432.24',
  last: '30432',
  timeMs: 0,
  volume: 0,
  volumeReal: '0',
  flags: 3,
};

test('volume limits are shown without the broker decimals trailing zeros', () => {
  const lots = brokerSymbolFixture('TEST', 'Test instrument', {
    volumeMin: '0.10000000',
    volumeMax: '1000.00000000',
    volumeStep: '0.01000000',
  });
  const range = 'Volume must be between 0.1 and 1000.';
  expect(orderVolumeIssue('0.05', lots)).toBe(range);
  expect(orderVolumeIssue('1000.5', lots)).toBe(range);
  expect(orderVolumeIssue('0.105', lots)).toBe('Volume must respect 0.01 step (min 0.1, max 1000)');
  expect(orderVolumeIssue('0.11', lots)).toBeUndefined();
});

test('pending order TP distances use the executable entry reference', () => {
  const buyLimit = stopDistanceGuard(instrument, 'buy', '98', '', '98.50', quote, 'limit', '');
  expect(buyLimit?.tpTooClose).toBe(false); // Below the current ask, safely above the buy limit.

  const buyStopLimit = deriveOrderTicket({
    symbol: 'TEST',
    bridgeState: 'disconnected',
    account: undefined,
    stagedOnChart: false,
    riskSide: 'buy',
    entry: '105',
    stopLoss: '',
    takeProfit: '99.50',
    slOn: false,
    tpOn: true,
    orderKind: 'stop_limit',
    limitPrice: '99',
    timeInForce: 'gtc',
    unitsMode: 'units',
    orderVolume: '',
    orderCheck: undefined,
    riskPreview: undefined,
    draftVersion: 0,
    riskLoading: false,
    instrument,
    quote,
    marketOpen: true,
  });
  expect(buyStopLimit.stopGuard?.tpTooClose).toBe(false); // Uses resting 99, not trigger 105 or ask 101.

  const sellLimit = stopDistanceGuard(instrument, 'sell', '103', '', '102.50', quote, 'limit', '');
  expect(sellLimit?.tpTooClose).toBe(false); // Sell-side mirror: target is above the current bid.
});

test('pending TP must be strictly beyond the minimum distance from its reference', () => {
  expect(stopDistanceGuard(instrument, 'buy', '98', '', '98', quote, 'limit', '')?.tpTooClose).toBe(true);
  expect(stopDistanceGuard(instrument, 'buy', '98', '', '98.20', quote, 'limit', '')?.tpTooClose).toBe(true);
  expect(stopDistanceGuard(instrument, 'buy', '98', '', '98.50', quote, 'limit', '')?.tpTooClose).toBe(false);
  expect(stopDistanceGuard(instrument, 'sell', '103', '', '103', quote, 'limit', '')?.tpTooClose).toBe(true);
  expect(stopDistanceGuard(instrument, 'sell', '103', '', '102.80', quote, 'limit', '')?.tpTooClose).toBe(true);
  expect(stopDistanceGuard(instrument, 'sell', '103', '', '102.50', quote, 'limit', '')?.tpTooClose).toBe(false);
  expect(stopDistanceGuard(instrument, 'buy', '105', '', '99', quote, 'stop_limit', '99')?.tpTooClose).toBe(true);
  expect(stopDistanceGuard(instrument, 'buy', '105', '', '99.20', quote, 'stop_limit', '99')?.tpTooClose).toBe(true);
});

test('market TP retains its live quote-side guard and invalid stop-limit price has no fallback reference', () => {
  expect(stopDistanceGuard(instrument, 'buy', '98', '', '101.20', quote, 'market', '')?.tpTooClose).toBe(true);
  expect(stopDistanceGuard(instrument, 'buy', '105', '', '99.50', quote, 'stop_limit', '')?.tpTooClose).toBe(false);
  expect(stopDistanceGuard(undefined, 'buy', '98', '', '98.50', quote, 'limit', '')).toBeUndefined();
  expect(orderEntryPrice('stop_limit', '105', '99')).toBe('99');
  expect(orderEntryPrice('stop_limit', '105', '')).toBe('');
  expect(orderEntryPrice('limit', '98', '99')).toBe('98');
});

test('Buy Limit accepts a TP between its entry and the live ask and sends the draft to OrderCheck', async ({
  page,
}) => {
  const { collected, ticket } = await openTicket(page);
  await stageBuyLimit(page, ticket, '1.08000');
  await fillExitPrice(page, 'Take profit', '1.08200');

  expect(await sendOrderCheck(page, ticket)).toMatchObject({
    side: 'buy',
    orderKind: 'limit',
    entry: '1.08000',
    takeProfit: '1.08200',
  });
  expect(collected.pageErrors).toEqual([]);
  expect(collected.consoleErrors).toEqual([]);
});

test('Buy Stop Limit uses its resting price for risk sizing and TP ticks, then checks trigger and exits', async ({
  page,
}) => {
  const { collected, ticket } = await openTicket(page);
  await ticket.locator('.ticket-quote-side.buy').click();
  await ticket.getByRole('button', { name: 'Stop Limit', exact: true }).click();
  await ticket.locator('.ticket-menu-trigger').click();
  await ticket.getByRole('menuitemradio', { name: 'Risk, USD' }).click();
  await page.getByLabel('Order price').fill('1.09000');
  await page.getByLabel('Limit price').fill('1.08000');
  await fillExitPrice(page, 'Stop loss', '1.07800');
  await fillExitPrice(page, 'Take profit', '1.08200');
  await page.getByLabel('Swap Take profit input to ticks').click();
  await expect(page.getByLabel('Take profit ticks')).toHaveValue('200');
  await page.getByLabel('Swap Take profit input to price').click();

  await page.getByLabel('Risk amount').fill('25');
  await expect
    .poll(async () => (await latestInvoke(page, 'request_risk_preview'))?.args)
    .toMatchObject({ entry: '1.08000', stopLoss: '1.07800', takeProfit: '1.08200' });

  expect(await sendOrderCheck(page, ticket)).toMatchObject({
    side: 'buy',
    orderKind: 'stop_limit',
    entry: '1.09000',
    limitPrice: '1.08000',
    stopLoss: '1.07800',
    takeProfit: '1.08200',
  });
  expect(collected.pageErrors).toEqual([]);
  expect(collected.consoleErrors).toEqual([]);
});

test('Sell Limit accepts the mirrored TP above the live bid', async ({ page }) => {
  const { collected, ticket } = await openTicket(page);
  await ticket.locator('.ticket-quote-side.sell').click();
  await ticket.getByRole('button', { name: 'Limit', exact: true }).click();
  await page.getByLabel('Order price').fill('1.09000');
  await fillExitPrice(page, 'Take profit', '1.08800');

  expect(await sendOrderCheck(page, ticket)).toMatchObject({
    side: 'sell',
    orderKind: 'limit',
    entry: '1.09000',
    takeProfit: '1.08800',
  });
  expect(collected.pageErrors).toEqual([]);
  expect(collected.consoleErrors).toEqual([]);
});

test('Market still rejects a buy TP below the current ask without requesting OrderCheck', async ({ page }) => {
  const { ticket } = await openTicket(page);
  await ticket.locator('.ticket-quote-side.buy').click();
  await fillExitPrice(page, 'Take profit', '1.08200');

  await expect(ticket.locator('.ticket-cta')).toBeDisabled();
  expect(await wasInvoked(page, 'request_order_check')).toBeUndefined();
});

test('rendered risk freshness rejects an old preview and accepts the current version', async ({ page }) => {
  const collected = await gotoWithStub(page, {
    symbolInfo: eurusd,
    responses: { request_risk_preview: null },
  });
  await openTradePanel(page);
  const ticket = page.locator('section.order-ticket');
  await expect(ticket.locator('.ticket-tick-value')).toBeVisible();
  await ticket.locator('.ticket-quote-side.buy').click();
  // A market draft is exempt from preview freshness at the check stage (it
  // follows every quote tick), so this case has to be a pending order for the
  // gate below to be the thing under test.
  await ticket.getByRole('button', { name: 'Limit', exact: true }).click();
  await ticket.locator('.ticket-menu-trigger').click();
  await ticket.getByRole('menuitemradio', { name: 'Risk, USD' }).click();
  await page.getByLabel('Order price').fill('1.08000');
  await fillExitPrice(page, 'Stop loss', '1.07900');
  await page.getByLabel('Risk amount').fill('25');
  await expect.poll(async () => (await latestInvoke(page, 'request_risk_preview'))?.args.riskAmount).toBe('25');
  const oldRequest = (await latestInvoke(page, 'request_risk_preview'))!;
  const preview = {
    ...oldRequest.args,
    riskBudget: '25.00',
    volume: '0.10',
    estimatedRisk: '12.50',
    estimatedReward: '25.00',
    estimatedMargin: '105.00',
    rr: '2.00',
    currency: 'USD',
    quotedAtMs: STUB_NOW,
  };
  await pushEvent(page, 'risk-preview', preview);
  await expect(ticket.locator('.ticket-cta')).toBeEnabled();
  await page.getByLabel('Risk amount').fill('50');
  await expect.poll(async () => (await latestInvoke(page, 'request_risk_preview'))?.args.riskAmount).toBe('50');
  const currentRequest = (await latestInvoke(page, 'request_risk_preview'))!;
  expect(Number(currentRequest.args.draftVersion)).toBeGreaterThan(Number(oldRequest.args.draftVersion));
  await pushEvent(page, 'risk-preview', preview);
  await expect(ticket.locator('.ticket-cta')).toBeDisabled();
  await pushEvent(page, 'risk-preview', { ...preview, ...currentRequest.args, riskBudget: '50.00' });
  await expect(ticket.locator('.ticket-cta')).toBeEnabled();
  await ticket.locator('.ticket-cta').click();
  await expect(ticket.getByRole('button', { name: 'Send order', exact: true })).toBeEnabled();
  expect((await latestInvoke(page, 'request_order_check'))?.args.draftVersion).toBe(currentRequest.args.draftVersion);
  expect(collected.pageErrors).toEqual([]);
  expect(collected.consoleErrors).toEqual([]);
});

test('no-SL draft edits advance the rendered freshness token without requesting a preview', async ({ page }) => {
  const { collected, ticket } = await openTicket(page);
  await stageBuyLimit(page, ticket, '1.08000');
  await ticket.locator('.ticket-cta').click();
  await expect(ticket.getByRole('button', { name: 'Send order', exact: true })).toBeEnabled();
  const first = (await latestInvoke(page, 'request_order_check'))!;
  await ticket.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByLabel('Order price').fill('1.07900');
  await ticket.locator('.ticket-cta').click();
  await expect(ticket.getByRole('button', { name: 'Send order', exact: true })).toBeEnabled();
  const second = (await latestInvoke(page, 'request_order_check'))!;
  expect(Number(second.args.draftVersion)).toBeGreaterThan(Number(first.args.draftVersion));
  expect(await latestInvoke(page, 'request_risk_preview')).toBeUndefined();
  expect(collected.pageErrors).toEqual([]);
  expect(collected.consoleErrors).toEqual([]);
});

test('risk input uses the latest market quote for its default stop', async ({ page }) => {
  const { ticket, collected } = await openTicket(page);
  await ticket.locator('.ticket-quote-side.buy').click();
  await ticket.locator('.ticket-menu-trigger').click();
  await ticket.getByRole('menuitemradio', { name: 'Risk, USD' }).click();
  await pushEvent(page, 'quote-update', {
    ...quote,
    symbol: 'EURUSD',
    bid: '1.08540',
    ask: '1.08560',
    last: '1.08540',
    timeMs: STUB_NOW + 1000,
  });
  await expect(page.getByLabel('Order price')).toHaveValue('1.08560');
  await page.getByLabel('Risk amount').fill('25');
  await page.getByLabel('Swap Stop loss input to price').click();
  await expect(page.getByLabel('Stop loss price')).toHaveValue('1.08518');
  expect(collected.pageErrors).toEqual([]);
  expect(collected.consoleErrors).toEqual([]);
});

test('market quote changes update stop validation and the review gate', async ({ page }) => {
  const { ticket } = await openTicket(page);
  await ticket.locator('.ticket-quote-side.buy').click();
  await fillExitPrice(page, 'Stop loss', '1.08400');
  const action = ticket.locator('.ticket-cta');
  await expect(action).toBeEnabled();
  await pushEvent(page, 'quote-update', {
    ...quote,
    symbol: 'EURUSD',
    bid: '1.08410',
    ask: '1.08500',
    last: '1.08410',
    timeMs: STUB_NOW + 1000,
  });
  await expect(action).toBeDisabled();
  await expect(page.getByLabel('Stop loss price')).toHaveClass(/invalid/);
  await pushEvent(page, 'quote-update', {
    ...quote,
    symbol: 'EURUSD',
    bid: '1.08460',
    ask: '1.08500',
    last: '1.08460',
    timeMs: STUB_NOW + 2000,
  });
  await expect(action).toBeEnabled();
  await action.click();
  await expect(page.locator('.order-check-result')).toBeVisible();
  expect((await latestInvoke(page, 'request_order_check'))?.args).toMatchObject({
    entry: '1.085',
    stopLoss: '1.08400',
    side: 'buy',
  });
});

test('review action reads the latest draft fields after editing', async ({ page }) => {
  const { ticket } = await openTicket(page);
  await ticket.locator('.ticket-quote-side.buy').click();
  await ticket.getByRole('button', { name: 'Limit', exact: true }).click();
  await page.getByLabel('Order price').fill('1.08000');
  await page.getByLabel('Units', { exact: true }).fill('0.25');
  await ticket.getByRole('button', { name: 'Extra settings' }).click();
  await chooseOption(ticket.getByRole('button', { name: 'Time in force', exact: true }), 'Day');
  await ticket.locator('.ticket-cta').click();
  await expect(page.locator('.order-check-result')).toBeVisible();
  expect((await latestInvoke(page, 'request_order_check'))?.args).toMatchObject({
    entry: '1.08000',
    volume: '0.25',
    timeInForce: 'day',
    orderKind: 'limit',
  });
});

test('Escape in an open ticket drop-down closes only the list and keeps the staged draft', async ({ page }) => {
  const { ticket } = await openTicket(page);
  await ticket.locator('.ticket-quote-side.buy').click();
  const cta = ticket.locator('.ticket-cta');
  await expect(cta).toBeEnabled();
  await ticket.getByRole('button', { name: 'Extra settings' }).click();
  await escapeOpenList(ticket.getByRole('button', { name: 'Time in force', exact: true }));
  await expect(cta).toBeEnabled();
});

test('Time in force reads at 11px, closed and open', async ({ page }) => {
  const timeInForceFontSize = '11px';
  const priceReferenceFontSize = '12px';
  const { ticket } = await openTicket(page);
  await ticket.getByRole('button', { name: 'Extra settings' }).click();
  const timeInForce = ticket.getByRole('button', { name: 'Time in force', exact: true });
  await expect(timeInForce).toHaveCSS('font-size', timeInForceFontSize);
  await expect(page.getByRole('button', { name: 'Price reference', exact: true })).toHaveCSS(
    'font-size',
    priceReferenceFontSize,
  );
  await timeInForce.click();
  await expect(page.getByRole('listbox')).toHaveCSS('font-size', timeInForceFontSize);
});

/** Starts the review of a Buy draft whose OrderCheck request the stub rejects with `reason`; returns the alerts. */
async function startReviewWithRejectedOrderCheck(page: Page, reason: string) {
  await gotoWithStub(page, { symbolInfo: eurusd, failures: { request_order_check: reason } });
  await openTradePanel(page);
  const ticket = page.locator('section.order-ticket');
  await expect(ticket.locator('.ticket-tick-value')).toBeVisible();
  await ticket.locator('.ticket-quote-side.buy').click();
  const cta = ticket.locator('.ticket-cta');
  await expect(cta).toBeEnabled();
  await cta.click();
  await expect.poll(() => wasInvoked(page, 'request_order_check')).toBeTruthy();
  return page.locator('.notification-region [role=alert]');
}

test('a rejected OrderCheck request shows the backend reason in the notification', async ({ page }) => {
  const reason = 'EA is not connected';
  const alerts = await startReviewWithRejectedOrderCheck(page, reason);
  await expect(alerts).toHaveText(`OrderCheck could not be requested: ${reason}`);
});

test('a rejected OrderCheck request with the stop-distance reason raises no notification', async ({ page }) => {
  const alerts = await startReviewWithRejectedOrderCheck(page, 'stop_loss too close: distance 0.14, required >= 0.20');
  await expect(alerts).toHaveCount(0);
});

test('RR uses broker money estimates when they differ from price distances', () => {
  expect(
    riskRewardRatio('buy', '100', '99', '101', {
      estimatedRisk: '57.56',
      estimatedReward: '56.19',
    }),
  ).toBe('0.98');
  expect(
    riskRewardRatio('sell', '100', '101', '99', {
      estimatedRisk: '57.56',
      estimatedReward: '56.19',
    }),
  ).toBe('0.98');
  expect(riskRewardRatio('buy', '100', '99', '101')).toBe('1.00');
});

/** The ticket's Ask/Bid drop-down that a price offset is measured from. */
function priceReference(page: Page): Locator {
  return page.getByRole('button', { name: 'Price reference', exact: true });
}

test('pending price offsets preserve entry on swap and follow the selected quote', async ({ page }) => {
  await openTicket(page);
  await page.locator('.ticket-quote-side.buy').click();
  await page.getByRole('button', { name: 'Limit', exact: true }).click();
  await page.getByLabel('Order price', { exact: true }).fill('1.08000');
  await page.getByRole('button', { name: 'Enter price as an offset from the reference', exact: true }).click();
  await expect(page.getByLabel('Price offset in ticks')).toHaveValue('-500');
  await chooseOption(priceReference(page), 'Bid');
  await page.getByLabel('Price offset in ticks').fill('-10');
  await page.getByRole('button', { name: 'Enter an absolute price', exact: true }).click();
  await expect(page.getByLabel('Order price', { exact: true })).toHaveValue('1.0845');
  await page.getByRole('button', { name: 'Enter price as an offset from the reference', exact: true }).click();
  await pushEvent(page, 'quote-update', {
    symbol: 'EURUSD',
    timeMs: STUB_NOW + 1000,
    bid: '1.08600',
    ask: '1.08630',
    last: '1.08610',
    volume: 0,
    volumeReal: '0',
    flags: 0,
  });
  await page.getByRole('button', { name: 'Enter an absolute price', exact: true }).click();
  await expect(page.getByLabel('Order price', { exact: true })).toHaveValue('1.0859');
  await page.getByRole('button', { name: 'Enter price as an offset from the reference', exact: true }).click();
  await chooseOption(priceReference(page), 'Ask');
  await page.getByLabel('Price offset in ticks').fill('10');
  await page.getByRole('button', { name: 'Enter an absolute price', exact: true }).click();
  await expect(page.getByLabel('Order price', { exact: true })).toHaveValue('1.0864');
  await page.getByRole('button', { name: 'Enter price as an offset from the reference', exact: true }).click();
  await expectOptionLabels(priceReference(page), ['Ask', 'Bid']);
  await page.getByLabel('Price offset in ticks').fill('');
  await expect(page.locator('section.order-ticket .ticket-cta')).toBeDisabled();
  await page.getByRole('button', { name: 'Market', exact: true }).click();
  await expect(page.getByLabel('Price offset in ticks')).toHaveCount(0);
  await expect(page.getByLabel('Order price', { exact: true })).toBeDisabled();
  await expect(
    page.getByRole('button', { name: 'Enter price as an offset from the reference', exact: true }),
  ).toBeDisabled();
});

for (const side of ['buy', 'sell'] as const) {
  test(`${side} default SL uses the visible range when metadata is missing`, () => {
    const stop = Number(defaultStopLossPrice(100, side, 'limit', undefined, undefined, { min: 99.98, max: 100.02 }));
    expect(stop).toBeGreaterThan(99.98);
    expect(stop).toBeLessThan(100.02);
    expect(side === 'buy' ? stop < 100 : stop > 100).toBe(true);
  });
  test(`${side} default SL respects spread and broker minimum without changing chart range`, () => {
    const result = defaultStopLossPrice(side === 'buy' ? 30432.24 : 30431.74, side, 'market', instrument, nasdaqQuote, {
      min: 30400,
      max: 30460,
    });
    const stop = Number(result);
    expect(stop).toBeGreaterThan(30400);
    expect(stop).toBeLessThan(30460);
    const reference = side === 'buy' ? 30431.74 : 30432.24;
    expect(side === 'buy' ? reference - stop : stop - reference).toBeGreaterThan(20 * Number(instrument.tickSize));
  });
}

test('default SL declines when the visible range has no room for the broker minimum', () => {
  expect(
    defaultStopLossPrice(30432.24, 'buy', 'market', instrument, nasdaqQuote, { min: 30431.7, max: 30432.5 }),
  ).toBeUndefined();
});

test('risk entry reports when the broker minimum cannot fit a visible SL', async ({ page }) => {
  const collected = await gotoWithStub(page, { symbolInfo: { ...eurusd, stopsLevel: 1000000 } });
  await openTradePanel(page);
  await page.locator('.ticket-quote-side.buy').click();
  await page.locator('.ticket-menu-trigger').click();
  await page.getByRole('menuitemradio', { name: 'Risk, USD' }).click();
  await page.getByLabel('Risk amount').fill('1000');
  await expect(page.getByRole('alert').filter({ hasText: 'No valid stop loss fits' })).toBeVisible();
  await expect(page.getByLabel('Stop loss enabled')).not.toBeChecked();
  await expect(page.getByLabel('Stop loss ticks')).toHaveValue('');
  expect(await wasInvoked(page, 'request_risk_preview')).toBeUndefined();
  expect(await wasInvoked(page, 'submit_order')).toBeUndefined();
  expect(collected.pageErrors).toEqual([]);
  expect(collected.consoleErrors).toEqual([]);
});
