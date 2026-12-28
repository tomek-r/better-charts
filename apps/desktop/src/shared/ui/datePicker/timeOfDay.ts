/** A time of day on the 24-hour clock: whole hours from 0, whole minutes from 0. */
export interface TimeOfDay {
  readonly hours: number;
  readonly minutes: number;
}

/** The date and time parts of a date-and-time text, split at the `T` that separates them. */
export interface DateTimeParts {
  readonly date: string;
  readonly time: string;
}

/** The text of a time is `HH:MM`: two digits of hours, a colon, two digits of minutes. */
const TIME_OF_DAY_SHAPE = /^\d{2}:\d{2}$/;
const HOURS_IN_DAY = 24;
const MINUTES_IN_HOUR = 60;
const MINUTES_PER_DAY = HOURS_IN_DAY * MINUTES_IN_HOUR;
/** Field widths of the `HH:MM` text, whose minutes start past the hours field and its colon. */
const FIELD_DIGITS = 2;
const MINUTES_START = FIELD_DIGITS + 1;
const DATE_TIME_SEPARATOR = 'T';

/** One field of a `HH:MM` text, zero-padded to the two digits a clock shows. */
function padField(field: number): string {
  return String(field).padStart(FIELD_DIGITS, '0');
}

/** The hours and minutes a `HH:MM` text names, or null when its shape or either field is no time of day. */
export function parseTimeOfDay(text: string): TimeOfDay | null {
  if (!TIME_OF_DAY_SHAPE.test(text)) {
    return null;
  }
  const hours = Number(text.slice(0, FIELD_DIGITS));
  const minutes = Number(text.slice(MINUTES_START));
  if (hours >= HOURS_IN_DAY || minutes >= MINUTES_IN_HOUR) {
    return null;
  }
  return { hours, minutes };
}

/** The `HH:MM` text of a time of day. */
export function formatTimeOfDay(hours: number, minutes: number): string {
  return `${padField(hours)}:${padField(minutes)}`;
}

/** The `HH:MM` texts a day holds at every `stepMinutes`, from midnight up to the last whole step before it. */
export function timeSlots(stepMinutes: number): string[] {
  const slots: string[] = [];
  for (let minutes = 0; minutes < MINUTES_PER_DAY; minutes += stepMinutes) {
    slots.push(formatTimeOfDay(Math.floor(minutes / MINUTES_IN_HOUR), minutes % MINUTES_IN_HOUR));
  }
  return slots;
}

/** The date and time parts of a date-and-time text; text with no `T` is all date. */
export function splitDateTime(text: string): DateTimeParts {
  const separator = text.indexOf(DATE_TIME_SEPARATOR);
  if (separator < 0) {
    return { date: text, time: '' };
  }
  return { date: text.slice(0, separator), time: text.slice(separator + 1) };
}

/** The date-and-time text of two parts, which is empty only when both are. */
export function joinDateTime(date: string, time: string): string {
  if (date === '' && time === '') {
    return '';
  }
  return `${date}${DATE_TIME_SEPARATOR}${time}`;
}
