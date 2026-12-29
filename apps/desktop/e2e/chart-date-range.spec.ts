import { expect, test, type Locator, type Page } from '@playwright/test';
import { timeZoneButton } from './helpers/chartTimeZonePage';
import { expectNoErrors, gotoWithStub, stubInvocations } from './helpers/tauriStub';

/**
 * The chart footer's date range selector: the quick ranges at the left of the footer and the "Go to" dialog the
 * calendar beside them opens. A quick range frames the span it names under the timeframe that shows it well; the
 * dialog's own range frames what the user types and leaves the timeframe on screen as it is.
 */

/** The quick ranges every footer draws, left to right. */
const PRESET_LABELS = ['1D', '5D', '1M', '3M', '6M', 'YTD', '1Y', '5Y', 'All'];

/** What a date field of the dialog carries: a calendar day, no clock. */
const DATE_VALUE = /^\d{4}-\d{2}-\d{2}$/;

/** What a time field of the dialog carries: an hour and a minute of the chart's own wall clock. */
const TIME_VALUE = /^\d{2}:\d{2}$/;

/** The tabs of the dialog, in the order its tablist shows them: the Date tab is the one it opens on. */
const DATE_TAB = 'Date';
const CUSTOM_RANGE_TAB = 'Custom range';
const GO_TO_TAB_LABELS = [DATE_TAB, CUSTOM_RANGE_TAB];

/** The dialog hangs from one top edge to the pixel; the allowance covers sub-pixel rounding only. */
const TOP_EDGE_TOLERANCE_PX = 1;
/** The Custom range tab's extra row of fields changes the dialog's height by well over this many pixels. */
const MIN_HEIGHT_DELTA_PX = 10;

/** A day far past any bar of the stub, so a range starting there ends before it starts. */
const LATER_DAY = '2099-01-01';

/** The calendar the "From date" field opens, and the toggle that opens it. */
const CALENDAR_LABEL = 'Choose date';
const FROM_DATE_TOGGLE_LABEL = 'Choose from date';

/** An ISO date is `YYYY-MM-DD`, so its month ends at the seventh character and its day is two digits. */
const ISO_MONTH_END = 7;
const DAY_DIGITS = 2;
/** The days of a month the spec picks from, the second only when the field already names the first. */
const FIRST_DAY_OF_MONTH = 1;
const SECOND_DAY_OF_MONTH = 2;

/** The timeframes of the chart header, where the one on screen is the pressed button. */
const pressedTimeframe = (page: Page) => page.locator('.timeframe-favorites button[aria-pressed="true"]');

const presetsGroup = (page: Page) => page.locator('.chart-footer').getByRole('group', { name: 'Date range' });

const goToButton = (page: Page) => page.getByRole('button', { name: 'Go to date' });

/** The button of one quick range, inside the footer's group. */
function presetButton(page: Page, label: string) {
  return presetsGroup(page).getByRole('button', { name: label, exact: true });
}

/** The "Go to" dialog, once the calendar has opened it. */
const goToDialog = (page: Page) => page.getByRole('dialog', { name: 'Go to' });

/** One field of the dialog, by the label above it; a picker's toggle names a longer phrase, so it does not answer. */
function dialogField(dialog: Locator, label: string): Locator {
  return dialog.getByLabel(label, { exact: true });
}

/** The dialog's top edge and height as the browser lays it out: its tabs change the height, not the top edge. */
async function dialogBox(dialog: Locator): Promise<{ readonly top: number; readonly height: number }> {
  const box = await dialog.boundingBox();
  if (box === null) {
    throw new Error('the Go to dialog has no bounding box');
  }
  return { top: box.y, height: box.height };
}

/** The ISO date of `day` in the month `iso` names. */
function isoDateOn(iso: string, day: number): string {
  return `${iso.slice(0, ISO_MONTH_END)}-${String(day).padStart(DAY_DIGITS, '0')}`;
}

/** A day of the month `iso` names that `iso` does not already name, so picking it must change the field. */
function otherDayIn(iso: string): string {
  const day = iso === isoDateOn(iso, FIRST_DAY_OF_MONTH) ? SECOND_DAY_OF_MONTH : FIRST_DAY_OF_MONTH;
  return isoDateOn(iso, day);
}

/** Waits for the stub's ten bars to be drawn, so the footer under the chart is on screen. */
async function openChart(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => window.__chartTest?.data().length ?? 0)).toBe(10);
}

/** Starts the stub, waits for the bars and opens the "Go to" dialog the calendar button opens. */
async function openGoToDialog(
  page: Page,
): Promise<{ collected: { pageErrors: string[]; consoleErrors: string[] }; dialog: Locator }> {
  const collected = await gotoWithStub(page);
  await openChart(page);
  await goToButton(page).click();
  return { collected, dialog: goToDialog(page) };
}

/** The timeframes the session asked the bridge's history for, oldest request first. */
async function historyTimeframes(page: Page): Promise<string[]> {
  const invocations = await stubInvocations(page);
  const requested = invocations.filter((entry) => entry.cmd === 'request_history');
  return requested.map((entry) => String(entry.args.timeframe));
}

test('the footer offers every quick range and the calendar beside the time zone clock', async ({ page }) => {
  const collected = await gotoWithStub(page);
  await openChart(page);

  await expect(presetsGroup(page).getByRole('button')).toHaveText(PRESET_LABELS);
  await expect(goToButton(page)).toBeVisible();
  await expect(timeZoneButton(page)).toBeVisible();
  expectNoErrors(collected);
});

test('pressing 1Y asks the bridge for D1 history and marks the preset pressed', async ({ page }) => {
  const collected = await gotoWithStub(page);
  await openChart(page);

  await presetButton(page, '1Y').click();

  await expect(presetButton(page, '1Y')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => historyTimeframes(page)).toContain('D1');
  expectNoErrors(collected);
});

test('the Go to dialog opens on the Date tab, prefilled with the range on screen', async ({ page }) => {
  const { collected, dialog } = await openGoToDialog(page);

  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('tab')).toHaveText(GO_TO_TAB_LABELS);
  await expect(dialog.getByRole('tab', { name: DATE_TAB })).toHaveAttribute('aria-selected', 'true');
  await expect(dialogField(dialog, 'Target date')).toHaveValue(DATE_VALUE);
  await expect(dialogField(dialog, 'Target time')).toHaveValue(TIME_VALUE);
  await expect(dialog.getByText('Times in Exchange (UTC+3)')).toBeVisible();
  expectNoErrors(collected);
});

test('switching between the Date and Custom range tabs keeps the dialog top edge fixed', async ({ page }) => {
  const { collected, dialog } = await openGoToDialog(page);
  await expect(dialogField(dialog, 'Target date')).toBeVisible();
  await dialog.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
  const dateBox = await dialogBox(dialog);

  await dialog.getByRole('tab', { name: CUSTOM_RANGE_TAB }).click();
  await expect(dialogField(dialog, 'From date')).toBeVisible();
  const rangeBox = await dialogBox(dialog);
  expect(rangeBox.height).toBeGreaterThan(dateBox.height + MIN_HEIGHT_DELTA_PX);
  expect(Math.abs(rangeBox.top - dateBox.top)).toBeLessThanOrEqual(TOP_EDGE_TOLERANCE_PX);

  await dialog.getByRole('tab', { name: DATE_TAB }).click();
  await expect(dialogField(dialog, 'Target date')).toBeVisible();
  const backBox = await dialogBox(dialog);
  expect(backBox.height).toBeLessThan(rangeBox.height - MIN_HEIGHT_DELTA_PX);
  expect(Math.abs(backBox.top - dateBox.top)).toBeLessThanOrEqual(TOP_EDGE_TOLERANCE_PX);

  expectNoErrors(collected);
});

test('a custom range whose end precedes its start is refused and leaves the dialog open', async ({ page }) => {
  const { collected, dialog } = await openGoToDialog(page);
  await dialog.getByRole('tab', { name: CUSTOM_RANGE_TAB }).click();

  await dialogField(dialog, 'From date').fill(LATER_DAY);
  await dialog.getByRole('button', { name: 'Go to', exact: true }).click();

  await expect(dialog.getByRole('alert')).toHaveText('End date must be on or after start date.');
  await expect(dialog).toBeVisible();
  expectNoErrors(collected);
});

test('a custom range is framed as it is, keeps the timeframe and closes the dialog', async ({ page }) => {
  const { collected, dialog } = await openGoToDialog(page);
  await dialog.getByRole('tab', { name: CUSTOM_RANGE_TAB }).click();
  await expect(dialogField(dialog, 'From date')).toHaveValue(DATE_VALUE);
  await expect(dialogField(dialog, 'From time')).toHaveValue(TIME_VALUE);
  await expect(dialogField(dialog, 'To date')).toHaveValue(DATE_VALUE);
  await expect(dialogField(dialog, 'To time')).toHaveValue(TIME_VALUE);
  await expect(pressedTimeframe(page)).toHaveText('5m');
  const requestedBefore = await historyTimeframes(page);

  await dialog.getByRole('button', { name: 'Go to', exact: true }).click();

  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await historyTimeframes(page)).toEqual(requestedBefore);
  await expect(pressedTimeframe(page)).toHaveText('5m');
  expectNoErrors(collected);
});

test('the From date field picks a day from its calendar, whose Escape leaves the dialog open', async ({ page }) => {
  const { collected, dialog } = await openGoToDialog(page);
  await dialog.getByRole('tab', { name: CUSTOM_RANGE_TAB }).click();
  const fromDate = dialogField(dialog, 'From date');
  const fromToggle = dialog.getByRole('button', { name: FROM_DATE_TOGGLE_LABEL });
  const calendar = page.getByRole('dialog', { name: CALENDAR_LABEL });

  await fromToggle.click();
  await expect(calendar).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(calendar).toBeHidden();
  await expect(dialog).toBeVisible();

  const pickedIso = otherDayIn(await fromDate.inputValue());
  await fromToggle.click();
  await calendar.getByRole('button', { name: pickedIso }).click();

  await expect(fromDate).toHaveValue(pickedIso);
  expectNoErrors(collected);
});
