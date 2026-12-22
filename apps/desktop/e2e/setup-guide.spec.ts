import { expect, test } from '@playwright/test';
import { dragBy } from './helpers/dragPanel';
import {
  currentGuideStep,
  expectGuideOnStep,
  guideSteps,
  mt5Choices,
  mt5Installation,
  openInstallStep,
  openSetupGuide,
  pickerOptions,
  scriptPickedTerminal,
  setupGuideDialog,
} from './helpers/setupGuide';
import { gotoWithStub } from './helpers/tauriStub';

type SetupGuideSave = { resource: string; destination: string };

/** A terminal in a folder detection never looks at, as the folder picker returns it. */
const PICKED_TERMINAL = 'D:\\Trading\\MetaTrader 5\\terminal64.exe';
const PICKED_INSTALLATION = mt5Installation({ terminalPath: PICKED_TERMINAL, label: 'MT5 Trading' });

/** The install note names the folder an installation lives in, so two installations read apart. */
const DETECTED_FOLDER_NOTE = 'MetaTrader 5 folder: C:\\Program Files\\MetaTrader 5';
const PICKED_FOLDER_NOTE = 'MetaTrader 5 folder: D:\\Trading\\MetaTrader 5';

const MT5_NOT_FOUND_NOTE = 'MetaTrader 5 was not found. Use Choose folder… or the manual steps.';

/** A point this far inside the guide's backdrop, clear of the guide itself. */
const GUIDE_BACKDROP_INSET = 8;

/** How far the drag test moves the guide: unmistakable, and well inside the drag's limits. */
const DRAG_RIGHT = 80;
const DRAG_DOWN = 40;

test('the guide opens on Find MetaTrader 5 and walks to Install and back', async ({ page }) => {
  await gotoWithStub(page);
  const guide = await openSetupGuide(page);
  const steps = guideSteps(guide);

  await expect(steps).toHaveText(['Find MetaTrader 5', 'Install', 'Connect']);
  // The step list carries no default list indent: its first step lines up with the step's content. Polled,
  // because the panel's entry animation moves both while it plays.
  const stepListOffset = async () => {
    const stepListLeft = (await guide.locator('.setup-guide-progress').boundingBox())?.x;
    const contentLeft = (await guide.locator('.setup-guide-step').boundingBox())?.x;
    return Math.abs((stepListLeft ?? 0) - (contentLeft ?? Number.NaN));
  };
  // Sub-pixel layout rounding differs between machines; a default list indent would be ~40 px off.
  await expect.poll(stepListOffset).toBeLessThan(1);
  const stepNumberContent = await steps.evaluateAll((stepItems) =>
    stepItems.map((stepItem) => getComputedStyle(stepItem, '::before').content),
  );
  expect(stepNumberContent).toHaveLength(3);
  for (const content of stepNumberContent) {
    expect(content).toContain('counter(setup-guide-step)');
  }
  await expect(currentGuideStep(guide)).toHaveText('Find MetaTrader 5');
  // The step name lives in the indicator only: its heading stays for assistive tech, hidden on screen.
  const stepTitle = guide.getByRole('heading', { name: 'Find MetaTrader 5' });
  await expect(stepTitle).toBeVisible();
  await expect(stepTitle).toHaveCSS('position', 'absolute');
  // The detected installation is shown by the folder it lives in.
  await expect(guide.locator('.setup-guide-install-target')).toHaveText(DETECTED_FOLDER_NOTE);
  await expect(guide.getByRole('button', { name: 'Next' })).toBeEnabled();
  // The first step has nothing to go back to.
  await expect(guide.getByRole('button', { name: 'Back' })).toHaveCount(0);

  await guide.getByRole('button', { name: 'Next' }).click();

  await expectGuideOnStep(guide, 'Install', { marksIndicator: true });
  // Back belongs to the step indicator row, not to the install step's own actions.
  await expect(guide.locator('.setup-guide-progress-row').getByRole('button', { name: 'Back' })).toBeVisible();
  await expect(guide.getByText('reopens MT5 with the EA attached')).toHaveCount(0);

  await guide.getByRole('button', { name: 'Back' }).click();

  await expect(currentGuideStep(guide)).toHaveText('Find MetaTrader 5');
  await expect(guide.getByRole('heading', { name: 'Find MetaTrader 5' })).toBeVisible();
});

test('the progress row keeps its height when the Back button appears', async ({ page }) => {
  // The opening animation scales the dialog, and the bounding box would include that scale.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await gotoWithStub(page);
  const guide = await openSetupGuide(page);
  const progressRow = guide.locator('.setup-guide-progress-row');
  const heightOnFirstStep = (await progressRow.boundingBox())?.height ?? Number.NaN;

  await guide.getByRole('button', { name: 'Next' }).click();

  await expect(guide.getByRole('button', { name: 'Back' })).toBeVisible();
  const heightWithBack = (await progressRow.boundingBox())?.height ?? Number.NaN;
  // Content below the row must not jump between steps; 0.5 px absorbs sub-pixel rounding.
  expect(Math.abs(heightWithBack - heightOnFirstStep)).toBeLessThanOrEqual(0.5);
});

test('Install manually instead folds out the steps, the downloads and a token copy', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await gotoWithStub(page);
  const guide = await openInstallStep(page);

  await expect(guide.locator('.setup-guide-steps')).toBeHidden();
  await guide.getByText('Install manually instead').click();
  await expect(guide.locator('.setup-guide-steps li')).toHaveCount(6);

  const ea = guide.locator('.setup-guide-download[data-resource="mql5/Experts/BetterChartsBridge.mq5"]');
  const reader = guide.locator('.setup-guide-download[data-resource="mql5/Experts/BetterChartsHistoryReader.mq5"]');
  await expect(ea).toBeEnabled();
  await expect(reader).toBeEnabled();
  await expect(ea).toContainText('BetterChartsBridge.mq5');
  await expect(reader).toContainText('BetterChartsHistoryReader.mq5');

  await ea.click();
  await expect
    .poll(() =>
      page.evaluate(() => ((window as { __setupGuideSaves?: SetupGuideSave[] }).__setupGuideSaves ?? []).length),
    )
    .toBe(1);
  const saves = await page.evaluate(() => (window as { __setupGuideSaves?: SetupGuideSave[] }).__setupGuideSaves);
  expect(saves?.[0]).toEqual({
    resource: 'mql5/Experts/BetterChartsBridge.mq5',
    destination: '/chosen/BetterChartsBridge.mq5',
  });

  await guide.getByRole('button', { name: 'Copy token' }).click();
  await expect(guide.getByRole('button', { name: 'Token copied' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('demo-settings-token');
});

test('Choose folder points the guide at a terminal outside the detected folders', async ({ page }) => {
  await gotoWithStub(page, {
    responses: { list_mt5_installations: [], choose_mt5_installation: [PICKED_INSTALLATION] },
  });
  const guide = await openSetupGuide(page);

  await expect(guide.getByText(MT5_NOT_FOUND_NOTE)).toBeVisible();
  await expect(guide.getByRole('button', { name: 'Next' })).toBeDisabled();

  await scriptPickedTerminal(page, PICKED_TERMINAL);
  await guide.getByRole('button', { name: 'Choose folder…' }).click();

  await expect(guide.locator('.setup-guide-install-target')).toHaveText(PICKED_FOLDER_NOTE);
  await expect(guide.getByRole('button', { name: 'Next' })).toBeEnabled();
  expect(await mt5Choices(page)).toEqual([PICKED_TERMINAL]);
  expect(await pickerOptions(page)).toEqual({
    defaultPath: 'C:\\Program Files',
    multiple: false,
    directory: false,
    filters: [{ name: 'MetaTrader 5 terminal', extensions: ['exe'] }],
  });
});

test('a refused pick shows its reason inline', async ({ page }) => {
  const refusal = 'Choose the terminal64.exe file of your MetaTrader 5 installation.';
  await gotoWithStub(page, { failures: { choose_mt5_installation: refusal } });
  const guide = await openSetupGuide(page);

  await scriptPickedTerminal(page, 'D:\\Elsewhere\\terminal.exe');
  await guide.getByRole('button', { name: 'Choose folder…' }).click();

  await expect(guide.getByRole('alert')).toHaveText(refusal);
  await expect(guide.locator('.setup-guide-install-target')).toHaveText(DETECTED_FOLDER_NOTE);
});

test('a cancelled pick changes nothing', async ({ page }) => {
  await gotoWithStub(page);
  const guide = await openSetupGuide(page);

  await scriptPickedTerminal(page, null);
  await guide.getByRole('button', { name: 'Choose folder…' }).click();

  await expect.poll(() => pickerOptions(page)).toBeDefined();
  await expect(guide.locator('.setup-guide-install-target')).toHaveText(DETECTED_FOLDER_NOTE);
  await expect(guide.getByRole('button', { name: 'Next' })).toBeEnabled();
  await expect(guide.getByRole('alert')).toHaveCount(0);
  expect(await mt5Choices(page)).toEqual([]);
});

test('Escape and the close button dismiss only the guide; focus returns to the trigger', async ({ page }) => {
  await gotoWithStub(page);
  await page.getByRole('button', { name: 'App settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'App settings' });
  const trigger = dialog.getByRole('button', { name: 'Install in MetaTrader 5' });
  await expect(trigger).toHaveText('Install');
  await expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await trigger.click();

  const guide = setupGuideDialog(page);
  await expect(guide).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(guide).toBeFocused();
  await expect(guide.getByRole('button', { name: 'Close setup guide' })).not.toBeFocused();

  await page.keyboard.press('Escape');
  await expect(guide).toBeHidden();
  await expect(dialog).toBeVisible();
  await expect(trigger).toBeFocused();

  await trigger.click();
  await expect(guide).toBeVisible();
  await guide.getByRole('button', { name: 'Close setup guide' }).click();
  await expect(guide).toBeHidden();
  await expect(dialog).toBeVisible();
});

test('a click on the guide backdrop dismisses only the guide', async ({ page }) => {
  await gotoWithStub(page);
  await page.getByRole('button', { name: 'App settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'App settings' });
  await dialog.getByRole('button', { name: 'Install in MetaTrader 5' }).click();
  const guide = setupGuideDialog(page);
  await expect(guide).toBeVisible();
  const backdrop = await page.locator('.setup-guide-backdrop').boundingBox();
  if (backdrop === null) {
    throw new Error('The setup guide backdrop is not laid out.');
  }

  await page.mouse.click(backdrop.x + GUIDE_BACKDROP_INSET, backdrop.y + GUIDE_BACKDROP_INSET);

  await expect(guide).toBeHidden();
  await expect(dialog).toBeVisible();
});

test('the guide follows the pointer when its header is dragged', async ({ page }) => {
  // No entry animation scaling the guide, so the boxes the test compares are the guide's own.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await gotoWithStub(page);
  const guide = await openSetupGuide(page);
  const before = await guide.boundingBox();

  await dragBy(page, guide.locator('.setup-guide-header'), DRAG_RIGHT, DRAG_DOWN);

  const after = await guide.boundingBox();
  expect(after!.x).toBeCloseTo(before!.x + DRAG_RIGHT, 0);
  expect(after!.y).toBeCloseTo(before!.y + DRAG_DOWN, 0);
});
