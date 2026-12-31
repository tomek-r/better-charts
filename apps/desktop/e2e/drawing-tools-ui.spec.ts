import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  FLYOUT_SECTIONS,
  FLYOUT_TOOLS,
  SHORTCUT_BADGES,
  SHORTCUT_TOOLS,
  drawingRowLabels,
  expectGroupHeadTool,
  favoriteToolButtons,
  favoritesBar,
  flyoutItem,
  openToolFlyout,
  placeDrawing,
  pressShortcutHere,
  pressToolShortcut,
  savedDrawingsSummary,
  savedLineStyles,
  setToolStar,
  storedFavorites,
  toolFlyout,
  type AnchorClick,
  type ShortcutTool,
} from './helpers/drawingToolsPage';
import { drawingToolbar, savedDrawings } from './helpers/drawingToolbarPage';
import { ready } from './helpers/fixedRangeProfilePage';
import { openSymbolSearch } from './helpers/panel';
import { gotoWithStub } from './helpers/tauriStub';

/**
 * The trend line tools as the user meets them on the desk: the sectioned flyout of the rail group, the
 * stars that fill the floating favorites bar, the Alt shortcuts that arm the same tools from the
 * keyboard, and the quick-style toolbar plus object tree row a placed drawing carries. Each case opens
 * the desk through `openChart`, so it starts on the stub's own ten-bar EURUSD chart and owns its state.
 */

/** The chart host the desk renders once its data has arrived. */
const CHART_HOST = '.chart-host';

/** The quick-style controls one selected drawing offers, left to right. */
const QUICK_STYLE_CONTROLS: readonly string[] = [
  'Line color',
  'Text color',
  'Line width',
  'Line style',
  'More actions',
];

/** The width and the dash style the quick-style case picks. */
const WIDTH_OPTION = '3px';
const STYLE_OPTION = 'Dashed';

/** The background a browser reports for an element that paints none, which is how an unlit row reads. */
const TRANSPARENT = 'rgba(0, 0, 0, 0)';

/** One drawing the channel case places: the tool, its backend id and the anchors to click for it. */
interface PlacedTool {
  readonly label: string;
  readonly toolId: string;
  readonly anchors: readonly AnchorClick[];
}

/** The two anchors of the trendline: four bars apart, low left and high right. */
const TRENDLINE_ANCHORS: readonly AnchorClick[] = [
  [3, 0.3],
  [7, 0.7],
];

/** The five channel and pitchfork drawings, spread over the window so no anchor lands on another. */
const CHANNEL_AND_PITCHFORK_TOOLS: readonly PlacedTool[] = [
  {
    label: 'Parallel channel',
    toolId: 'parallelChannel',
    anchors: [
      [1, 0.15],
      [3, 0.25],
      [6, 0.35],
    ],
  },
  {
    label: 'Flat top/bottom',
    toolId: 'flatTopBottom',
    anchors: [
      [1, 0.45],
      [3, 0.5],
      [6, 0.55],
    ],
  },
  {
    label: 'Disjoint channel',
    toolId: 'disjointChannel',
    anchors: [
      [1, 0.65],
      [3, 0.7],
      [6, 0.75],
    ],
  },
  {
    label: 'Regression trend',
    toolId: 'regressionTrend',
    anchors: [
      [4, 0.2],
      [8, 0.35],
    ],
  },
  {
    label: 'Pitchfork',
    toolId: 'pitchfork',
    anchors: [
      [2, 0.6],
      [5, 0.65],
      [8, 0.7],
    ],
  },
];

/** The tools the favorites case stars, taken from the shortcut table so their ids live in one place. */
const FAVORITED_TOOLS: readonly ShortcutTool[] = [shortcutTool('T'), shortcutTool('H')];

/** Opens the desk on the stub's chart, the surface every case here draws on. */
async function openChart(page: Page): Promise<void> {
  await gotoWithStub(page);
  await ready(page);
  await expectChart(page);
}

/** Reloads the desk and waits for the chart to come back, the way a returning user finds it. */
async function reloadChart(page: Page): Promise<void> {
  await page.reload();
  await expectChart(page);
}

/** Waits for the chart host the stub serves its ten-bar window into. */
async function expectChart(page: Page): Promise<void> {
  await expect(page.locator(CHART_HOST)).toBeVisible();
}

/** The background colour an element actually paints, so two hover lights can be told apart. */
async function backgroundOf(locator: Locator): Promise<string> {
  return locator.evaluate((element) => getComputedStyle(element).backgroundColor);
}

/** The layout box of an element, failing loudly when the browser reports none. */
async function visibleBox(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error('Expected the hovered element to have a layout box');
  }
  return box;
}

/** The shortcut table entry of one key. */
function shortcutTool(key: string): ShortcutTool {
  const tool = SHORTCUT_TOOLS.find((candidate) => candidate.key === key);
  if (tool === undefined) {
    throw new Error(`No drawing tool is bound to Alt+${key}`);
  }
  return tool;
}

/** The tool ids of a favorites list, sorted so the assertions ignore the order they were starred in. */
function sortedIds(ids: readonly string[] | null): string[] {
  return [...(ids ?? [])].sort();
}

/** Waits for the floating bar to list one button per starred tool, each named after its tool. */
async function expectFavoritesBar(page: Page, tools: readonly ShortcutTool[]): Promise<void> {
  await expect(favoritesBar(page)).toBeVisible();
  await expect(favoriteToolButtons(page)).toHaveCount(tools.length);
  for (const tool of tools) {
    await expect(favoritesBar(page).getByRole('button', { name: tool.label })).toBeVisible();
  }
}

/** Waits until the browser keeps exactly these tools starred for the next visit. */
async function expectStoredFavorites(page: Page, tools: readonly ShortcutTool[]): Promise<void> {
  const expected = sortedIds(tools.map((tool) => tool.toolId));
  await expect.poll(async () => sortedIds(await storedFavorites(page))).toEqual(expected);
}

/** Opens one quick-style control of the drawing toolbar and picks an option from the menu it drops. */
async function chooseQuickStyle(page: Page, control: string, option: string): Promise<void> {
  await drawingToolbar(page).getByRole('button', { name: control }).click();
  const choice = page.getByRole('menuitemradio', { name: option, exact: true });
  await choice.click();
  await expect(choice).toBeHidden();
}

test.describe('trend line tools flyout', () => {
  test('lists its three sections, its seventeen tool rows and the shortcut badges', async ({ page }) => {
    await openChart(page);
    const flyout = await openToolFlyout(page);

    for (const section of FLYOUT_SECTIONS) {
      await expect(flyout.getByText(section, { exact: true })).toBeVisible();
    }

    const rows = flyout.locator('.tool-flyout-item');
    await expect(rows).toHaveCount(FLYOUT_TOOLS.length);
    for (const [index, label] of FLYOUT_TOOLS.entries()) {
      const row = rows.nth(index);
      await expect(row.getByRole('menuitemradio')).toContainText(label);
      await expect(row.locator('.tool-flyout-star')).toBeVisible();
    }

    for (const badge of SHORTCUT_BADGES) {
      await expect(flyout.getByText(badge, { exact: true })).toBeVisible();
    }
  });

  test('hovering a tool or its star lights the whole row and leaves the star its own background', async ({ page }) => {
    await openChart(page);
    await openToolFlyout(page);

    const row = flyoutItem(page, 'Trendline');
    const star = row.locator('.tool-flyout-star');
    const otherRow = flyoutItem(page, 'Ray');

    await otherRow.getByRole('menuitemradio').hover();
    await expect.poll(() => backgroundOf(row)).toBe(TRANSPARENT);

    await row.getByRole('menuitemradio').hover();
    await expect.poll(() => backgroundOf(row)).not.toBe(TRANSPARENT);
    const rowHighlight = await backgroundOf(row);
    await expect.poll(() => backgroundOf(star)).toBe(TRANSPARENT);
    await expect.poll(() => backgroundOf(otherRow)).toBe(TRANSPARENT);

    await star.hover();
    await expect.poll(() => backgroundOf(star)).not.toBe(TRANSPARENT);
    // The star lies inside the row's box, so its own light paints on top of the row's highlight.
    await expect.poll(() => backgroundOf(row)).toBe(rowHighlight);
    expect(await backgroundOf(star)).not.toBe(rowHighlight);

    const rowBox = await visibleBox(row);
    const starBox = await visibleBox(star);
    expect(starBox.x + starBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width);
  });
});

test.describe('favorites', () => {
  test('stars fill the floating bar, arm their tools and outlive a reload', async ({ page }) => {
    await openChart(page);
    await expect(favoritesBar(page)).toHaveCount(0);

    await openToolFlyout(page);
    for (const tool of FAVORITED_TOOLS) {
      await setToolStar(page, tool.label, true);
    }
    await page.keyboard.press('Escape');

    await expectFavoritesBar(page, FAVORITED_TOOLS);
    await expectStoredFavorites(page, FAVORITED_TOOLS);

    for (const tool of FAVORITED_TOOLS) {
      await favoritesBar(page).getByRole('button', { name: tool.label }).click();
      await expectGroupHeadTool(page, tool.label, tool.toolId);
    }

    await reloadChart(page);
    await expectFavoritesBar(page, FAVORITED_TOOLS);
    await expectStoredFavorites(page, FAVORITED_TOOLS);

    await openToolFlyout(page);
    for (const tool of FAVORITED_TOOLS) {
      await setToolStar(page, tool.label, false);
    }
    await page.keyboard.press('Escape');

    await expect(favoritesBar(page)).toHaveCount(0);
    await expectStoredFavorites(page, []);
  });
});

test.describe('Alt shortcuts', () => {
  test('each shortcut arms its tool from the chart without placing anything', async ({ page }) => {
    await openChart(page);

    for (const tool of SHORTCUT_TOOLS) {
      await pressToolShortcut(page, tool.key);
      await expectGroupHeadTool(page, tool.label, tool.toolId);
    }

    expect(await savedDrawings(page)).toEqual([]);
  });

  test('a shortcut typed into the symbol search field leaves the chart tool alone', async ({ page }) => {
    await openChart(page);
    const armed = shortcutTool('V');
    await pressToolShortcut(page, armed.key);
    await expectGroupHeadTool(page, armed.label, armed.toolId);

    const { input: symbolSearch } = await openSymbolSearch(page);
    await expect(symbolSearch).toBeVisible();
    await symbolSearch.fill('EUR');
    await expect(symbolSearch).toBeFocused();

    await pressShortcutHere(page, 'T');

    await expect(symbolSearch).toHaveValue('EUR');
    await expectGroupHeadTool(page, armed.label, armed.toolId);
    await expect(toolFlyout(page)).toHaveCount(0);
  });
});

test.describe('single drawing quick style', () => {
  test('restyles, clones and keeps the placed trendline', async ({ page }) => {
    await openChart(page);
    await placeDrawing(page, 'Trendline', TRENDLINE_ANCHORS);

    const toolbar = drawingToolbar(page);
    for (const control of QUICK_STYLE_CONTROLS) {
      await expect(toolbar.getByRole('button', { name: control })).toBeVisible();
    }

    await chooseQuickStyle(page, 'Line width', WIDTH_OPTION);
    await chooseQuickStyle(page, 'Line style', STYLE_OPTION);

    await expect.poll(async () => String((await savedLineStyles(page))[0]?.width ?? '')).toContain('3');
    await expect.poll(async () => String((await savedLineStyles(page))[0]?.style ?? '')).toMatch(/dashed/i);
    const restyled = await savedLineStyles(page);

    await toolbar.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Clone', exact: true }).click();
    await expect.poll(async () => (await savedDrawings(page)).length).toBe(2);
    await expect.poll(() => savedLineStyles(page)).toEqual([...restyled, ...restyled]);

    const cloned = await savedLineStyles(page);
    await reloadChart(page);
    await expect.poll(() => savedLineStyles(page)).toEqual(cloned);
  });
});

test.describe('channels and pitchforks', () => {
  test('place, list in the object tree and survive a reload', async ({ page }) => {
    await openChart(page);

    for (const tool of CHANNEL_AND_PITCHFORK_TOOLS) {
      await placeDrawing(page, tool.label, tool.anchors);
    }

    const expected = CHANNEL_AND_PITCHFORK_TOOLS.map((tool) => ({
      toolId: tool.toolId,
      anchors: tool.anchors.length,
    }));
    await expect.poll(() => savedDrawingsSummary(page)).toEqual(expected);

    const rows = await drawingRowLabels(page);
    await expect(rows).toHaveCount(CHANNEL_AND_PITCHFORK_TOOLS.length);
    for (const tool of CHANNEL_AND_PITCHFORK_TOOLS) {
      await expect(rows.filter({ hasText: tool.label })).toHaveCount(1);
    }

    await reloadChart(page);
    await expect.poll(() => savedDrawingsSummary(page)).toEqual(expected);
    const reloadedRows = await drawingRowLabels(page);
    await expect(reloadedRows).toHaveCount(CHANNEL_AND_PITCHFORK_TOOLS.length);
  });
});
