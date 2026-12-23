import { test, expect, type Locator, type Page } from '@playwright/test';
import { expectMenuSwitch } from './helpers/menuSwitchPage';
import { gotoWithStub } from './helpers/tauriStub';

/**
 * The magnet's rail entry: a head button that switches the magnet on and off, and behind the arrow
 * tab beside it the menu of its two modes and of indicator snapping. The magnet is no drawing tool,
 * so none of it moves the active tool.
 */

/** The magnet's head button; the arrow tab has a name of its own, so this one is matched exactly. */
function magnetButton(page: Page): Locator {
  return page.getByRole('button', { name: 'Magnet', exact: true });
}

/** The magnet's entry in the rail: its head, its arrow tab and, while open, its menu. */
function magnetEntry(page: Page): Locator {
  return page.locator('[data-tool-group="magnet"]');
}

/** The rail's pointer group head, which names the active tool: the magnet must leave it alone. */
function pointerHead(page: Page): Locator {
  return page.getByRole('button', { name: 'Pointer tools', exact: true });
}

/** Opens the magnet's menu from the arrow tab, which the pointer reveals, and answers the menu. */
async function openMagnetMenu(page: Page): Promise<Locator> {
  const entry = magnetEntry(page);
  await entry.locator('.tool-rail-btn').hover();
  await entry.locator('.tool-rail-arrow').click();
  const menu = page.getByRole('menu', { name: 'Magnet' });
  await expect(menu).toBeVisible();
  return menu;
}

test('the magnet starts off, weak and with its menu closed', async ({ page }) => {
  const { pageErrors } = await gotoWithStub(page);
  const magnet = magnetButton(page);
  await expect(magnet).toBeVisible();
  await expect(magnet).toHaveAttribute('aria-pressed', 'false');
  await expect(magnet).toHaveAttribute('title', 'Weak magnet');
  await expect(magnet).not.toHaveClass(/active/);
  await expect(magnet.locator('.drawing-tool-icon')).toHaveAttribute('data-icon', 'magnet-weak');
  await expect(page.getByRole('menu', { name: 'Magnet' })).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});

test('pressing the magnet switches it on, and pressing it again switches it off', async ({ page }) => {
  await gotoWithStub(page);
  const magnet = magnetButton(page);
  await expect(magnet).toHaveAttribute('aria-pressed', 'false');
  await magnet.click();
  await expect(magnet).toHaveAttribute('aria-pressed', 'true');
  await expect(magnet).toHaveClass(/active/);
  await magnet.click();
  await expect(magnet).toHaveAttribute('aria-pressed', 'false');
  await expect(magnet).not.toHaveClass(/active/);
});

test('choosing a mode switches the magnet on, closes the menu and changes the title', async ({ page }) => {
  await gotoWithStub(page);
  const magnet = magnetButton(page);
  const menu = await openMagnetMenu(page);
  await menu.getByRole('menuitemradio', { name: 'Strong magnet' }).click();
  await expect(magnet).toHaveAttribute('aria-pressed', 'true');
  await expect(magnet).toHaveAttribute('title', 'Strong magnet');
  await expect(magnet.locator('.drawing-tool-icon')).toHaveAttribute('data-icon', 'magnet-strong');
  await expect(page.getByRole('menu', { name: 'Magnet' })).toHaveCount(0);
});

test('snap to indicators is disabled while the magnet is off and keeps the menu open when used', async ({ page }) => {
  await gotoWithStub(page);
  const offMenu = await openMagnetMenu(page);
  await expect(offMenu.getByRole('menuitemcheckbox', { name: 'Snap to indicators' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await magnetButton(page).click();
  const onMenu = await openMagnetMenu(page);
  const snap = onMenu.getByRole('menuitemcheckbox', { name: 'Snap to indicators' });
  await expect(snap).toBeEnabled();
  await snap.click();
  await expect(snap).toHaveAttribute('aria-checked', 'true');
  await expect(onMenu).toBeVisible();
});

test('opening the magnet menu focuses its first row, and Escape returns focus to the button', async ({ page }) => {
  await gotoWithStub(page);
  const menu = await openMagnetMenu(page);
  await expect(menu.getByRole('menuitemradio', { name: 'Weak magnet' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu', { name: 'Magnet' })).toHaveCount(0);
  await expect(magnetButton(page)).toBeFocused();
});

test('the magnet is no tool: pressing it and picking a mode leave the active tool alone', async ({ page }) => {
  await gotoWithStub(page);
  const pointer = pointerHead(page);
  const pointerIcon = pointer.locator('.drawing-tool-icon');
  await expect(pointerIcon).toHaveAttribute('data-icon', 'arrow');
  await magnetButton(page).click();
  await expect(magnetButton(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(pointer).toHaveClass(/active/);
  await expect(pointerIcon).toHaveAttribute('data-icon', 'arrow');
  const menu = await openMagnetMenu(page);
  await menu.getByRole('menuitemradio', { name: 'Strong magnet' }).click();
  await expect(pointer).toHaveClass(/active/);
  await expect(pointerIcon).toHaveAttribute('data-icon', 'arrow');
});

test('the chosen mode survives a page reload', async ({ page }) => {
  await gotoWithStub(page);
  const menu = await openMagnetMenu(page);
  await menu.getByRole('menuitemradio', { name: 'Strong magnet' }).click();
  await expect(magnetButton(page)).toHaveAttribute('title', 'Strong magnet');
  await page.reload();
  const magnet = magnetButton(page);
  await expect(magnet).toBeVisible();
  await expect(magnet).toHaveAttribute('aria-pressed', 'true');
  await expect(magnet).toHaveAttribute('title', 'Strong magnet');
  await expect(magnet.locator('.drawing-tool-icon')).toHaveAttribute('data-icon', 'magnet-strong');
});

test('holding Shift, then releasing it, does not change the rail button', async ({ page }) => {
  await gotoWithStub(page);
  const magnet = magnetButton(page);
  await magnet.click();
  await expect(magnet).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.down('Shift');
  await expect(magnet).toHaveAttribute('aria-pressed', 'true');
  await expect(magnet).toHaveClass(/active/);
  await page.keyboard.up('Shift');
  await expect(magnet).toHaveAttribute('aria-pressed', 'true');
  await expect(magnet).toHaveClass(/active/);
});

test('the indicator snapping row shows a switch that follows its state', async ({ page }) => {
  await gotoWithStub(page);
  await magnetButton(page).click();
  const menu = await openMagnetMenu(page);
  const snap = menu.getByRole('menuitemcheckbox', { name: 'Snap to indicators' });
  await expectMenuSwitch(snap, 'off');
  await snap.click();
  await expectMenuSwitch(snap, 'on');
});
