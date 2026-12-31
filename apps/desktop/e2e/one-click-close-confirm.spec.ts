import { expect, test, type Locator, type Page } from '@playwright/test';
import { openChartSettingsTab } from './helpers/chartSettingsDialog';
import { readStoredJson } from './helpers/pageStorage';
import { openTradePanel } from './helpers/panel';
import { ONE_CLICK_TRADING_KEY, seedOneClickTradingOn } from './helpers/oneClickTrading';
import { gotoWithStub, openPositionFixture, STUB_NOW, stubInvocations } from './helpers/tauriStub';

// One-click trading decides whether a close leaves at once or waits for the trader. Off (the
// default) every close and partial-preset entry point asks first; on, none of them does.

interface Chip {
  x: number;
  y: number;
}

type ChipKind = 'posCloses' | 'posPartials';

type Chips = Record<ChipKind, Chip[]>;

/** The position chips the chart painted last, in page coordinates. */
async function paintedChips(page: Page, kind: ChipKind): Promise<Chip[]> {
  const geometry = await page.evaluate(() => {
    const probe = (window as unknown as { __stagedWidgetTest: { realTrading(): Chips } }).__stagedWidgetTest;
    return probe.realTrading();
  });
  return geometry[kind];
}

/** The one painted chip of the action, once the chart has drawn it. */
async function chipAt(page: Page, kind: ChipKind): Promise<Chip> {
  const [chip] = await paintedChips(page, kind);
  if (!chip) {
    throw new Error(`The chart painted no ${kind} chip.`);
  }
  return chip;
}

async function closeCount(page: Page): Promise<number> {
  return (await stubInvocations(page)).filter((entry) => entry.cmd === 'close_position').length;
}

/** The portfolio row's own Close button: it reads 'Closing…' and is disabled while a close is in flight. */
function rowCloseButton(page: Page) {
  return page.locator('.portfolio-row').getByRole('button', { name: 'Close', exact: true });
}

/** Waits until the close a confirmation sent has settled, so the row can take the next one. */
async function expectCloseSettled(page: Page): Promise<void> {
  await expect(rowCloseButton(page)).toBeEnabled();
}

/** A locator's own laid-out box, failing when the page has not laid it out. */
async function boxOf(locator: Locator, description: string) {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error(`${description} is not laid out.`);
  }
  return box;
}

/** One entry point that closes or partly closes the position, as the trader reaches it. */
interface CloseEntry {
  /** The confirmation dialog's title, which names it for the page. */
  readonly title: string;
  /** The dialog button that sends the close. */
  readonly confirmLabel: string;
  /** The position and volume the dialog summarizes. */
  readonly summary: string;
  readonly open: (page: Page) => Promise<void>;
}

const PARTIAL_PRESET_LABEL = 'Close 0.25 units';

const chartCloseChip: CloseEntry = {
  title: 'Close position',
  confirmLabel: 'Close position',
  summary: 'EURUSD BUY, 1 units',
  open: async (page) => {
    const chip = await chipAt(page, 'posCloses');
    await page.mouse.click(chip.x, chip.y);
  },
};

const chartPartialPreset: CloseEntry = {
  title: 'Close part of position',
  confirmLabel: PARTIAL_PRESET_LABEL,
  summary: 'EURUSD BUY, 0.25 units',
  open: async (page) => {
    const chip = await chipAt(page, 'posPartials');
    await page.mouse.click(chip.x, chip.y);
    await page.getByRole('menuitem', { name: /Close 25%/ }).click();
  },
};

const portfolioCloseButton: CloseEntry = {
  title: 'Close position',
  confirmLabel: 'Close position',
  summary: 'EURUSD BUY, 1 units',
  open: async (page) => {
    await rowCloseButton(page).click();
  },
};

const portfolioPartialPreset: CloseEntry = {
  title: 'Close part of position',
  confirmLabel: PARTIAL_PRESET_LABEL,
  summary: 'EURUSD BUY, 0.25 units',
  open: async (page) => {
    await page.locator('.portfolio-row').getByLabel('Close part of position').click();
    await page.getByRole('menuitem', { name: /Close 25%/ }).click();
  },
};

const CLOSE_ENTRIES: readonly CloseEntry[] = [
  chartCloseChip,
  chartPartialPreset,
  portfolioCloseButton,
  portfolioPartialPreset,
];

const SKIP_CONFIRMATION_HINT = 'Enable one-click trading in Trading settings to skip this confirmation.';

/** An open EURUSD position whose partial-close presets are available, with the trade panel showing. */
async function openCloseFixture(page: Page): Promise<void> {
  await gotoWithStub(page, {
    partialClose: true,
    responses: {
      get_portfolio_snapshot: {
        accountLogin: '50123456',
        capturedAtMs: STUB_NOW,
        positions: [openPositionFixture({ volume_min: '0.01', volume_step: '0.01', priceOpen: '1.0850' })],
        orders: [],
      },
    },
  });
  await expect.poll(async () => (await paintedChips(page, 'posCloses')).length).toBe(1);
  await expect.poll(async () => (await paintedChips(page, 'posPartials')).length).toBe(1);
  await openTradePanel(page);
  await expectCloseSettled(page);
}

test('one-click trading starts off, asks before turning on, and both settings share it', async ({ page }) => {
  await gotoWithStub(page);
  // Off by default in App settings -> Trading.
  await page.getByRole('button', { name: 'App settings', exact: true }).click();
  const appSettings = page.getByRole('dialog', { name: 'App settings' });
  await appSettings.getByRole('button', { name: 'Trading', exact: true }).click();
  const appToggle = appSettings.getByRole('checkbox', { name: 'One-click trading' });
  await expect(appToggle).not.toBeChecked();
  await appSettings.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(appSettings).toBeHidden();

  // …and in Chart Settings -> Trading.
  const chartSettings = await openChartSettingsTab(page, 'Trading');
  const chartToggle = chartSettings.getByRole('checkbox', { name: 'One-click trading' });
  await expect(chartToggle).not.toBeChecked();

  // Turning it on asks first; Cancel leaves it off.
  await chartToggle.click();
  const enableDialog = page.getByRole('dialog', { name: 'Enable one-click trading', exact: true });
  await expect(enableDialog).toBeVisible();
  await enableDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(enableDialog).toBeHidden();
  await expect(chartToggle).not.toBeChecked();
  expect(await readStoredJson(page, ONE_CLICK_TRADING_KEY)).not.toBe(true);

  // Enable turns it on for the whole app.
  await chartToggle.click();
  await enableDialog.getByRole('button', { name: 'Enable', exact: true }).click();
  await expect(chartToggle).toBeChecked();
  expect(await readStoredJson(page, ONE_CLICK_TRADING_KEY)).toBe(true);

  // App settings shows the same switch, already on.
  await chartSettings.getByRole('button', { name: 'Close chart settings' }).click();
  await expect(chartSettings).toBeHidden();
  await page.getByRole('button', { name: 'App settings', exact: true }).click();
  await appSettings.getByRole('button', { name: 'Trading', exact: true }).click();
  await expect(appToggle).toBeChecked();

  // Turning it off applies at once, with no confirmation step…
  await appToggle.click();
  await expect(appToggle).not.toBeChecked();
  expect(await readStoredJson(page, ONE_CLICK_TRADING_KEY)).toBe(false);
  await expect(page.locator('[data-modal-dialog]')).toHaveCount(1);

  // …and Chart Settings -> Trading shows it off.
  await appSettings.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(appSettings).toBeHidden();
  const reopened = await openChartSettingsTab(page, 'Trading');
  await expect(reopened.getByRole('checkbox', { name: 'One-click trading' })).not.toBeChecked();
});

/** The dialog frame a dialog keeps whole even when it opens inside a scrollable one. */
const FRAME_SELECTORS = ['.modal-dialog-header', '.modal-dialog-footer'] as const;
/** The panel's own 1px border on each side, which its header and footer span up to. */
const PANEL_BORDER_PX = 1;

test('the enable dialog opened from App settings frames its own panel, not its opener', async ({ page }) => {
  // Reduced motion keeps the panel untransformed, so the boxes read are the layout's own.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await gotoWithStub(page);
  await page.getByRole('button', { name: 'App settings', exact: true }).click();
  const appSettings = page.getByRole('dialog', { name: 'App settings' });
  await appSettings.getByRole('button', { name: 'Trading', exact: true }).click();
  await appSettings.getByRole('checkbox', { name: 'One-click trading' }).click();

  const enableDialog = page.getByRole('dialog', { name: 'Enable one-click trading', exact: true });
  await expect(enableDialog).toBeVisible();
  const panelBox = await boxOf(enableDialog, 'The enable dialog panel');
  for (const selector of FRAME_SELECTORS) {
    const frameBox = await boxOf(enableDialog.locator(selector), `The enable dialog's ${selector}`);
    // The panel's own border on each side: the divider runs from one inner edge to the other.
    expect(frameBox.x, selector).toBeCloseTo(panelBox.x + PANEL_BORDER_PX, 0);
    expect(frameBox.width, selector).toBeCloseTo(panelBox.width - 2 * PANEL_BORDER_PX, 0);
  }
});

test('with one-click trading off every close entry point asks before it sends the close', async ({ page }) => {
  await openCloseFixture(page);
  let sent = 0;
  for (const entry of CLOSE_ENTRIES) {
    const dialog = page.getByRole('dialog', { name: entry.title, exact: true });

    await entry.open(page);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(entry.summary);
    await expect(dialog).toContainText(SKIP_CONFIRMATION_HINT);
    await expect(dialog.getByRole('button', { name: entry.confirmLabel })).toBeVisible();

    // Cancel keeps the close unsent.
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    expect(await closeCount(page)).toBe(sent);

    // Escape dismisses the question the same way.
    await entry.open(page);
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect(await closeCount(page)).toBe(sent);

    // Confirming sends exactly one close and lets the dialog go.
    await entry.open(page);
    await dialog.getByRole('button', { name: entry.confirmLabel }).click();
    await expect.poll(async () => closeCount(page)).toBe(sent + 1);
    await expect(dialog).toHaveCount(0);
    await expectCloseSettled(page);
    sent += 1;
  }
  expect(await closeCount(page)).toBe(CLOSE_ENTRIES.length);
});

test('with one-click trading on every close entry point sends at once and asks nothing', async ({ page }) => {
  await seedOneClickTradingOn(page);
  await openCloseFixture(page);
  let sent = 0;
  for (const entry of CLOSE_ENTRIES) {
    await entry.open(page);
    await expect.poll(async () => closeCount(page)).toBe(sent + 1);
    await expect(page.locator('[data-modal-dialog]')).toHaveCount(0);
    await expectCloseSettled(page);
    sent += 1;
  }
  expect(await closeCount(page)).toBe(CLOSE_ENTRIES.length);
});
