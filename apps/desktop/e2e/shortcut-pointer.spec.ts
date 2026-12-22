import { expect, test, type Page } from '@playwright/test';
import { holdIdleCallbacks, stubInvocations } from './helpers/tauriStub';
import { loadViewportWindow, waitForPaint } from './helpers/viewportHarness';

const POINTER_COMMAND = 'show_mouse_pointer';
/** The keys macOS must answer on; Escape follows the tool binding it cancels, so it is pressed after it. */
const MAC_KEY_SEQUENCES: string[][] = [['Alt+T'], ['Alt+I'], ['Alt+R'], ['Alt+T', 'Escape'], ['Meta+Z']];
/** Typing and erasing in a field, where macOS keeps its own pointer behaviour and the page asks nothing. */
const FIELD_TYPING_KEYS = ['a', 'Backspace'];

test.beforeEach(async ({ page }) => {
  await holdIdleCallbacks(page);
});

async function pointerRequests(page: Page): Promise<number> {
  const invocations = await stubInvocations(page);
  return invocations.filter((entry) => entry.cmd === POINTER_COMMAND).length;
}

/** Adds an empty field and focuses it, the way a click into one would. */
async function focusEmptyField(page: Page): Promise<void> {
  await page.evaluate(() => {
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
  });
}

for (const keys of MAC_KEY_SEQUENCES) {
  test(`on macOS ${keys.join(' then ')} asks to show the pointer once per press`, async ({ page }) => {
    await loadViewportWindow(page, { stub: { platform: 'macos' } });
    for (const key of keys) {
      await page.keyboard.press(key);
    }
    await expect.poll(() => pointerRequests(page)).toBe(keys.length);
  });
}

test('on macOS Meta+K and Escape of the symbol search ask to show the pointer once each', async ({ page }) => {
  await loadViewportWindow(page, { stub: { platform: 'macos' } });
  const dialog = page.getByRole('dialog', { name: 'Search symbols' });
  const searchField = dialog.getByPlaceholder('Search symbol — e.g. NAS100');

  await page.keyboard.press('Meta+K');
  await expect(dialog).toBeVisible();
  await expect(searchField).toBeFocused();
  await expect.poll(() => pointerRequests(page)).toBe(1);

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(searchField).toBeHidden();
  await expect.poll(() => pointerRequests(page)).toBe(2);
});

test('on macOS a letter and Backspace in a focused field ask to show the pointer zero times', async ({ page }) => {
  await loadViewportWindow(page, { stub: { platform: 'macos' } });
  await focusEmptyField(page);
  for (const key of FIELD_TYPING_KEYS) {
    await page.keyboard.press(key);
  }
  await waitForPaint(page);
  expect(await pointerRequests(page)).toBe(0);
});

test('on macOS Enter in a focused field asks to show the pointer once', async ({ page }) => {
  await loadViewportWindow(page, { stub: { platform: 'macos' } });
  await focusEmptyField(page);
  await page.keyboard.press('Enter');
  await expect.poll(() => pointerRequests(page)).toBe(1);
});

test('on Linux the same keys ask to show the pointer zero times', async ({ page }) => {
  await loadViewportWindow(page, { stub: { platform: 'linux' } });
  for (const key of MAC_KEY_SEQUENCES.flat()) {
    await page.keyboard.press(key);
  }
  await waitForPaint(page);
  expect(await pointerRequests(page)).toBe(0);
});

test('on macOS Alt+T still consumes the tool shortcut', async ({ page }) => {
  await loadViewportWindow(page, { stub: { platform: 'macos' } });
  await page.evaluate(() => {
    const state = window as unknown as { __shortcutConsumed?: boolean };
    state.__shortcutConsumed = false;
    window.addEventListener('keydown', (event) => {
      state.__shortcutConsumed = event.defaultPrevented;
    });
  });
  await page.keyboard.press('Alt+T');
  const consumed = await page.evaluate(
    () => (window as unknown as { __shortcutConsumed?: boolean }).__shortcutConsumed,
  );
  expect(consumed).toBe(true);
  await expect.poll(() => pointerRequests(page)).toBe(1);
});
