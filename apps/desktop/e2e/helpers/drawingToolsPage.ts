import { expect, type Locator, type Page } from '@playwright/test';
import { FAVORITE_DRAWING_TOOLS_KEY } from '../../src/features/tools/favorites/favoriteDrawingTools';
import { drawingToolbar, savedDrawings } from './drawingToolbarPage';
import { position } from './fixedRangeProfilePage';
import { openObjectTree } from './indicatorObjectTree';

/**
 * The drawing tools as the drawing-tools cases drive them: each rail group's sectioned flyout with its
 * shortcut badges and stars, the floating favorites bar those stars fill, and the anchors of one drawing
 * placed with real pointer events. The locators and the click sequences live here once, so each case reads
 * as the flow it covers.
 */

/** The rail group the line, channel and pitchfork tools share. */
export const TREND_LINES_GROUP = 'trendLines';

/** The flyout menu the trend line group opens, named by its heading. */
export const TREND_LINES_MENU = 'Trend line tools';

/** The rail group the Fibonacci and Gann tools share. */
export const FIB_GANN_GROUP = 'fibGann';

/** The flyout menu the Fibonacci and Gann group opens, named by its heading. */
export const FIB_GANN_MENU = 'Fibonacci and Gann tools';

/** The rail group the brushes, arrows and shapes share. */
export const SHAPES_GROUP = 'shapes';

/** The flyout menu the shapes group opens, named by its heading. */
export const SHAPES_MENU = 'Brushes, arrows and shapes';

/** The flyout's section headings, top to bottom. */
export const FLYOUT_SECTIONS = ['Lines', 'Channels', 'Pitchforks'];

/** Every tool row of the flyout, in the order its sections put them: nine lines, four channels, four pitchforks. */
export const FLYOUT_TOOLS = [
  'Trendline',
  'Ray',
  'Info line',
  'Extended line',
  'Trend angle',
  'Horizontal line',
  'Horizontal ray',
  'Vertical line',
  'Crossline',
  'Parallel channel',
  'Regression trend',
  'Flat top/bottom',
  'Disjoint channel',
  'Pitchfork',
  'Schiff pitchfork',
  'Modified Schiff pitchfork',
  'Inside pitchfork',
];

/** The shortcut badges the flyout shows, in row order. */
export const SHORTCUT_BADGES = ['Alt+T', 'Alt+H', 'Alt+J', 'Alt+V', 'Alt+C'];

/** One tool an Alt shortcut activates: the letter to press and what the group's head must then show. */
export interface ShortcutTool {
  readonly key: string;
  readonly label: string;
  readonly toolId: string;
}

/** The tools behind the badges, in the same order. */
export const SHORTCUT_TOOLS: readonly ShortcutTool[] = [
  { key: 'T', label: 'Trendline', toolId: 'trendline' },
  { key: 'H', label: 'Horizontal line', toolId: 'horizontalLine' },
  { key: 'J', label: 'Horizontal ray', toolId: 'horizontalRay' },
  { key: 'V', label: 'Vertical line', toolId: 'verticalLine' },
  { key: 'C', label: 'Crossline', toolId: 'crossline' },
];

/** One anchor of a drawing as the cases place it: the bar slot it sits on and how far down the chart host. */
export type AnchorClick = readonly [slot: number, down: number];

/** The rail group of one group of the rail. */
export function drawingToolGroup(page: Page, groupId: string = TREND_LINES_GROUP): Locator {
  return page.locator(`[data-tool-group="${groupId}"]`);
}

/** The group's head button: it shows the icon of the tool a press would start, labelled in its title. */
export function groupHead(page: Page): Locator {
  return drawingToolGroup(page).locator('.tool-rail-btn');
}

/** The open flyout of the group whose menu `menuName` names. */
export function toolFlyout(page: Page, menuName: string = TREND_LINES_MENU): Locator {
  return page.getByRole('menu', { name: menuName });
}

/** The floating bar listing the starred tools. */
export function favoritesBar(page: Page): Locator {
  return page.getByRole('toolbar', { name: 'Favorite drawing tools' });
}

/** The starred tools' buttons of the floating bar, left to right, without its grip. */
export function favoriteToolButtons(page: Page): Locator {
  return favoritesBar(page).locator('.favorite-tools-button');
}

/** Opens the named group's flyout from its arrow tab, which the pointer on the group reveals first. */
export async function openToolFlyout(
  page: Page,
  groupId: string = TREND_LINES_GROUP,
  menuName: string = TREND_LINES_MENU,
): Promise<Locator> {
  const group = drawingToolGroup(page, groupId);
  // Park the pointer off the rail: Escape hides the tab until a fresh hover reveals it again.
  await page.mouse.move(700, 700);
  await group.locator('.tool-rail-split').hover();
  const arrow = group.locator('.tool-rail-arrow');
  await expect(arrow).toBeVisible();
  await arrow.click();
  const flyout = toolFlyout(page, menuName);
  await expect(flyout).toBeVisible();
  return flyout;
}

/** One tool's row and star in the open flyout. */
export function flyoutItem(page: Page, label: string, flyout: Locator = toolFlyout(page)): Locator {
  return flyout.locator('.tool-flyout-item').filter({ has: page.getByText(label, { exact: true }) });
}

/** Picks a tool from the flyout, which closes the menu and leaves that tool active. */
export async function pickTool(
  page: Page,
  label: string,
  groupId: string = TREND_LINES_GROUP,
  menuName: string = TREND_LINES_MENU,
): Promise<void> {
  const flyout = await openToolFlyout(page, groupId, menuName);
  await flyoutItem(page, label, flyout).getByRole('menuitemradio').click();
  await expect(toolFlyout(page, menuName)).toHaveCount(0);
}

/** Stars or unstars a tool from its row, which the flyout keeps open so several can be starred in one visit. */
export async function setToolStar(page: Page, label: string, starred: boolean): Promise<void> {
  const star = flyoutItem(page, label).locator('.tool-flyout-star');
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed', starred ? 'true' : 'false');
}

/** A page point over the stub's bar slot `slot`, `down` of the way down the chart host. */
export async function panePoint(page: Page, slot: number, down: number): Promise<{ x: number; y: number }> {
  const spot = await position(page, slot);
  const host = (await page.locator('.chart-host').boundingBox())!;
  return { x: spot.x, y: host.y + host.height * down };
}

/** Clicks every anchor of one drawing, in order, through real pointer events. */
export async function clickAnchors(page: Page, anchors: readonly AnchorClick[]): Promise<void> {
  for (const [slot, down] of anchors) {
    const point = await panePoint(page, slot, down);
    await page.mouse.click(point.x, point.y);
  }
}

/** Picks one tool from the flyout, clicks every anchor of one drawing and waits for its toolbar. */
export async function placeDrawing(page: Page, label: string, anchors: readonly AnchorClick[]): Promise<void> {
  await pickTool(page, label);
  await clickAnchors(page, anchors);
  await expect(drawingToolbar(page)).toBeVisible();
}

/** The floating toolbar's buttons, left to right, by the names they carry. */
export function toolbarButtonLabels(page: Page): Promise<Array<string | null>> {
  return drawingToolbar(page)
    .getByRole('button')
    .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')));
}

/** The drawings the object tree lists, topmost first, once the drawer has stopped sliding. */
export async function drawingRowLabels(page: Page): Promise<Locator> {
  await openObjectTree(page);
  return page.getByRole('list', { name: 'Drawings' }).locator('li[data-drawing-id] .object-tree-row-label');
}

/** The tool and the anchor count of every saved drawing, in the order the backend holds them. */
export async function savedDrawingsSummary(page: Page): Promise<Array<{ toolId: string; anchors: number }>> {
  const saved = await savedDrawings(page);
  return saved.map((record) => ({ toolId: String(record.toolId), anchors: anchorCount(record) }));
}

/** The flattened settings saved with one drawing: the map the quick-style buttons write. */
export function savedSettings(record: Record<string, unknown>): Record<string, unknown> {
  const { settings } = record;
  return typeof settings === 'object' && settings !== null ? { ...(settings as Record<string, unknown>) } : {};
}

/** The `line` style of every saved drawing: the width and dash pattern its quick-style buttons set. */
export async function savedLineStyles(page: Page): Promise<Array<{ width: unknown; style: unknown }>> {
  const saved = await savedDrawings(page);
  return saved.map((record) => {
    const settings = savedSettings(record);
    return { width: settings['line.width'], style: settings['line.style'] };
  });
}

/** The starred tool ids as the browser keeps them for the next run. */
export async function storedFavorites(page: Page): Promise<string[] | null> {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as string[]);
  }, FAVORITE_DRAWING_TOOLS_KEY);
}

/** Presses one Alt shortcut on the element that holds the keyboard, as a user's keys arrive. */
export async function pressShortcutHere(page: Page, key: string): Promise<void> {
  await page.keyboard.press(`Alt+${key.toLowerCase()}`);
}

/** Focuses the chart and presses one Alt shortcut there. */
export async function pressToolShortcut(page: Page, key: string): Promise<void> {
  await page.locator('.chart-host').focus();
  await pressShortcutHere(page, key);
}

/** Waits until the group's head shows one tool: its label in the title, its id in the icon. */
export async function expectGroupHeadTool(page: Page, label: string, toolId: string): Promise<void> {
  await expect(groupHead(page)).toHaveAttribute('title', label);
  await expect(groupHead(page).locator('.drawing-tool-icon')).toHaveAttribute('data-icon', toolId);
}

/** How many anchors one saved drawing holds. */
function anchorCount(record: Record<string, unknown>): number {
  const { points } = record;
  return Array.isArray(points) ? (points as unknown[]).length : 0;
}
