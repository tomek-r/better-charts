import { expect, test, type Locator, type Page } from '@playwright/test';
import { openTwoSymbolCharts, SECOND_CHART_ID } from './helpers/chartGridPage';
import { completeOrderCheck, fillRiskDraft } from './helpers/orderReviewPage';
import { openTradePanel } from './helpers/panel';
import { STUB_CHART_ID, stubInvocations } from './helpers/tauriStub';

// Order tickets in the real chart grid: the ticket, its draft and its order check belong to the
// active chart, so a press on a chart of another symbol leaves nothing of the order the chart
// it left behind carried.

/** The share of a pane's width a press lands on, clear of the right edge the trade panel slides over. */
const PANE_PRESS_X_SHARE = 0.2;
/** The share of a pane's height a press lands on, midway down the chart. */
const PANE_PRESS_Y_SHARE = 0.5;

/** The pane the window opens on EURUSD: the first chart, and the one the window starts active on. */
const EURUSD_PANE_INDEX = 0;
/** The pane the window opens on GBPUSD: the second chart, right of the EURUSD one. */
const GBPUSD_PANE_INDEX = 1;

/** The order ticket of the trade panel, whose staged side, stop loss and review a case reads. */
function orderTicket(page: Page): Locator {
  return page.locator('section.order-ticket');
}

/** The commands the window has sent the host, in the order it sent them. */
async function sentCommands(page: Page): Promise<string[]> {
  return (await stubInvocations(page)).map((entry) => entry.cmd);
}

/** The args of every risk preview the window asked for, oldest first. */
async function riskPreviewArgs(page: Page): Promise<Array<Record<string, unknown>>> {
  return (await stubInvocations(page))
    .filter((entry) => entry.cmd === 'request_risk_preview')
    .map((entry) => entry.args);
}

/** The chart ids the window has asked the host's history for, in the order it asked. */
async function historyChartIds(page: Page): Promise<string[]> {
  return (await stubInvocations(page))
    .filter((entry) => entry.cmd === 'request_history')
    .map((entry) => String(entry.args.chartId));
}

/** Opens the two-symbol window on EURUSD, the first chart, with the trade panel open and both charts live. */
async function openEurUsdChart(page: Page): Promise<void> {
  await openTwoSymbolCharts(page, { activeChartId: STUB_CHART_ID });
  await openTradePanel(page);
  await expect.poll(() => historyChartIds(page)).toContain(STUB_CHART_ID);
  await expect.poll(() => historyChartIds(page)).toContain(SECOND_CHART_ID);
}

/** Presses `pane` to make its chart the active one, inside the chart's own body. */
async function pressPane(pane: Locator): Promise<void> {
  const box = await pane.boundingBox();
  if (box === null) {
    throw new Error('The chart pane has no box to press in.');
  }
  await pane.click({ position: { x: box.width * PANE_PRESS_X_SHARE, y: box.height * PANE_PRESS_Y_SHARE } });
}

/** The chart pane at `paneIndex` in the grid, counting from the left one. */
function chartPane(page: Page, paneIndex: number): Locator {
  return page.locator('.chart-pane').nth(paneIndex);
}

/** Presses `pane` and confirms the press made its chart the active one. */
async function pressPaneAndConfirmActive(pane: Locator): Promise<void> {
  await pressPane(pane);
  await expect(pane).toHaveClass(/chart-pane-active/);
}

/** Stages a market buy on the active chart with its stop loss entered and a risk budget of 25 USD. */
async function stageBuyWithStopLoss(page: Page): Promise<void> {
  await orderTicket(page).locator('.ticket-quote-side.buy').click();
  await page.locator('.ticket-menu-trigger').click();
  await page.getByRole('menuitemradio', { name: 'Risk, USD' }).click();
  await page.getByLabel('Stop loss enabled').check();
  await page.getByLabel('Stop loss price').fill('1.0800');
  await page.getByLabel('Risk amount').fill('25');
}

/** Opens the two-symbol window on EURUSD and stages a buy there with its stop loss, as both cases read it. */
async function openWithStagedBuy(page: Page): Promise<void> {
  await openEurUsdChart(page);
  await fillRiskDraft(page);
  await expect(orderTicket(page).locator('.ticket-quote-side.buy')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Stop loss enabled')).toBeChecked();
}

test('pressing the GBPUSD pane clears the staged EURUSD buy and its stop loss without dispatching', async ({
  page,
}) => {
  await openWithStagedBuy(page);
  const ticket = orderTicket(page);

  await pressPaneAndConfirmActive(chartPane(page, GBPUSD_PANE_INDEX));

  await expect(ticket.locator('.ticket-quote-side.active')).toHaveCount(0);
  await expect(page.getByLabel('Stop loss enabled')).not.toBeChecked();
  const commands = await sentCommands(page);
  expect(commands).not.toContain('submit_order');
  expect(commands).not.toContain('request_order_check');
});

test('pressing the GBPUSD pane drops the accepted EURUSD review and leaves no send button', async ({ page }) => {
  await openEurUsdChart(page);
  await completeOrderCheck(page);
  const send = page.locator('.ticket-cta.send');
  await expect(send).toBeEnabled();

  await pressPane(chartPane(page, GBPUSD_PANE_INDEX));

  await expect(page.locator('.ticket-review-head')).toHaveCount(0);
  await expect(page.locator('.order-check-result')).toHaveCount(0);
  await expect(send).toHaveCount(0);
  expect(await sentCommands(page)).not.toContain('submit_order');
});

test('after the press a staged buy asks for a GBPUSD risk preview and never a EURUSD one', async ({ page }) => {
  await openEurUsdChart(page);
  await pressPaneAndConfirmActive(chartPane(page, GBPUSD_PANE_INDEX));

  await stageBuyWithStopLoss(page);

  await expect
    .poll(async () => (await riskPreviewArgs(page)).at(-1))
    .toMatchObject({ symbol: 'GBPUSD', stopLoss: '1.0800', riskAmount: '25' });
  expect((await riskPreviewArgs(page)).map((args) => args.symbol)).not.toContain('EURUSD');
});

test('pressing the pane that is already active keeps the staged buy and its stop loss', async ({ page }) => {
  await openWithStagedBuy(page);
  const ticket = orderTicket(page);

  await pressPane(chartPane(page, EURUSD_PANE_INDEX));

  await expect(ticket.locator('.ticket-quote-side.buy')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Stop loss enabled')).toBeChecked();
  await expect(page.getByLabel('Stop loss price')).toHaveValue('1.0800');
});
