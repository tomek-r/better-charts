import { MS_PER_MINUTE, MS_PER_SECOND, MONTHS_PER_YEAR, SECONDS_PER_DAY } from '../../../shared/time/units';
import type { ShownRange } from '../engine/viewport/syncedView';
import { EXCHANGE_TIME_ZONE, UTC_TIME_ZONE, formatUtcOffset, utcOffsetMinutes } from '../timeZone/chartTimeZones';

/** The quick ranges of the chart footer, as the footer names them. */
export type DateRangePresetId = '1D' | '5D' | '1M' | '3M' | '6M' | 'YTD' | '1Y' | '5Y' | 'All';

/** One quick range: the span it frames and the timeframe that shows that span at a readable bar width. */
export interface DateRangePreset {
  readonly id: DateRangePresetId;
  readonly label: string;
  readonly title: string;
  readonly timeframe: string;
}

/** The quick ranges, left to right, shortest span first. */
export const DATE_RANGE_PRESETS: readonly DateRangePreset[] = [
  { id: '1D', label: '1D', title: '1 day', timeframe: 'M1' },
  { id: '5D', label: '5D', title: '5 days', timeframe: 'M5' },
  { id: '1M', label: '1M', title: '1 month', timeframe: 'M30' },
  { id: '3M', label: '3M', title: '3 months', timeframe: 'H1' },
  { id: '6M', label: '6M', title: '6 months', timeframe: 'H4' },
  { id: 'YTD', label: 'YTD', title: 'Year to date', timeframe: 'D1' },
  { id: '1Y', label: '1Y', title: '1 year', timeframe: 'D1' },
  { id: '5Y', label: '5Y', title: '5 years', timeframe: 'W1' },
  { id: 'All', label: 'All', title: 'All available history', timeframe: 'W1' },
];

/** A date and a time of day, as the dialog's `<input type="date">` and `<input type="time">` write them. */
export interface DateTimeInputs {
  readonly date: string;
  readonly time: string;
}

/** What a custom range's two fields say: the range to frame, or the sentence telling the user what is wrong. */
export type CustomRangeCheck =
  { readonly ok: true; readonly range: ShownRange } | { readonly ok: false; readonly error: string };

/** A clock reading of one day, in whole hours, minutes and seconds. */
interface ClockTime {
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

/** The first and the last second of a day, which an empty time field of a range reads. */
const START_OF_DAY: ClockTime = { hour: 0, minute: 0, second: 0 };
const END_OF_DAY: ClockTime = { hour: 23, minute: 59, second: 59 };

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^(\d{1,2}):(\d{2})$/;

const MISSING_START = 'Enter a valid start date.';
const MISSING_END = 'Enter a valid end date.';
const REVERSED_RANGE = 'End date must be on or after start date.';

/** The timeframe a preset frames its range on: its own while the bridge offers it, else the one shown already. */
export function presetTargetTimeframe(
  preset: DateRangePreset,
  supportedTimeframes: readonly string[],
  currentTimeframe: string | undefined,
): string | undefined {
  return supportedTimeframes.includes(preset.timeframe) ? preset.timeframe : currentTimeframe;
}

/** The range a preset spans, ending at the bar the anchor names. */
export function computePresetRange(presetId: DateRangePresetId, anchorSeconds: number): ShownRange {
  const toSeconds = Math.floor(anchorSeconds);
  return { fromSeconds: presetFromSeconds(presetId, toSeconds), toSeconds };
}

/** Where a preset's range begins, given the second it ends at. */
function presetFromSeconds(presetId: DateRangePresetId, toSeconds: number): number {
  switch (presetId) {
    case '1D':
      return toSeconds - SECONDS_PER_DAY;
    case '5D':
      return toSeconds - 5 * SECONDS_PER_DAY;
    case '1M':
      return shiftUtcMonths(toSeconds, 1);
    case '3M':
      return shiftUtcMonths(toSeconds, 3);
    case '6M':
      return shiftUtcMonths(toSeconds, 6);
    case 'YTD':
      return startOfUtcYear(toSeconds);
    case '1Y':
      return shiftUtcMonths(toSeconds, MONTHS_PER_YEAR);
    case '5Y':
      return shiftUtcMonths(toSeconds, 5 * MONTHS_PER_YEAR);
    case 'All':
      return 0;
  }
}

/** Days in a UTC month, `monthIndex` counting January from zero. */
function daysInUtcMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

/** The same wall clock `months` back, its day clamped to the last day of the month it lands in. */
function shiftUtcMonths(seconds: number, months: number): number {
  const at = new Date(seconds * MS_PER_SECOND);
  const monthTotal = at.getUTCFullYear() * MONTHS_PER_YEAR + at.getUTCMonth() - months;
  const year = Math.floor(monthTotal / MONTHS_PER_YEAR);
  const month = monthTotal - year * MONTHS_PER_YEAR;
  const day = Math.min(at.getUTCDate(), daysInUtcMonth(year, month));
  return Date.UTC(year, month, day, at.getUTCHours(), at.getUTCMinutes(), at.getUTCSeconds()) / MS_PER_SECOND;
}

/** Midnight UTC on the first of January of the year a second falls in. */
function startOfUtcYear(seconds: number): number {
  return Date.UTC(new Date(seconds * MS_PER_SECOND).getUTCFullYear(), 0, 1) / MS_PER_SECOND;
}

/** The fields a wall clock reading is written from. */
type ClockField = 'year' | 'month' | 'day' | 'hour' | 'minute';

const clockFormatters = new Map<string, Intl.DateTimeFormat>();

/** One formatter per zone: the dialog formats a handful of instants per open and never re-learns a zone. */
function clockFormatter(zone: string): Intl.DateTimeFormat {
  const cached = clockFormatters.get(zone);
  if (cached !== undefined) {
    return cached;
  }
  const created = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  clockFormatters.set(zone, created);
  return created;
}

/** The wall clock a zone reads at an instant, each field as its two digits are written into the inputs. */
function clockReading(zone: string, atMs: number): Readonly<Record<ClockField, string>> {
  const parts = clockFormatter(zone).formatToParts(new Date(atMs));
  const partValue = (name: ClockField) => parts.find((part) => part.type === name)?.value ?? '';
  return {
    year: partValue('year'),
    month: partValue('month'),
    day: partValue('day'),
    hour: partValue('hour'),
    minute: partValue('minute'),
  };
}

/**
 * The zone whose wall clock the chart draws and the instant that clock reads `barSeconds` at: the broker's own
 * wall clock, already the bar's time, until a zone and the broker's offset are both known.
 */
function wallClockSource(
  barSeconds: number,
  zone: string,
  brokerUtcOffsetMinutes: number | null,
): { readonly zone: string; readonly atMs: number } {
  if (zone === EXCHANGE_TIME_ZONE || brokerUtcOffsetMinutes === null) {
    return { zone: UTC_TIME_ZONE, atMs: barSeconds * MS_PER_SECOND };
  }
  return { zone, atMs: barSeconds * MS_PER_SECOND - brokerUtcOffsetMinutes * MS_PER_MINUTE };
}

/** A bar's time written as the date and the clock of the chart's own zone. */
export function formatDateTimeInputsInZone(
  barSeconds: number,
  zone: string,
  brokerUtcOffsetMinutes: number | null,
): DateTimeInputs {
  const { zone: clockZone, atMs } = wallClockSource(barSeconds, zone, brokerUtcOffsetMinutes);
  const reading = clockReading(clockZone, atMs);
  return { date: `${reading.year}-${reading.month}-${reading.day}`, time: `${reading.hour}:${reading.minute}` };
}

/** A written date's own numbers. */
interface CalendarDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

/** A written date, or null while it names no day the calendar has. */
function parseCalendarDate(text: string): CalendarDate | null {
  const match = DATE_PATTERN.exec(text.trim());
  if (match === null) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  // A day the month does not have rolls over into the next one, so only a round trip names a real day.
  const roundTrip = new Date(Date.UTC(year, month - 1, day));
  const sameDay = roundTrip.getUTCMonth() === month - 1 && roundTrip.getUTCDate() === day;
  return roundTrip.getUTCFullYear() === year && sameDay ? { year, month, day } : null;
}

/** A written clock reading; an empty field reads the start or the very end of the day. */
function parseClockTime(text: string, defaultEndOfDay: boolean): ClockTime | null {
  const trimmed = text.trim();
  if (trimmed === '') {
    return defaultEndOfDay ? END_OF_DAY : START_OF_DAY;
  }
  const match = TIME_PATTERN.exec(trimmed);
  if (match === null) {
    return null;
  }
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour > 23 || minute > 59 ? null : { hour, minute, second: 0 };
}

/** The real instant whose wall clock in `zone` reads `wallMs`, in two passes so a DST change lands right. */
function zonedWallClockToInstantMs(zone: string, wallMs: number): number {
  const firstGuessMs = wallMs - utcOffsetMinutes(zone, wallMs) * MS_PER_MINUTE;
  return wallMs - utcOffsetMinutes(zone, firstGuessMs) * MS_PER_MINUTE;
}

/**
 * A date and a time of the chart's own zone, as the bar time that names them; null when either names nothing.
 * An empty time is the start of the day, or its last second for the end of a range.
 */
export function parseWallDateTimeToBarSeconds(
  dateText: string,
  timeText: string,
  zone: string,
  brokerUtcOffsetMinutes: number | null,
  defaultEndOfDay: boolean,
): number | null {
  const date = parseCalendarDate(dateText);
  const time = parseClockTime(timeText, defaultEndOfDay);
  if (date === null || time === null) {
    return null;
  }
  const wallMs = Date.UTC(date.year, date.month - 1, date.day, time.hour, time.minute, time.second);
  if (zone === EXCHANGE_TIME_ZONE || brokerUtcOffsetMinutes === null) {
    return Math.floor(wallMs / MS_PER_SECOND);
  }
  const instantMs = zonedWallClockToInstantMs(zone, wallMs);
  return Math.floor((instantMs + brokerUtcOffsetMinutes * MS_PER_MINUTE) / MS_PER_SECOND);
}

/** Whether the two fields name a range, and the sentence the dialog shows while they do not. */
export function validateCustomRange(fromSeconds: number | null, toSeconds: number | null): CustomRangeCheck {
  if (fromSeconds === null) {
    return { ok: false, error: MISSING_START };
  }
  if (toSeconds === null) {
    return { ok: false, error: MISSING_END };
  }
  if (fromSeconds > toSeconds) {
    return { ok: false, error: REVERSED_RANGE };
  }
  return { ok: true, range: { fromSeconds, toSeconds } };
}

/** The zone the dialog's fields are written in, named the way the footer names it. */
export function timeZoneSummaryLabel(zone: string, brokerUtcOffsetMinutes: number | null): string {
  // UTC and the cities already spell their own name; only the exchange is named after the broker's offset.
  if (zone !== EXCHANGE_TIME_ZONE) {
    return zone;
  }
  if (brokerUtcOffsetMinutes === null) {
    return 'Exchange';
  }
  return `Exchange (${formatUtcOffset(brokerUtcOffsetMinutes)})`;
}
