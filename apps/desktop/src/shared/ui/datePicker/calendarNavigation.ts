import {
  addDays,
  DAYS_PER_WEEK,
  daysInMonth,
  formatIsoDate,
  monthOfIso,
  parseIsoDate,
  shiftMonth,
  todayIso,
  weekStartOf,
  type CalendarMonth,
} from './calendarDates';

/** The English names a picker titles its grid with, from January. */
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/** How many days the arrow keys move the focused day. */
const ARROW_STEPS: Readonly<Record<string, number>> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -DAYS_PER_WEEK,
  ArrowDown: DAYS_PER_WEEK,
};

/** The grid's title, e.g. "December 2026". */
export function monthTitle(month: CalendarMonth): string {
  return `${MONTH_NAMES[month.month - 1] ?? ''} ${month.year}`;
}

/** The day the grid focuses first: the value's own day when it names one, otherwise today. */
export function initialDayIso(value: string): string {
  return parseIsoDate(value) === null ? todayIso(new Date()) : value;
}

/** The same day of `month` that `iso` names, pulled back to the month's last day when that month is shorter. */
export function dayInMonth(month: CalendarMonth, iso: string): string {
  const parsed = parseIsoDate(iso);
  if (parsed === null) {
    return iso;
  }
  return formatIsoDate(month.year, month.month, Math.min(parsed.day, daysInMonth(month.year, month.month)));
}

/** The day a movement key moves the focus to, or null when the key moves nothing. */
export function movedIso(key: string, focusedIso: string): string | null {
  const step = ARROW_STEPS[key];
  if (step !== undefined) {
    return addDays(focusedIso, step);
  }
  if (key === 'Home') {
    return weekStartOf(focusedIso);
  }
  if (key === 'End') {
    return addDays(weekStartOf(focusedIso), DAYS_PER_WEEK - 1);
  }
  if (key === 'PageUp' || key === 'PageDown') {
    return dayInMonth(shiftMonth(monthOfIso(focusedIso), key === 'PageUp' ? -1 : 1), focusedIso);
  }
  return null;
}
