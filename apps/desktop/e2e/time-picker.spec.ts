import { expect, test, type Page } from '@playwright/test';
import { joinDateTime, parseTimeOfDay, splitDateTime, timeSlots } from '../src/shared/ui/datePicker/timeOfDay';
import { labelledField, readPickerValues } from './helpers/datePickerPage';
import { gotoHarness, type HarnessWindow } from './helpers/harnessPage';

/** The label the harness's lone time field is named by. */
const TIME_FIELD_LABEL = 'Time';
/** The toggle's accessible name, which no `toggleLabel` overrides here. */
const TIME_TOGGLE_LABEL = 'Choose time';
/** The date toggle's accessible name, and the name of the calendar it opens. */
const DATE_TOGGLE_LABEL = 'Choose date';
/** The names a date-and-time pair's fields carry, which its `ariaLabel` widens with "date" and "time". */
const PAIR_DATE_LABEL = 'Start date';
const PAIR_TIME_LABEL = 'Start time';
/** A half-hour step covers the day's 48 slots, from midnight to the last half hour. */
const SLOT_MINUTES = 30;
const SLOT_COUNT = 48;
const FIRST_SLOT = '00:00';
const LAST_SLOT = '23:30';
/** Time typed a character at a time into the lone field, and the value each keystroke has to report. */
const TYPED_TIME = '07:45';
const TYPED_TIME_PREFIXES = ['0', '07', '07:', '07:4', '07:45'];
/** The time the opened list shows selected, and the slot clicked from it. */
const OPENED_ON_TIME = '09:30';
const CHOSEN_TIME = '10:00';
/** A whole date-and-time value, its parts, and the day picked in its calendar. */
const OPENED_ON_DATE_TIME = '2026-12-04T09:30';
const OPENED_ON_DATE = '2026-12-04';
const PICKED_DATE = '2026-12-17';
/** The time typed into the pair's time field. */
const PAIR_TYPED_TIME = '11:15';

/** The harness page's mount functions this spec drives. */
type MountName = 'mountTimePickerHarness' | 'mountDateTimePickerHarness';

/** The harness's lone time field. */
function timeFieldOf(page: Page) {
  return labelledField(page, TIME_FIELD_LABEL);
}

/** The time field's toggle. */
function timeToggleOf(page: Page) {
  return page.getByRole('button', { name: TIME_TOGGLE_LABEL });
}

/** The open time list. */
function timeListOf(page: Page) {
  return page.getByRole('listbox', { name: TIME_TOGGLE_LABEL });
}

/** Loads the harness page and mounts a picker holding `initial`, through the harness's `mount` function. */
async function mountPicker(page: Page, mount: MountName, initial: string): Promise<void> {
  await gotoHarness(page);
  await page.evaluate(
    async ({ mount: name, initial: value }) => {
      const harness = await (window as unknown as HarnessWindow).__E2E_HARNESS__.datePicker();
      harness[name](value);
    },
    { mount, initial },
  );
}

test('time text parses only as two digits of hours and minutes on a 24-hour clock', () => {
  expect(parseTimeOfDay('24:00')).toBeNull();
  expect(parseTimeOfDay('9:30')).toBeNull();
  expect(parseTimeOfDay('09:60')).toBeNull();
  expect(parseTimeOfDay('23:59')).toEqual({ hours: 23, minutes: 59 });
});

test('a half-hour step offers every slot of the day, midnight first and the last half hour last', () => {
  const slots = timeSlots(SLOT_MINUTES);

  expect(slots).toHaveLength(SLOT_COUNT);
  expect(slots[0]).toBe(FIRST_SLOT);
  expect(slots[slots.length - 1]).toBe(LAST_SLOT);
});

test('a date-and-time value splits at its T and joins back, empty only when both parts are', () => {
  expect(splitDateTime(OPENED_ON_DATE_TIME)).toEqual({ date: OPENED_ON_DATE, time: OPENED_ON_TIME });
  expect(splitDateTime(OPENED_ON_DATE)).toEqual({ date: OPENED_ON_DATE, time: '' });
  expect(joinDateTime(OPENED_ON_DATE, OPENED_ON_TIME)).toBe(OPENED_ON_DATE_TIME);
  expect(joinDateTime('', '')).toBe('');
});

test('every keystroke reaches the owner as the raw time text, and the field shows it', async ({ page }) => {
  await mountPicker(page, 'mountTimePickerHarness', '');
  const field = timeFieldOf(page);

  await field.pressSequentially(TYPED_TIME);

  await expect(field).toHaveValue(TYPED_TIME);
  expect(await readPickerValues(page)).toEqual(TYPED_TIME_PREFIXES);
});

test('the toggle opens the half-hour list on the time the field holds', async ({ page }) => {
  await mountPicker(page, 'mountTimePickerHarness', OPENED_ON_TIME);

  await timeToggleOf(page).click();

  const selected = timeListOf(page).getByRole('option', { name: OPENED_ON_TIME });
  await expect(selected).toHaveAttribute('aria-selected', 'true');
});

test('Alt+ArrowDown in the field opens the list without typing anything', async ({ page }) => {
  await mountPicker(page, 'mountTimePickerHarness', OPENED_ON_TIME);

  await timeFieldOf(page).press('Alt+ArrowDown');

  await expect(timeListOf(page)).toBeVisible();
});

test('choosing a time writes it, closes the list and focuses the toggle', async ({ page }) => {
  await mountPicker(page, 'mountTimePickerHarness', OPENED_ON_TIME);
  await timeToggleOf(page).click();

  await timeListOf(page).getByRole('option', { name: CHOSEN_TIME }).click();

  await expect(timeFieldOf(page)).toHaveValue(CHOSEN_TIME);
  await expect(timeListOf(page)).toBeHidden();
  await expect(timeToggleOf(page)).toBeFocused();
  expect(await readPickerValues(page)).toEqual([CHOSEN_TIME]);
});

test('picking the day of a date-and-time pair keeps its time', async ({ page }) => {
  await mountPicker(page, 'mountDateTimePickerHarness', OPENED_ON_DATE_TIME);

  await page.getByRole('button', { name: DATE_TOGGLE_LABEL }).click();
  await page.getByRole('dialog', { name: DATE_TOGGLE_LABEL }).getByRole('button', { name: PICKED_DATE }).click();

  await expect(page.getByLabel(PAIR_DATE_LABEL)).toHaveValue(PICKED_DATE);
  await expect(page.getByLabel(PAIR_TIME_LABEL)).toHaveValue(OPENED_ON_TIME);
  expect(await readPickerValues(page)).toEqual([`${PICKED_DATE}T${OPENED_ON_TIME}`]);
});

test('typing the time of a date-and-time pair keeps its date', async ({ page }) => {
  await mountPicker(page, 'mountDateTimePickerHarness', OPENED_ON_DATE_TIME);

  await page.getByLabel(PAIR_TIME_LABEL).fill(PAIR_TYPED_TIME);

  await expect(page.getByLabel(PAIR_TIME_LABEL)).toHaveValue(PAIR_TYPED_TIME);
  await expect(page.getByLabel(PAIR_DATE_LABEL)).toHaveValue(OPENED_ON_DATE);
  expect(await readPickerValues(page)).toEqual([`${OPENED_ON_DATE}T${PAIR_TYPED_TIME}`]);
});
