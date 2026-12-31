import { expect, type Page } from '@playwright/test';
import { openTradePanel } from './panel';
import { gotoWithStub, openPositionFixture, STUB_NOW, wasInvoked } from './tauriStub';

/** The login the stub bridge reports, which every portfolio fixture belongs to. */
const STUB_ACCOUNT_LOGIN = '50123456';

/** A `portfolio-snapshot` payload whose positions allow partial close (min 0.01, step 0.01). */
export function portfolioSnapshot(positions: Record<string, unknown>[]) {
  return {
    accountLogin: STUB_ACCOUNT_LOGIN,
    capturedAtMs: STUB_NOW,
    positions: positions.map((position) =>
      openPositionFixture({ volume_min: '0.01', volume_step: '0.01', ...position }),
    ),
    orders: [],
  };
}

/**
 * A `get_portfolio_snapshot` body holding one open 0.10-lot EURUSD position — 50 points of stop loss
 * and of take profit around its entry — and the pending `orders` the caller names.
 */
export function openPositionSnapshot(orders: Record<string, unknown>[] = []) {
  return {
    accountLogin: STUB_ACCOUNT_LOGIN,
    capturedAtMs: STUB_NOW,
    positions: [openPositionFixture({ volume: '0.10' })],
    orders,
  };
}

/**
 * Confirms a position close in the trader's dialog and waits for the recorded `close_position`
 * command: one-click trading is off by default, so every close waits for that confirmation.
 */
export async function confirmPositionClose(page: Page) {
  await page.getByRole('button', { name: 'Close position' }).click();
  await expect.poll(async () => (await wasInvoked(page, 'close_position')) !== undefined).toBe(true);
}

export async function openPortfolio(
  page: Page,
  position: Record<string, unknown> = {},
  options: {
    partialClose?: boolean;
    failures?: Record<string, string>;
    morePositions?: Record<string, unknown>[];
  } = {},
) {
  await gotoWithStub(page, {
    partialClose: options.partialClose ?? true,
    failures: options.failures,
    responses: { get_portfolio_snapshot: portfolioSnapshot([position, ...(options.morePositions ?? [])]) },
  });
  await openTradePanel(page);
  const row = page.locator('.portfolio-row');
  return {
    row,
    mainClose: row.getByRole('button', { name: 'Close', exact: true }),
    menuButton: row.getByLabel('Close part of position'),
  };
}
