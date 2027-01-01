import { expect, test, type Locator, type Page } from '@playwright/test';
import { indicatorsDialog, openIndicators } from './helpers/indicatorsDialog';
import {
  OUTDATED_BRIDGE_MESSAGE,
  OUTDATED_BRIDGE_STATUS,
  OUTDATED_HISTORY_READER_MESSAGE,
  OUTDATED_HISTORY_READER_STATUS,
  expectCovered,
  expectGuideLocked,
  expectOnlyUpdateScreenBehindGuide,
  updateScreen,
} from './helpers/outdatedComponent';
import { openSymbolSearch } from './helpers/panel';
import { openLiveTabs, savedBarsLabel, waitForLiveChart } from './helpers/savedBarsPage';
import { markSetupCompleted, setupCompleteDialog, setupGuideDialog } from './helpers/setupGuide';
import { expectNoErrors, gotoWithStub, pushBridgeStatus, stubInvocations } from './helpers/tauriStub';

/** One dialog a user can leave open when the refusal arrives; the refusal has to take it off screen. */
interface DialogCase {
  name: string;
  open: (page: Page) => Promise<void>;
  dialog: (page: Page) => Locator;
}

const DIALOG_CASES: DialogCase[] = [
  {
    name: 'App settings',
    open: async (page) => {
      await page.getByRole('button', { name: 'App settings', exact: true }).click();
    },
    dialog: (page) => page.getByRole('dialog', { name: 'App settings' }),
  },
  {
    name: 'symbol search',
    open: async (page) => {
      await openSymbolSearch(page);
    },
    dialog: (page) => page.getByRole('dialog', { name: 'Search symbols' }),
  },
  {
    name: 'indicators',
    open: async (page) => {
      await openIndicators(page);
    },
    dialog: indicatorsDialog,
  },
];

/** Loads the app past its setup with the stub's default chart already drawing live bars. */
async function startWithLiveChart(page: Page): Promise<Awaited<ReturnType<typeof gotoWithStub>>> {
  await markSetupCompleted(page);
  const errors = await gotoWithStub(page);
  await waitForLiveChart(page);
  return errors;
}

/** Asserts the refusal locked the guide and painted the update screen over the rest of the app. */
async function expectWindowLocked(page: Page, reason: string): Promise<void> {
  await expectGuideLocked(setupGuideDialog(page), reason);
  await expectOnlyUpdateScreenBehindGuide(page);
}

/** The id and class of the stand-in dialog the page appends after a lock has already started. */
const STAND_IN_DIALOG_ID = 'stand-in-dialog';

/** The id of the stand-in input the page appends and focuses itself, the way a dialog mounting later does. */
const STAND_IN_INPUT_ID = 'stand-in-input';

/** How many Tab presses the guide has to keep inside it: more than it has Tab stops, so they wrap. */
const TAB_PRESSES = 15;

/**
 * Appends a stand-in dialog to the page body from inside the page, the way a dialog or a toast mounted after the
 * lock starts does: a panel fixed over the window on the app's highest layer (`.popup-surface`), which the
 * update screen has to cover.
 */
async function appendStandInDialog(page: Page): Promise<void> {
  await page.evaluate((id) => {
    const dialog = document.createElement('div');
    dialog.id = id;
    dialog.className = `${id} popup-surface`;
    dialog.style.position = 'fixed';
    dialog.style.inset = '0';
    dialog.textContent = 'A dialog that mounted after the lock started';
    document.body.appendChild(dialog);
  }, STAND_IN_DIALOG_ID);
}

/** Takes the stand-in dialog off the page again, so the unlocked window answers the presses that follow. */
async function removeStandInDialog(page: Page): Promise<void> {
  await page.evaluate((id) => {
    document.getElementById(id)?.remove();
  }, STAND_IN_DIALOG_ID);
}

/** Appends a stand-in input to the page body and focuses it from inside the page, as a late dialog does. */
async function appendSelfFocusingInput(page: Page): Promise<Locator> {
  await page.evaluate((id) => {
    const input = document.createElement('input');
    input.id = id;
    document.body.appendChild(input);
    input.focus();
  }, STAND_IN_INPUT_ID);
  return page.locator(`#${STAND_IN_INPUT_ID}`);
}

/** Whether the focus stands somewhere inside the guide, whichever of its controls holds it. */
function focusInsideGuide(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const guide = document.querySelector('.setup-guide');
    return guide !== null && guide.contains(document.activeElement);
  });
}

test('an outdated EA leaves only the update screen over the live chart it locked', async ({ page }) => {
  const errors = await startWithLiveChart(page);
  await pushBridgeStatus(page, OUTDATED_BRIDGE_STATUS);
  await expectWindowLocked(page, OUTDATED_BRIDGE_MESSAGE);
  expectNoErrors(errors);
});

test('an outdated history reader keeps the live chart locked until a bound reader takes over', async ({ page }) => {
  const errors = await startWithLiveChart(page);
  await pushBridgeStatus(page, OUTDATED_HISTORY_READER_STATUS);
  await expectWindowLocked(page, OUTDATED_HISTORY_READER_MESSAGE);

  await page.keyboard.press('Escape');
  await page.locator('.setup-guide-backdrop').click({ position: { x: 4, y: 4 } });
  await expectWindowLocked(page, OUTDATED_HISTORY_READER_MESSAGE);

  await pushBridgeStatus(page, { state: 'connected', historyReaderConnected: true });
  const finished = setupCompleteDialog(page);
  await expect(finished).toBeVisible();
  await finished.getByRole('button', { name: 'Happy trading' }).click();
  await expect(page.locator('header.topbar').first()).toBeVisible();
  await expect(page.locator('main.dashboard canvas').first()).toBeVisible();
  expectNoErrors(errors);
});

test('an outdated EA on a device that never finished its setup leaves only the update screen', async ({ page }) => {
  const errors = await gotoWithStub(page);
  await pushBridgeStatus(page, OUTDATED_BRIDGE_STATUS);
  await expectWindowLocked(page, OUTDATED_BRIDGE_MESSAGE);
  expectNoErrors(errors);
});

test('a chart on saved bars after a reload stands behind the update screen', async ({ page }) => {
  // `openLiveTabs` loads the page itself, so the error list is claimed from a first load.
  await markSetupCompleted(page);
  const errors = await gotoWithStub(page);
  await openLiveTabs(page);
  await page.reload();
  await expect(savedBarsLabel(page)).toBeVisible();

  await pushBridgeStatus(page, OUTDATED_HISTORY_READER_STATUS);
  await expectWindowLocked(page, OUTDATED_HISTORY_READER_MESSAGE);
  expectNoErrors(errors);
});

for (const { name, open, dialog } of DIALOG_CASES) {
  test(`a refusal takes the ${name} dialog off screen when it arrives`, async ({ page }) => {
    const errors = await startWithLiveChart(page);
    await open(page);
    await expect(dialog(page)).toBeVisible();

    await pushBridgeStatus(page, OUTDATED_BRIDGE_STATUS);
    await expectWindowLocked(page, OUTDATED_BRIDGE_MESSAGE);
    await expectCovered(page, dialog(page));
    expectNoErrors(errors);
  });
}

test('a dialog mounted on the highest layer during the lock is covered until the lock ends', async ({ page }) => {
  const errors = await startWithLiveChart(page);
  await pushBridgeStatus(page, OUTDATED_BRIDGE_STATUS);
  await expectWindowLocked(page, OUTDATED_BRIDGE_MESSAGE);

  await appendStandInDialog(page);
  const standIn = page.locator(`#${STAND_IN_DIALOG_ID}`);
  await expect(standIn).toBeVisible();
  await expectCovered(page, standIn);

  await pushBridgeStatus(page, { state: 'connected' });
  await expect(updateScreen(page)).toBeHidden();
  // Nothing locks the window any more, so the dialog on the highest layer takes the pointer again.
  await standIn.click();
  await removeStandInDialog(page);
  await expect(setupCompleteDialog(page)).toBeVisible();
  expectNoErrors(errors);
});

test('a locked guide keeps every Tab stop and every keystroke inside it', async ({ page }) => {
  const errors = await startWithLiveChart(page);
  await pushBridgeStatus(page, OUTDATED_BRIDGE_STATUS);
  await expectWindowLocked(page, OUTDATED_BRIDGE_MESSAGE);

  for (let press = 1; press <= TAB_PRESSES; press += 1) {
    await page.keyboard.press('Tab');
    expect(await focusInsideGuide(page), `Tab press ${press} left the guide`).toBe(true);
  }

  const intruder = await appendSelfFocusingInput(page);
  expect(await focusInsideGuide(page), 'the guide took the focus back from the input').toBe(true);
  await page.keyboard.type('typed');
  await expect(intruder).toHaveValue('');
  expectNoErrors(errors);
});

test('Ctrl+K opens no symbol search while the update screen holds the window', async ({ page }) => {
  const errors = await startWithLiveChart(page);
  const search = page.getByRole('dialog', { name: 'Search symbols' });
  await page.keyboard.press('Control+k');
  await expect(search).toBeVisible();

  await pushBridgeStatus(page, OUTDATED_BRIDGE_STATUS);
  await expectWindowLocked(page, OUTDATED_BRIDGE_MESSAGE);
  await page.keyboard.press('Control+k');
  await expectCovered(page, search);
  expectNoErrors(errors);
});

test('on Windows the window buttons stay clickable while the locked window shows no chart tab', async ({ page }) => {
  await markSetupCompleted(page);
  const errors = await gotoWithStub(page, { platform: 'windows' });
  await pushBridgeStatus(page, OUTDATED_BRIDGE_STATUS);
  await expectWindowLocked(page, OUTDATED_BRIDGE_MESSAGE);

  const minimize = page.getByRole('button', { name: 'Minimize window' });
  const close = page.getByRole('button', { name: 'Close window' });
  await expect(minimize).toBeVisible();
  await expect(close).toBeVisible();
  await minimize.click();
  await close.click();
  const windowCommands = async (): Promise<string[]> => (await stubInvocations(page)).map((entry) => entry.cmd);
  await expect.poll(windowCommands).toContain('plugin:window|minimize');
  await expect.poll(windowCommands).toContain('plugin:window|close');
  const tabBar = page.locator('.chart-tab-bar');
  await expect(tabBar.getByRole('tab')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New tab' })).toHaveCount(0);
  expectNoErrors(errors);
});
