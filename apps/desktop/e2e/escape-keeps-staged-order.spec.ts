import { expect, test, type Locator, type Page } from '@playwright/test';
import { openChartMenu, openScalesAndLinesMenu } from './helpers/chartMenu';
import { expectGroupHeadTool, groupHead, pickTool } from './helpers/drawingToolsPage';
import { openOrderTicket, openSymbolSearch } from './helpers/panel';
import { waitForLiveChart } from './helpers/savedBarsPage';
import { brokerSymbolFixture, gotoWithStub } from './helpers/tauriStub';

/** The chart's timeframe button, which opens the Timeframes dialog. */
const TIMEFRAMES_BUTTON = 'More timeframes';

/** The drawing tool the rail case picks, and the tool its group head must then show. */
const PICKED_TOOL = { label: 'Trendline', toolId: 'trendline' };

/** Opens the chart's Timeframes dialog from its timeframe button and returns the dialog. */
async function openTimeframesDialog(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: TIMEFRAMES_BUTTON }).click();
  const dialog = page.getByRole('dialog', { name: 'Timeframes' });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** The ticket's call to action, enabled exactly while the ticket holds a staged draft. */
function ticketCta(ticket: Locator): Locator {
  return ticket.locator('.ticket-cta');
}

/** Opens the trade panel's ticket, picks buy and returns the ticket once it holds a staged draft. */
async function stageOrderDraft(page: Page): Promise<Locator> {
  const ticket = await openOrderTicket(page);
  await ticket.locator('.ticket-quote-side.buy').click();
  await expectDraftKept(ticket);
  return ticket;
}

/** Asserts the ticket still holds its staged draft. */
async function expectDraftKept(ticket: Locator): Promise<void> {
  await expect(ticketCta(ticket)).toBeEnabled();
}

/** A surface the app opens over the chart: how to open it, and the element Escape has to close. */
interface EscapeSurface {
  readonly name: string;
  open(page: Page, ticket: Locator): Promise<Locator>;
}

/** Every surface Escape closes on its own, each of which has to leave the staged draft alone. */
const ESCAPE_SURFACES: readonly EscapeSurface[] = [
  { name: 'the chart menu', open: openChartMenu },
  { name: 'the Scales and lines menu', open: openScalesAndLinesMenu },
  { name: 'the timeframe menu', open: openTimeframesDialog },
  {
    name: 'the sizing menu',
    open: async (page, ticket) => {
      await ticket.locator('[aria-haspopup="menu"]').first().click();
      const menu = page.getByRole('menu', { name: 'Sizing mode' });
      await expect(menu).toBeVisible();
      return menu;
    },
  },
  {
    name: 'the symbol search',
    open: async (page) => {
      const { dialog } = await openSymbolSearch(page);
      await expect(dialog).toBeVisible();
      return dialog;
    },
  },
  {
    name: 'a chart tab name field',
    open: async (page) => {
      await page.getByRole('tab').first().dblclick();
      const nameField = page.getByRole('textbox', { name: 'Tab name' });
      await expect(nameField).toBeVisible();
      return nameField;
    },
  },
];

test.describe('on a live chart', () => {
  test.beforeEach(async ({ page }) => {
    await gotoWithStub(page, { symbolInfo: brokerSymbolFixture('EURUSD', 'Euro / US Dollar', { stopsLevel: 10 }) });
    await waitForLiveChart(page);
  });

  for (const surface of ESCAPE_SURFACES) {
    test(`Escape in ${surface.name} closes it and keeps the staged order draft`, async ({ page }) => {
      const ticket = await stageOrderDraft(page);
      const opened = await surface.open(page, ticket);

      await page.keyboard.press('Escape');

      await expect(opened).toBeHidden();
      await expectDraftKept(ticket);
    });
  }

  test('Escape with nothing open still drops the staged order draft', async ({ page }) => {
    const ticket = await stageOrderDraft(page);

    await page.keyboard.press('Escape');

    await expect(ticketCta(ticket)).toBeDisabled();
  });

  test('Escape on the focused chart drops the staged order draft', async ({ page }) => {
    const ticket = await stageOrderDraft(page);
    await page.locator('.chart-host').first().focus();

    await page.keyboard.press('Escape');

    await expect(ticketCta(ticket)).toBeDisabled();
  });

  test('Escape while a tab is dragged keeps the staged order draft', async ({ page }) => {
    const ticket = await stageOrderDraft(page);
    const tab = page.getByRole('tab').first();
    const box = await tab.boundingBox();
    if (box === null) {
      throw new Error('The chart tab has no box to drag.');
    }
    const startX = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(startX, y);
    await page.mouse.down();
    await page.mouse.move(startX + 30, y, { steps: 2 });

    await page.keyboard.press('Escape');
    await page.mouse.up();

    await expectDraftKept(ticket);
  });

  test('Escape in the timeframe menu keeps the drawing tool picked from the rail active', async ({ page }) => {
    await pickTool(page, PICKED_TOOL.label);
    await expectGroupHeadTool(page, PICKED_TOOL.label, PICKED_TOOL.toolId);
    await expect(groupHead(page)).toHaveAttribute('aria-pressed', 'true');

    const dialog = await openTimeframesDialog(page);
    await page.keyboard.press('Escape');

    await expect(dialog).toBeHidden();
    await expectGroupHeadTool(page, PICKED_TOOL.label, PICKED_TOOL.toolId);
    await expect(groupHead(page)).toHaveAttribute('aria-pressed', 'true');
  });

  test('a second Escape after the timeframe menu closed drops the staged order draft', async ({ page }) => {
    const ticket = await stageOrderDraft(page);
    const dialog = await openTimeframesDialog(page);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expectDraftKept(ticket);

    await page.keyboard.press('Escape');

    await expect(ticketCta(ticket)).toBeDisabled();
  });
});
