import { expect, type Locator, type Page } from '@playwright/test';

/**
 * The rail groups as the browser cases drive them: a group's element and head button, the arrow
 * tab that opens its flyout, and the row that picks one of its tools. The locators and the click
 * sequence live here once, so every case reaches a tool the way a user does.
 */

/** One rail group as the cases name it: its element's id and the label of its button and menu. */
export interface RailGroupRef {
  readonly id: string;
  readonly label: string;
}

/** Where the pointer parks off the rail, so a group's arrow tab hides until a fresh hover. */
const OFF_RAIL_POINT = { x: 700, y: 700 };

/** The rail group element of one group of the rail. */
export function railGroup(page: Page, groupId: string): Locator {
  return page.locator(`[data-tool-group="${groupId}"]`);
}

/** A group's head button, which shows the icon of the tool a press would start. */
export function railGroupHead(page: Page, groupId: string): Locator {
  return railGroup(page, groupId).locator('.tool-rail-btn');
}

/** The open flyout of one rail group, named by the group's label. */
export function railFlyout(page: Page, groupLabel: string): Locator {
  return page.getByRole('menu', { name: groupLabel });
}

/** One tool's row in an open flyout: the radio that picks it and, for a drawing tool, its star. */
export function railFlyoutRow(page: Page, flyout: Locator, toolLabel: string): Locator {
  return flyout.locator('.tool-flyout-item').filter({ has: page.getByText(toolLabel, { exact: true }) });
}

/** Opens one group's flyout from its arrow tab, which the pointer on the group reveals first. */
export async function openRailFlyout(page: Page, group: RailGroupRef): Promise<Locator> {
  const groupElement = railGroup(page, group.id);
  // Park the pointer off the rail: Escape hides the tab until a fresh hover reveals it again.
  await page.mouse.move(OFF_RAIL_POINT.x, OFF_RAIL_POINT.y);
  await groupElement.locator('.tool-rail-split').hover();
  const arrow = groupElement.locator('.tool-rail-arrow');
  await expect(arrow).toBeVisible();
  await arrow.click();
  const flyout = railFlyout(page, group.label);
  await expect(flyout).toBeVisible();
  return flyout;
}

/** Picks one tool from a group's flyout, which closes the menu and leaves that tool active. */
export async function pickRailTool(page: Page, group: RailGroupRef, toolLabel: string): Promise<void> {
  const flyout = await openRailFlyout(page, group);
  await railFlyoutRow(page, flyout, toolLabel).getByRole('menuitemradio').click();
  await expect(railFlyout(page, group.label)).toHaveCount(0);
}
