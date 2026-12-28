/** A day cell of a month grid: the ISO date it names, its day number, and whether the shown month owns it. */
export interface CalendarDay {
  readonly iso: string;
  readonly day: number;
  readonly inMonth: boolean;
}

/** A month of the calendar; the month number counts from 1 for January. */
export interface CalendarMonth {
  readonly year: number;
  readonly month: number;
}

/** Days in a week. The grids start their weeks on Monday. */
export const DAYS_PER_WEEK = 7;

/** Weeks a month grid always draws, so its height never jumps from month to month. */
const WEEKS_PER_MONTH = 6;
const MONTHS_PER_YEAR = 12;
/** Field widths of the ISO date text, whose shape is `YYYY-MM-DD`. */
const YEAR_DIGITS = 4;
const FIELD_DIGITS = 2;
const YEAR_END = YEAR_DIGITS;
const MONTH_START = YEAR_END + 1;
const MONTH_END = MONTH_START + FIELD_DIGITS;
const DAY_START = MONTH_END + 1;
const ISO_DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

/** Midnight UTC of a calendar day, built field by field so no local time zone ever shifts it. */
function utcMidnight(year: number, month: number, day: number): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  return date.getTime();
}

/** The days a month of a year has: day 0 of the next month is this month's last day. */
export function daysInMonth(year: number, month: number): number {
  return new Date(utcMidnight(year, month + 1, 0)).getUTCDate();
}

/** The year, month and day ISO text names, or null when its shape is not `YYYY-MM-DD` or its day is no real day. */
export function parseIsoDate(text: string): (CalendarMonth & { day: number }) | null {
  if (!ISO_DATE_SHAPE.test(text)) {
    return null;
  }
  const year = Number(text.slice(0, YEAR_END));
  const month = Number(text.slice(MONTH_START, MONTH_END));
  const day = Number(text.slice(DAY_START));
  if (month < 1 || month > MONTHS_PER_YEAR || day < 1 || day > daysInMonth(year, month)) {
    return null;
  }
  return { year, month, day };
}

/** The ISO text of a calendar day, zero-padded to `YYYY-MM-DD`. */
export function formatIsoDate(year: number, month: number, day: number): string {
  return [
    String(year).padStart(YEAR_DIGITS, '0'),
    String(month).padStart(FIELD_DIGITS, '0'),
    String(day).padStart(FIELD_DIGITS, '0'),
  ].join('-');
}

/**
 * The year and month an ISO date text names, whether or not its day exists: `2026-02-30` names February. Callers
 * hold text that has the ISO shape, so the slices always carry numbers.
 */
export function monthOfIso(iso: string): CalendarMonth {
  return { year: Number(iso.slice(0, YEAR_END)), month: Number(iso.slice(MONTH_START, MONTH_END)) };
}

/** The day number an ISO date text names. */
function dayOfIso(iso: string): number {
  return Number(iso.slice(DAY_START));
}

/** The ISO date `days` after `iso`, counting backwards when `days` is negative. Text that is no date stands still. */
export function addDays(iso: string, days: number): string {
  const parsed = parseIsoDate(iso);
  if (parsed === null) {
    return iso;
  }
  const moved = new Date(utcMidnight(parsed.year, parsed.month, parsed.day + days));
  return formatIsoDate(moved.getUTCFullYear(), moved.getUTCMonth() + 1, moved.getUTCDate());
}

/** The month `by` months after `month`, counting backwards for a negative `by`. */
export function shiftMonth(month: CalendarMonth, by: number): CalendarMonth {
  const counted = month.year * MONTHS_PER_YEAR + (month.month - 1) + by;
  const year = Math.floor(counted / MONTHS_PER_YEAR);
  return { year, month: counted - year * MONTHS_PER_YEAR + 1 };
}

/** The Monday that starts the week an ISO date falls in. Text that is no date stands still. */
export function weekStartOf(iso: string): string {
  const parsed = parseIsoDate(iso);
  if (parsed === null) {
    return iso;
  }
  const weekday = new Date(utcMidnight(parsed.year, parsed.month, parsed.day)).getUTCDay();
  // getUTCDay counts Sunday as 0, so a day sits (weekday + 6) % 7 days after the Monday that starts its week.
  return addDays(iso, -((weekday + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK));
}

/**
 * The six Monday-first weeks of the grid that shows `month`: the days before its first and after its last belong to
 * the neighbouring months, which `inMonth` tells apart.
 */
export function monthWeeks(month: CalendarMonth): CalendarDay[][] {
  const weeks: CalendarDay[][] = [];
  let cursor = weekStartOf(formatIsoDate(month.year, month.month, 1));
  for (let week = 0; week < WEEKS_PER_MONTH; week += 1) {
    const days: CalendarDay[] = [];
    for (let weekday = 0; weekday < DAYS_PER_WEEK; weekday += 1) {
      const named = monthOfIso(cursor);
      days.push({
        iso: cursor,
        day: dayOfIso(cursor),
        inMonth: named.year === month.year && named.month === month.month,
      });
      cursor = addDays(cursor, 1);
    }
    weeks.push(days);
  }
  return weeks;
}

/** Today as the local calendar day, which is the day the user reads on their own clock. */
export function todayIso(now: Date): string {
  return formatIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}
