import { expect, test, type Page } from '@playwright/test';
import { openChartSettingsTab } from './helpers/chartSettingsDialog';
import { seedOneClickTradingOn } from './helpers/oneClickTrading';
import { openTradePanel } from './helpers/panel';
import {
  expectNoErrors,
  gotoWithStub,
  openPositionFixture,
  pushCommandError,
  pushCommandUpdate,
  STUB_NOW,
  stubInvocations,
  type RecordedInvoke,
  type TauriStubOptions,
} from './helpers/tauriStub';

// Reverse position: the chart's ⇄ chip and the portfolio's Reverse button both close the position
// first and open the opposite side only once the close reports `filled`. Nothing is ever retried.

type Chip = { x: number; y: number };

/** The stub's seed quote, whose bid is where the sell of a reversed EURUSD buy enters. */
const SEED_BID = '1.0846';

/** The close the reversed position sends: a whole-position close addressed to the open account. */
const CLOSE_ARGS = {
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  positionId: '885001',
  volume: null,
};

/** The opposite leg of reversing the stub's 1.00 EURUSD buy: one market sell at the seed bid. */
const OPPOSITE_ORDER = {
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  symbol: 'EURUSD',
  side: 'sell',
  orderKind: 'market',
  volume: '1.00',
  entry: SEED_BID,
  stopLoss: null,
  takeProfit: null,
  timeInForce: null,
  limitPrice: null,
};

const DRAFT_ID = 'draft-001';
const HALF_DONE_LEAD = 'Position closed, but opening the opposite sell failed: ';
const NO_RETRY_TAIL = '. No retry was sent.';
const REVERSE_DIALOG = 'Reverse position';
const REVERSE_SUMMARY = 'EURUSD BUY to SELL, 1 units';

/** A portfolio holding the one open EURUSD buy the stub's seed quote and session describe. */
function portfolioWithPosition(): Record<string, unknown> {
  return { accountLogin: '50123456', capturedAtMs: STUB_NOW, positions: [openPositionFixture()], orders: [] };
}

/** The reverse ⇄ chips the chart painted last, in page coordinates. */
async function reverseChips(page: Page): Promise<Chip[]> {
  return page.evaluate(() => {
    const probe = (window as unknown as { __stagedWidgetTest: { realTrading(): { posReverses: Chip[] } } })
      .__stagedWidgetTest;
    return probe.realTrading().posReverses;
  });
}

async function invocationsOf(page: Page, cmd: string): Promise<RecordedInvoke[]> {
  return (await stubInvocations(page)).filter((entry) => entry.cmd === cmd);
}

async function countOf(page: Page, cmd: string): Promise<number> {
  return (await invocationsOf(page, cmd)).length;
}

/** One recorded invocation's args, by its place in the log of that command. */
async function argsOf(page: Page, cmd: string, commandNumber: number): Promise<Record<string, unknown>> {
  const entry = (await invocationsOf(page, cmd))[commandNumber - 1];
  if (!entry) {
    throw new Error(`The app sent no ${cmd} call number ${commandNumber}.`);
  }
  return entry.args;
}

/** The portfolio row's own Reverse button. */
function reverseButton(page: Page) {
  return page.locator('.portfolio-row').getByRole('button', { name: 'Reverse', exact: true });
}

function notifications(page: Page, text: string) {
  return page.locator('.notification-region [role=alert]').filter({ hasText: text });
}

/** One place the trader reverses a position from, as the chart and the drawer offer it. */
interface ReverseEntry {
  readonly open: (page: Page) => Promise<void>;
}

const chartReverseChip: ReverseEntry = {
  open: async (page) => {
    const [chip] = await reverseChips(page);
    if (!chip) {
      throw new Error('The chart painted no reverse chip.');
    }
    await page.mouse.click(chip.x, chip.y);
  },
};

const portfolioReverseButton: ReverseEntry = {
  open: async (page) => {
    await reverseButton(page).click();
  },
};

const REVERSE_ENTRIES: readonly ReverseEntry[] = [chartReverseChip, portfolioReverseButton];

/** Opens the app on one open position, with the chart painting its ⇄ chip and the drawer showing. */
async function openReverseFixture(page: Page, options: TauriStubOptions = {}) {
  const collected = await gotoWithStub(page, {
    ...options,
    responses: { get_portfolio_snapshot: portfolioWithPosition(), ...options.responses },
  });
  await expect.poll(() => reverseChips(page)).toHaveLength(1);
  await openTradePanel(page);
  return collected;
}

/** Pushes the fill the stub answers its Nth close with: its command id counts the closes of the page. */
async function pushCloseFilled(page: Page, closeNumber: number): Promise<void> {
  await pushCommandUpdate(page, { commandId: `cmd-close-${closeNumber}`, status: 'filled' });
}

/** Waits for the Nth reverse's opposite order and returns both wire payloads it sent. */
async function oppositeOrderOf(page: Page, reverseNumber: number) {
  await expect.poll(() => countOf(page, 'request_order_check')).toBe(reverseNumber);
  await expect.poll(() => countOf(page, 'submit_order')).toBe(reverseNumber);
  return {
    check: await argsOf(page, 'request_order_check', reverseNumber),
    submit: await argsOf(page, 'submit_order', reverseNumber),
  };
}

/** Fills the Nth close, then asserts the opposite leg it sent and the re-armed Reverse button. */
async function assertReversedOppositeLeg(page: Page, index: number): Promise<void> {
  await pushCloseFilled(page, index);
  const { check, submit } = await oppositeOrderOf(page, index);
  expect(check).toEqual({ ...OPPOSITE_ORDER, draftVersion: 0 });
  expect(submit).toEqual({ ...OPPOSITE_ORDER, draftId: DRAFT_ID });
  await expect(reverseButton(page)).toBeEnabled();
}

/** Turns one-click trading on, then opens the app on one open position. */
async function openOneClickReverseFixture(page: Page, options: TauriStubOptions = {}) {
  await seedOneClickTradingOn(page);
  return openReverseFixture(page, options);
}

/** Reverses through the chart chip with one-click on, waiting for the close to reach the bridge. */
async function startOneClickChipClose(page: Page): Promise<void> {
  await chartReverseChip.open(page);
  await expect.poll(() => countOf(page, 'close_position')).toBe(1);
}

/** Asserts an aborted reverse explained itself and sent no opposite order. */
async function expectAbortedReverse(page: Page, notice: string, closes: number): Promise<void> {
  await expect(notifications(page, notice).first()).toBeVisible();
  expect(await countOf(page, 'close_position')).toBe(closes);
  expect(await countOf(page, 'request_order_check')).toBe(0);
  expect(await countOf(page, 'submit_order')).toBe(0);
}

/** Asserts a reverse that stopped after its fill shows the half-done line and retried nothing. */
async function expectHalfDoneReverse(page: Page, notice: string, submits: number): Promise<void> {
  await expect(notifications(page, notice).first()).toBeVisible();
  expect(await countOf(page, 'request_order_check')).toBe(1);
  expect(await countOf(page, 'submit_order')).toBe(submits);
}

test('the chart paints the ⇄ chip by default and hides it when Reverse position is off', async ({ page }) => {
  const collected = await openReverseFixture(page);

  const dialog = await openChartSettingsTab(page, 'Trading');
  const reverseSwitch = dialog.getByRole('checkbox', { name: 'Reverse position', exact: true });
  await reverseSwitch.uncheck();
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => reverseChips(page)).toHaveLength(0);

  await openChartSettingsTab(page, 'Trading');
  await reverseSwitch.check();
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect.poll(() => reverseChips(page)).toHaveLength(1);

  expectNoErrors(collected);
});

test('with one-click trading off each reverse asks first, then closes before it opens the opposite side', async ({
  page,
}) => {
  const collected = await openReverseFixture(page);
  const dialog = page.getByRole('dialog', { name: REVERSE_DIALOG, exact: true });
  let reversed = 0;

  for (const entry of REVERSE_ENTRIES) {
    await entry.open(page);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(REVERSE_SUMMARY);

    // Cancel leaves the position alone: nothing reaches the bridge.
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    expect(await countOf(page, 'close_position')).toBe(reversed);

    await entry.open(page);
    await dialog.getByRole('button', { name: 'Reverse position' }).click();
    await expect.poll(() => countOf(page, 'close_position')).toBe(reversed + 1);
    expect(await argsOf(page, 'close_position', reversed + 1)).toEqual(CLOSE_ARGS);
    // The close is not confirmed yet, so the opposite leg has sent nothing.
    expect(await countOf(page, 'request_order_check')).toBe(reversed);
    expect(await countOf(page, 'submit_order')).toBe(reversed);

    await assertReversedOppositeLeg(page, reversed + 1);
    reversed += 1;
  }

  expect(await countOf(page, 'close_position')).toBe(REVERSE_ENTRIES.length);
  expectNoErrors(collected);
});

test('with one-click trading on each reverse dispatches at once and completes on the fill', async ({ page }) => {
  await seedOneClickTradingOn(page);
  const collected = await openReverseFixture(page);
  let reversed = 0;

  for (const entry of REVERSE_ENTRIES) {
    await entry.open(page);
    await expect(page.locator('[data-modal-dialog]')).toHaveCount(0);
    await expect.poll(() => countOf(page, 'close_position')).toBe(reversed + 1);

    await assertReversedOppositeLeg(page, reversed + 1);
    reversed += 1;
  }

  expectNoErrors(collected);
});

test('a rejected close aborts the reverse, sends nothing else, and shows why', async ({ page }) => {
  const collected = await openOneClickReverseFixture(page);
  await startOneClickChipClose(page);
  await pushCommandUpdate(page, { commandId: 'cmd-close-1', status: 'rejected' });

  await expectAbortedReverse(page, 'the close command was rejected', 1);
  expectNoErrors(collected);
});

test('a command error during the close aborts the reverse and sends nothing else', async ({ page }) => {
  const collected = await openOneClickReverseFixture(page);
  await startOneClickChipClose(page);
  await pushCommandError(page, { commandId: 'cmd-close-1', code: 'close_failed', message: 'Close refused' });

  await expectAbortedReverse(page, 'Close refused', 1);
  expectNoErrors(collected);
});

test('a failed OrderCheck after the fill shows the half-done line and retries nothing', async ({ page }) => {
  const collected = await openOneClickReverseFixture(page, {
    orderCheckResult: { checkPassed: false, comment: 'not enough free margin' },
  });
  await startOneClickChipClose(page);
  await pushCloseFilled(page, 1);

  await expectHalfDoneReverse(page, `${HALF_DONE_LEAD}not enough free margin${NO_RETRY_TAIL}`, 0);
  expectNoErrors(collected);
});

test('a failed submit after the fill shows the half-done line and retries nothing', async ({ page }) => {
  const collected = await openOneClickReverseFixture(page, { failures: { submit_order: 'Broker offline' } });
  await startOneClickChipClose(page);
  await pushCloseFilled(page, 1);

  await expectHalfDoneReverse(page, `${HALF_DONE_LEAD}Broker offline${NO_RETRY_TAIL}`, 1);
  expectNoErrors(collected);
});

test('a busy execution queue refuses the reverse before any close leaves', async ({ page }) => {
  const collected = await openOneClickReverseFixture(page, {
    responses: { get_execution_queue_status: { pending: 1, inFlight: 'cmd-1', dispatchEnabled: true } },
  });

  await chartReverseChip.open(page);

  await expectAbortedReverse(page, 'execution queue is busy', 0);
  expectNoErrors(collected);
});
