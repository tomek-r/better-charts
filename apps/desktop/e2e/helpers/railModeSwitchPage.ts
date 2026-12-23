import { expect, type Locator, type Page } from '@playwright/test';
import { savedDrawings } from './drawingToolbarPage';
import { panePoint, placeDrawing, type AnchorClick } from './drawingToolsPage';
import { openChart } from './openChart';
import { gotoWithStub } from './tauriStub';

/**
 * The rail's mode switches as their cases drive them: the entry of one switch, the head that toggles the mode it
 * names and the menu behind the arrow tab beside it, and the trend line the cases place and read back.
 */

/** One rail switch: the group id its entry goes by, and the label its head and its menu carry. */
export interface RailSwitch {
  readonly groupId: string;
  readonly label: string;
}

/** The lock: its entry, its head and its menu all go by these. */
export const LOCK_SWITCH: RailSwitch = { groupId: 'lock', label: 'Lock' };

/** The hide: its entry, its head and its menu all go by these. */
export const HIDE_SWITCH: RailSwitch = { groupId: 'hide', label: 'Hide' };

/** A spot on the page, in pixels. */
export interface PagePoint {
  readonly x: number;
  readonly y: number;
}

/** The switch's entry in the rail: its head, its arrow tab and, while open, its menu. */
export function railEntry(page: Page, railSwitch: RailSwitch): Locator {
  return page.locator(`[data-tool-group="${railSwitch.groupId}"]`);
}

/** The switch's head button, looked for inside its rail entry; its arrow tab has a name of its own. */
export function railHead(page: Page, railSwitch: RailSwitch): Locator {
  return railEntry(page, railSwitch).getByRole('button', { name: railSwitch.label, exact: true });
}

/** The rail's own button carrying one label: the tools are picked there, never on the chart's controls. */
export function railButton(page: Page, label: string): Locator {
  return page.locator('.tool-rail').getByRole('button', { name: label, exact: true });
}

/** Opens the switch's menu from the arrow tab, which the pointer reveals, and answers the menu. */
export async function openRailMenu(page: Page, railSwitch: RailSwitch): Promise<Locator> {
  const entry = railEntry(page, railSwitch);
  await entry.locator('.tool-rail-btn').hover();
  await entry.locator('.tool-rail-arrow').click();
  const menu = page.getByRole('menu', { name: railSwitch.label });
  await expect(menu).toBeVisible();
  return menu;
}

/** Picks one row of the switch's menu, which leaves the menu closed behind it. */
export async function chooseRailRow(page: Page, railSwitch: RailSwitch, row: string): Promise<void> {
  const menu = await openRailMenu(page, railSwitch);
  await menu.getByRole('menuitemradio', { name: row }).click();
  await expect(menu).toHaveCount(0);
}

/** The pointer steps one drag takes, so the chart sees a drag and not one jump. */
const DRAG_STEPS = 8;

/** Presses at `from` and drags to `to`, as dragging a drawing's point or framing with the pointer does. */
export async function dragBetween(page: Page, from: PagePoint, to: PagePoint): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: DRAG_STEPS });
  await page.mouse.up();
}

/** The trend line tool's row in the drawing flyout. */
const TREND_LINE_TOOL = 'Trendline';

/** The id the trend line's saved drawing carries. */
const TREND_LINE_TOOL_ID = 'trendline';

/** Where the line's two anchors are placed: a bar slot of the stub's ten, and how far down the host each sits. */
const LINE_START: AnchorClick = [3, 0.4];
export const LINE_END: AnchorClick = [7, 0.6];
const LINE_ANCHORS: readonly AnchorClick[] = [LINE_START, LINE_END];

/** Boots the desk and waits for its chart to be drawn, so a click on a bar slot lands on a bar. */
export async function openDeskOnChart(page: Page): Promise<void> {
  await gotoWithStub(page);
  await openChart(page);
}

/** Boots the desk, waits for its chart and places the trend line on it, leaving the line selected. */
export async function openDeskWithTrendLine(page: Page): Promise<void> {
  await openDeskOnChart(page);
  await placeTrendLine(page);
}

/** Places a trend line with two anchor clicks, which leaves the line selected. */
export async function placeTrendLine(page: Page): Promise<void> {
  await placeDrawing(page, TREND_LINE_TOOL, LINE_ANCHORS);
}

/** Where one anchor click falls on the page. */
export async function anchorPoint(page: Page, anchor: AnchorClick): Promise<PagePoint> {
  const [slot, down] = anchor;
  return panePoint(page, slot, down);
}

/** The stored record of the trend line a case placed, as the backend saved it. */
async function savedTrendLine(page: Page): Promise<Record<string, unknown>> {
  const saved = await savedDrawings(page);
  const line = saved.find((drawing) => drawing.toolId === TREND_LINE_TOOL_ID);
  if (line === undefined) {
    throw new Error('The trend line the case placed is not among the saved drawings.');
  }
  return line;
}

/** The stored anchors of the trend line a case placed, as the backend saved them. */
export async function savedLineAnchors(page: Page): Promise<unknown> {
  const { points } = await savedTrendLine(page);
  if (points === undefined) {
    throw new Error('The saved trend line holds no anchors.');
  }
  return points;
}

/** The stored `visible` flag of the trend line a case placed, as the backend saved it. */
export async function savedLineVisible(page: Page): Promise<unknown> {
  const { visible } = await savedTrendLine(page);
  return visible;
}

/** How many trend lines the backend holds, the ones the cases placed included. */
export async function savedLineCount(page: Page): Promise<number> {
  const saved = await savedDrawings(page);
  return saved.filter((drawing) => drawing.toolId === TREND_LINE_TOOL_ID).length;
}
