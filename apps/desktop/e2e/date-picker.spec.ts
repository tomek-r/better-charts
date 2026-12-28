import { expect, test, type Page } from '@playwright/test';
import {
  addDays,
  DAYS_PER_WEEK,
  monthWeeks,
  parseIsoDate,
  shiftMonth,
} from '../src/shared/ui/datePicker/calendarDates';
import { labelledField, readPickerValues } from './helpers/datePickerPage';
import { gotoHarness, type HarnessWindow } from './helpers/harnessPage';

/** The label the harness's field is named by. */
const FIELD_LABEL = 'Day';
/** The toggle's accessible name, which no `toggleLabel` overrides here. */
const TOGGLE_LABEL = 'Choose date';
/** The calendar's own accessible name. */
const CALENDAR_LABEL = 'Choose date';
/** The month arrows' accessible names. */
const NEXT_MONTH_LABEL = 'Next month';
/** The value almost every calendar test opens on, and the title of its month. */
const OPENED_ON_ISO = '2026-12-04';
const OPENED_ON_MONTH = { year: 2026, month: 12 };
const OPENED_ON_TITLE = 'December 2026';
/** A day of the same month, picked with the mouse. */
const PICKED_ISO = '2026-12-17';
/** Where the arrow keys walk to: one day on, then a week down, from OPENED_ON_ISO. */
const ARROWED_ISO = '2026-12-12';
/** The last day of January, which February cannot hold. */
const MONTH_END_ISO = '2026-01-31';
const CLAMPED_ISO = '2026-02-28';
const CLAMPED_MONTH_TITLE = 'February 2026';
const NEXT_MONTH_TITLE = 'January 2027';
/** Partial text typed a character at a time, and the value each keystroke has to report. */
const TYPED_TEXT = '2027-0';
const TYPED_PREFIXES = ['2', '20', '202', '2027', '2027-', '2027-0'];
/** A whole date filled in at once, as a form test would set it. */
const FILLED_TEXT = '2100-01-01';
/** A point far below the field and its calendar, to press as an outside click. */
const OUTSIDE_POINT = { x: 400, y: 400 };
/** The grid of December 2026 draws six weeks, from the Monday before its first day to ten days into 2027. */
const WEEKS_PER_GRID = 6;
const FIRST_GRID_ISO = '2026-11-30';
const LAST_GRID_ISO = '2027-01-10';
/** getUTCDay counts Sunday as 0. */
const MONDAY = 1;

/** The harness's field. */
function fieldOf(page: Page) {
  return labelledField(page, FIELD_LABEL);
}

/** The toggle that opens and closes the calendar. */
function toggleOf(page: Page) {
  return page.getByRole('button', { name: TOGGLE_LABEL });
}

/** The open calendar. */
function calendarOf(page: Page) {
  return page.getByRole('dialog', { name: CALENDAR_LABEL });
}

/** Loads the harness page and mounts a date picker holding `initial`. */
async function mountDatePicker(page: Page, initial: string): Promise<void> {
  await gotoHarness(page);
  await page.evaluate(async (value) => {
    const harness = await (window as unknown as HarnessWindow).__E2E_HARNESS__.datePicker();
    harness.mountDatePickerHarness(value);
  }, initial);
}

/** Opens the calendar and waits for the day it focuses, so later keys reach the grid and not the toggle. */
async function openCalendarOn(page: Page, focusedIso: string): Promise<void> {
  await toggleOf(page).click();
  await expect(calendarOf(page).getByRole('button', { name: focusedIso })).toBeFocused();
}

test('a month grid is six Monday-first weeks that reach into its neighbouring months', () => {
  const weeks = monthWeeks(OPENED_ON_MONTH);
  const lastWeek = weeks[weeks.length - 1];

  expect(weeks).toHaveLength(WEEKS_PER_GRID);
  expect(weeks[0]?.[0]?.iso).toBe(FIRST_GRID_ISO);
  expect(lastWeek).toHaveLength(DAYS_PER_WEEK);
  expect(lastWeek?.[DAYS_PER_WEEK - 1]?.iso).toBe(LAST_GRID_ISO);
  const weekdays = weeks.map((week) => new Date(`${week[0]?.iso}T00:00:00Z`).getUTCDay());
  expect(weekdays).toEqual(Array.from({ length: WEEKS_PER_GRID }, () => MONDAY));
});

test('date text parses only when it names a real calendar day', () => {
  expect(parseIsoDate('2026-02-30')).toBeNull();
  expect(parseIsoDate('2026-1-05')).toBeNull();
  expect(parseIsoDate('2024-02-29')).toEqual({ year: 2024, month: 2, day: 29 });
});

test('a day and a month shift across a year end', () => {
  expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
  expect(shiftMonth({ year: 2026, month: 1 }, -1)).toEqual({ year: 2025, month: 12 });
});

test('every keystroke reaches the owner as the raw text, and the field shows it', async ({ page }) => {
  await mountDatePicker(page, '');
  const field = fieldOf(page);

  await field.pressSequentially(TYPED_TEXT);

  await expect(field).toHaveValue(TYPED_TEXT);
  expect(await readPickerValues(page)).toEqual(TYPED_PREFIXES);

  await field.fill(FILLED_TEXT);

  await expect(field).toHaveValue(FILLED_TEXT);
  const values = await readPickerValues(page);
  expect(values[values.length - 1]).toBe(FILLED_TEXT);
});

test('the toggle opens the calendar on the value month, that day selected and focused', async ({ page }) => {
  await mountDatePicker(page, OPENED_ON_ISO);

  await toggleOf(page).click();

  const calendar = calendarOf(page);
  await expect(calendar.getByRole('heading', { name: OPENED_ON_TITLE })).toBeVisible();
  const selected = calendar.getByRole('gridcell', { name: OPENED_ON_ISO });
  await expect(selected).toHaveAttribute('aria-selected', 'true');
  await expect(selected.getByRole('button', { name: OPENED_ON_ISO })).toBeFocused();
});

test('choosing a day writes its ISO date, closes the calendar and focuses the toggle', async ({ page }) => {
  await mountDatePicker(page, OPENED_ON_ISO);
  await toggleOf(page).click();

  await calendarOf(page).getByRole('button', { name: PICKED_ISO }).click();

  await expect(fieldOf(page)).toHaveValue(PICKED_ISO);
  await expect(calendarOf(page)).toBeHidden();
  await expect(toggleOf(page)).toBeFocused();
  expect(await readPickerValues(page)).toEqual([PICKED_ISO]);
});

test('the next month button shows the following month', async ({ page }) => {
  await mountDatePicker(page, OPENED_ON_ISO);
  await toggleOf(page).click();

  await calendarOf(page).getByRole('button', { name: NEXT_MONTH_LABEL }).click();

  await expect(calendarOf(page).getByRole('heading', { name: NEXT_MONTH_TITLE })).toBeVisible();
});

test('the arrow keys move the focused day and Enter picks it', async ({ page }) => {
  await mountDatePicker(page, OPENED_ON_ISO);
  await openCalendarOn(page, OPENED_ON_ISO);

  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect(calendarOf(page).getByRole('button', { name: ARROWED_ISO })).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(fieldOf(page)).toHaveValue(ARROWED_ISO);
  await expect(calendarOf(page)).toBeHidden();
});

test('a page key keeps the day inside a shorter month', async ({ page }) => {
  await mountDatePicker(page, MONTH_END_ISO);
  await openCalendarOn(page, MONTH_END_ISO);

  await page.keyboard.press('PageDown');

  await expect(calendarOf(page).getByRole('heading', { name: CLAMPED_MONTH_TITLE })).toBeVisible();
  await expect(calendarOf(page).getByRole('button', { name: CLAMPED_ISO })).toBeFocused();
});

test('Escape closes the calendar and hands the focus back to the toggle', async ({ page }) => {
  await mountDatePicker(page, OPENED_ON_ISO);
  await openCalendarOn(page, OPENED_ON_ISO);

  await page.keyboard.press('Escape');

  await expect(calendarOf(page)).toBeHidden();
  await expect(toggleOf(page)).toBeFocused();
});

test('a press outside the calendar closes it', async ({ page }) => {
  await mountDatePicker(page, OPENED_ON_ISO);
  await toggleOf(page).click();
  await expect(calendarOf(page)).toBeVisible();

  await page.mouse.click(OUTSIDE_POINT.x, OUTSIDE_POINT.y);

  await expect(calendarOf(page)).toBeHidden();
});

test('an empty field opens the calendar on the current month', async ({ page }) => {
  const now = new Date();
  const currentTitle = now.toLocaleString('en-US', { month: 'long', year: 'numeric' });
  await mountDatePicker(page, '');

  await toggleOf(page).click();

  await expect(calendarOf(page).getByRole('heading', { name: currentTitle })).toBeVisible();
});
