import { expect, type Page } from '@playwright/test';
import { CHART_HOST_SELECTOR } from './chartHost';
import { brokerSymbolFixture, gotoWithStub, stubInvocations } from './tauriStub';
import { tradingPortfolio } from './tradingPortfolio';

/**
 * The chart's trading lines as the browser cases drive them: the desk whose one position and one pending order
 * draw the chips and the stop loss line, that line's place on the chart, and the execution commands the chart
 * may never send.
 */

/** Where the chart draws the chips and lines a desk with one position and one pending order trades against. */
interface TradingLineGeometry {
  readonly posCloses: Array<{ id: string; x: number; y: number; r: number }>;
  readonly posReverses: Array<{ id: string; x: number; y: number; r: number }>;
  readonly orderCancels: Array<{ id: string; x: number; y: number; r: number }>;
  readonly slClears: Array<{ id: string; x: number; y: number; r: number }>;
  readonly slLines: Array<{ id: string; y: number }>;
}

/** The execution commands only a release of a trading gesture may send. */
const ORDER_COMMANDS = ['modify_order', 'close_position', 'cancel_order'];

/** How long a wrong dispatch is given to land before a case asserts that no command went out. */
const NO_COMMAND_GRACE_MS = 200;

/** How far along the host a press takes hold of the stop loss line, right of the pane's middle. */
const SL_LINE_X_SHARE = 0.65;

/** Where the chart draws the trading lines right now, as the stage's trading test surface reads them. */
export async function tradingLineGeometry(page: Page): Promise<TradingLineGeometry> {
  return page.evaluate(() => {
    const w = window as unknown as { __stagedWidgetTest: { realTrading(): TradingLineGeometry } };
    return w.__stagedWidgetTest.realTrading();
  });
}

/** Boots the desk with one position and one pending order, and waits until the chart draws their lines. */
export async function readyWithTradingLines(page: Page): Promise<void> {
  await gotoWithStub(page, {
    responses: {
      get_portfolio_snapshot: tradingPortfolio,
      get_execution_safety_status: {
        journalState: 'ready',
        commandCount: 0,
        dispatchEnabled: true,
        message: 'Stub execution gate',
      },
      get_execution_queue_status: { pending: 0, inFlight: null, dispatchEnabled: true },
    },
    symbolInfo: brokerSymbolFixture('EURUSD', 'Euro vs US Dollar', { digits: 4, tickSize: '0.0001' }),
  });
  await expect.poll(async () => (await tradingLineGeometry(page)).slLines.length).toBe(1);
  await expect.poll(async () => (await tradingLineGeometry(page)).posCloses.length).toBe(1);
  await expect.poll(async () => (await tradingLineGeometry(page)).orderCancels.length).toBe(1);
}

/** The execution commands the bridge received, in the order they landed. */
export async function sentOrderCommands(page: Page) {
  const invocations = await stubInvocations(page);
  return invocations.filter((entry) => ORDER_COMMANDS.includes(entry.cmd)).map((entry) => entry.cmd);
}

/** Asserts the chart sent no execution command, giving any wrong asynchronous dispatch time to land first. */
export async function expectNoOrderCommand(page: Page): Promise<void> {
  await page.waitForTimeout(NO_COMMAND_GRACE_MS);
  expect(await sentOrderCommands(page)).toEqual([]);
}

/** Waits for a released drag to send one command and pins it to the stop loss modification. */
export async function expectSingleModifyOrder(page: Page): Promise<void> {
  await expect.poll(async () => (await sentOrderCommands(page)).length).toBe(1);
  expect(await sentOrderCommands(page)).toEqual(['modify_order']);
}

/** The page height the chart draws the position's stop loss line at. */
export async function slLineY(page: Page): Promise<number> {
  const { slLines } = await tradingLineGeometry(page);
  return slLines[0].y;
}

/** The page point where a press takes hold of the position's stop loss line, right of the pane's middle. */
export async function slLinePoint(page: Page): Promise<{ x: number; y: number }> {
  const host = (await page.locator(CHART_HOST_SELECTOR).boundingBox())!;
  return { x: host.x + host.width * SL_LINE_X_SHARE, y: await slLineY(page) };
}
