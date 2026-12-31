import { expect, type Locator, type Page } from '@playwright/test';
import type { BrokerSymbol } from '../../src/shared/bridge/types';
import { brokerSymbolFixture, pushEvent, stubInvocations } from './tauriStub';

/**
 * Opens the slide-out trade panel (topbar "Panel" button) and waits until the
 * drawer is visible.
 *
 * Since the fullscreen-chart layout change the drawer is CLOSED by default
 * (`aside.trade-panel` is translated off-screen and visibility-hidden), so
 * every test that asserts or clicks panel content — order ticket, Positions
 * card — must open it first. Idempotent: a test that already opened the panel
 * can call this safely.
 */
export async function openTradePanel(page: Page): Promise<void> {
  const panel = page.locator('aside.trade-panel');
  if (await panel.isVisible()) {
    return;
  }
  await page.getByLabel('Toggle trade panel').click();
  await expect(page.getByLabel('Toggle trade panel')).toHaveAttribute('aria-expanded', 'true');
  await expect(panel).toBeVisible();
}

/**
 * Opens the trade panel and returns the order ticket once its live tick value is rendered, so
 * every scenario starts from a ticket that already follows the current quote.
 */
export async function openOrderTicket(page: Page): Promise<Locator> {
  await openTradePanel(page);
  const ticket = page.locator('section.order-ticket');
  await expect(ticket.locator('.ticket-tick-value')).toBeVisible();
  return ticket;
}

/** Opens the symbol-search dialog from the header button. */
export async function openSymbolSearch(page: Page): Promise<{ dialog: Locator; input: Locator }> {
  await page.getByRole('button', { name: 'Search symbols' }).click();
  const dialog = page.getByRole('dialog', { name: 'Search symbols' });
  return { dialog, input: dialog.getByPlaceholder('Search symbol — e.g. NAS100') };
}

/**
 * Types `query`, waits until the stub has seen `requestCount` search requests in
 * total, then answers with `symbols` as the live result for that query.
 */
export async function answerSymbolSearch(
  page: Page,
  input: Locator,
  query: string,
  symbols: BrokerSymbol[],
  requestCount = 1,
): Promise<void> {
  await input.fill(query);
  await expect
    .poll(async () => (await stubInvocations(page)).filter((entry) => entry.cmd === 'search_symbols'))
    .toHaveLength(requestCount);
  await pushEvent(page, 'symbol-search-result', { query, source: 'live', symbols });
}

/** Clicks the first result row whose text contains `symbol`. */
export async function chooseSearchResult(dialog: Locator, symbol: string): Promise<void> {
  await dialog.locator('.search-result-row').filter({ hasText: symbol }).getByRole('button').first().click();
}

/**
 * Types `symbol` into the header search, waits until the stub's live results leave exactly one
 * row for it and picks that row. Returns the dialog, so each caller keeps its own expectation
 * about what the pick left on screen.
 */
export async function searchAndPickSymbol(page: Page, symbol: string): Promise<Locator> {
  const { dialog, input } = await openSymbolSearch(page);
  await input.fill(symbol);
  await expect(dialog.locator('.search-result-row')).toHaveCount(1);
  await chooseSearchResult(dialog, symbol);
  return dialog;
}

/**
 * Opens the header search, answers its first query with the NAS100 fixture and picks that
 * result, for the specs whose subject is what the pick leaves on screen.
 */
export async function searchAndPickNas100(page: Page): Promise<void> {
  const { dialog, input } = await openSymbolSearch(page);
  await answerSymbolSearch(page, input, 'NAS100', [brokerSymbolFixture('NAS100', 'US Tech 100')]);
  await chooseSearchResult(dialog, 'NAS100');
}

/** Clicks the ticket's buy side, opens its sizing menu and picks `sizing` from it. */
export async function chooseTicketSizing(page: Page, sizing: string): Promise<void> {
  await page.locator('section.order-ticket .ticket-quote-side.buy').click();
  await page.locator('.ticket-menu-trigger').click();
  await page.getByRole('menuitemradio', { name: sizing }).click();
}

/** Picks `side` on the ticket and switches it to a pending Limit order. */
export async function chooseLimitOrder(ticket: Locator, side: 'buy' | 'sell'): Promise<void> {
  await ticket.locator(`.ticket-quote-side.${side}`).click();
  await ticket.getByRole('button', { name: 'Limit', exact: true }).click();
}

/** Picks `side` on the ticket, switches it to a pending Limit order and enters `price` as its entry. */
export async function stageLimitOrder(page: Page, side: 'buy' | 'sell', price: string): Promise<void> {
  await chooseLimitOrder(page.locator('section.order-ticket'), side);
  await page.getByLabel('Order price').fill(price);
}

/** Enables a ticket exit, switches its input to price mode and enters `price`. */
export async function fillExitPrice(page: Page, label: 'Take profit' | 'Stop loss', price: string): Promise<void> {
  await page.getByLabel(`${label} enabled`).check();
  await page.getByLabel(`Swap ${label} input to price`).click();
  await page.getByLabel(`${label} price`).fill(price);
}

/**
 * A portfolio snapshot whose single NAS100 buy position carries the long index values that once
 * overflowed the trade panel: the Positions card has to fit them (wrap them, or clip them without
 * widening the panel) at any drawer width.
 *
 * `capturedAtMs` stamps both the snapshot and the position, so each spec keeps its own fixed instant.
 */
export function longIndexPortfolioSnapshot(capturedAtMs: number) {
  return {
    accountLogin: '50123456',
    capturedAtMs,
    positions: [
      {
        ticket: '1001',
        positionId: '885001',
        symbol: 'NAS100',
        timeMs: capturedAtMs,
        magic: 0,
        side: 'buy' as const,
        volume: '4.00000000',
        priceOpen: '30335.00',
        priceCurrent: '30375.67',
        profit: '80.68',
        swap: '0.00',
        stopLoss: '30355.63',
        takeProfit: '30385.99',
      },
    ],
    orders: [],
  };
}
