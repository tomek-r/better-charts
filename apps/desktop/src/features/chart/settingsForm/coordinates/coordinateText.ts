import { formatPointPrice, parsePointPrice, type ChartDrawingPoint } from '../../engine/drawings/drawingRecord';
import type { ChartDrawingAnchor } from '../../engine/drawings/toolDrawings';
import { fractionalSlotOf, slotToTimeMs } from '../../engine/bars/barSlotTime';
import type { TimeModel } from '../../engine/bars/timeModel';
import { MS_PER_MINUTE, nearestMinuteMs } from '../../../../shared/time/minutes';

/**
 * The text of one anchor as the Coordinates tab edits it. Times are UTC, the zone of the chart's time
 * axis; a field the anchor kind does not carry stays empty. A tool that names its times on the bars
 * edits a whole bar slot instead of a date and a time of day, and leaves those two empty.
 */
export interface CoordinateRowText {
  /** `YYYY-MM-DD`, the value of a date input. */
  readonly date: string;
  /** `HH:MM`, the value of a time input with a one-minute step: MT5's lowest timeframe is M1. */
  readonly time: string;
  /** Decimal price text, kept as the user wrote it so a stored price is never re-rounded. */
  readonly price: string;
  /** The whole slot of the loaded bars, in bar mode only; omitted while the tool edits a clock. */
  readonly bar?: string;
}

export type CoordinateFieldName = 'date' | 'time' | 'price' | 'bar';

/** How a tool's anchors name their time: a UTC date and time of day, or the slot of the loaded bars. */
export type TimeCoordinateMode = 'dateTime' | 'bar';

const DATE_TEXT = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_TEXT = /^(\d{2}):(\d{2})(?::(\d{2}))?$/;
/** A bar slot is a whole number of bars from the oldest loaded one, so its text holds no fraction. */
const BAR_TEXT = /^-?\d+$/;
const DATE_CHARS = 10;
const TIME_CHARS_START = 11;
const TIME_CHARS_END = 16;
const MS_PER_SECOND = 1000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const HOURS_PER_DAY = 24;
const MINUTES_PER_HOUR = 60;
const SECONDS_PER_MINUTE = 60;

/** The row of an anchor that holds nothing yet. */
const EMPTY_ROW: CoordinateRowText = { date: '', time: '', price: '' };

/** The fields one anchor kind asks the user for, which is also the set of fields that can be invalid. */
export function anchorFieldNames(
  anchor: ChartDrawingAnchor,
  timeCoordinate?: TimeCoordinateMode,
): readonly CoordinateFieldName[] {
  if (timeCoordinate === 'bar') {
    if (anchor === 'price') {
      return ['price'];
    }
    return anchor === 'time' ? ['bar'] : ['price', 'bar'];
  }
  const names: CoordinateFieldName[] = [];
  if (anchor !== 'price') {
    names.push('date', 'time');
  }
  if (anchor !== 'time') {
    names.push('price');
  }
  return names;
}

/** The epoch milliseconds of 00:00 UTC on the date, or undefined when the text is not a real calendar day. */
function utcDayStartMs(date: string): number | undefined {
  const match = DATE_TEXT.exec(date);
  if (match === null) {
    return undefined;
  }
  const dayStartMs = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  // A rolled-over day (02-30) or a two-digit year the Date API maps to 19xx reads back differently.
  return new Date(dayStartMs).toISOString().slice(0, DATE_CHARS) === date ? dayStartMs : undefined;
}

/**
 * The milliseconds since midnight the clock text names, on a whole minute, or undefined when it is not a time
 * of day. A typed `HH:MM:SS` is still read (pasted text, an older habit) and rounded to the nearest minute
 * instead of rejected.
 */
function timeOfDayMs(time: string): number | undefined {
  const match = TIME_TEXT.exec(time);
  if (match === null) {
    return undefined;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3] ?? 0);
  if (hours >= HOURS_PER_DAY || minutes >= MINUTES_PER_HOUR || seconds >= SECONDS_PER_MINUTE) {
    return undefined;
  }
  return nearestMinuteMs(hours * MS_PER_HOUR + minutes * MS_PER_MINUTE + seconds * MS_PER_SECOND);
}

/** The instant the row's date and time name, or undefined while either is invalid. */
function rowTimeMs({ date, time }: CoordinateRowText): number | undefined {
  const dayStartMs = utcDayStartMs(date);
  const sinceMidnightMs = timeOfDayMs(time);
  return dayStartMs === undefined || sinceMidnightMs === undefined ? undefined : dayStartMs + sinceMidnightMs;
}

/**
 * The text of one stored anchor; a missing time or price leaves its fields empty. A bar-anchored tool
 * names the time as a bar slot instead, so its rows carry no date and no time of day. A price is shown
 * on the digits the chart itself shows prices with, when the time model names them.
 */
export function pointToRowText(
  { timeMs, price }: ChartDrawingPoint,
  timeCoordinate?: TimeCoordinateMode,
  timeModel?: TimeModel,
): CoordinateRowText {
  const priceText = displayPointPrice(price, timeModel?.pricePrecision);
  if (timeCoordinate === 'bar') {
    const bar =
      timeMs !== null && timeModel !== undefined && timeModel.bars.length > 0
        ? String(Math.round(fractionalSlotOf(timeModel, timeMs)))
        : '';
    return { date: '', time: '', price: priceText, bar };
  }
  if (timeMs === null) {
    return { ...EMPTY_ROW, price: priceText };
  }
  const iso = new Date(nearestMinuteMs(timeMs)).toISOString();
  return { date: iso.slice(0, DATE_CHARS), time: iso.slice(TIME_CHARS_START, TIME_CHARS_END), price: priceText };
}

/**
 * The price text a row shows: the stored decimal rounded to the digits the chart shows prices with, and
 * the stored text itself while the chart names no precision or the text names no number.
 */
function displayPointPrice(price: string | null, pricePrecision: number | undefined): string {
  if (price === null) {
    return '';
  }
  if (pricePrecision === undefined || !Number.isInteger(pricePrecision) || pricePrecision < 0 || price === '') {
    return price;
  }
  const value = Number(price);
  return Number.isFinite(value) ? formatPointPrice(value, pricePrecision) : price;
}

/** The fields of the row that fail their own rule; empty when the row names a point of that anchor kind. */
export function invalidCoordinateFields(
  row: CoordinateRowText,
  anchor: ChartDrawingAnchor,
  timeCoordinate?: TimeCoordinateMode,
): CoordinateFieldName[] {
  const failing: Record<CoordinateFieldName, boolean> = {
    date: utcDayStartMs(row.date) === undefined,
    time: timeOfDayMs(row.time) === undefined,
    price: Number.isNaN(parsePointPrice(row.price)),
    bar: !BAR_TEXT.test(row.bar ?? ''),
  };
  return anchorFieldNames(anchor, timeCoordinate).filter((name) => failing[name]);
}

/** The anchor a valid row names, or undefined while any field the anchor kind needs is invalid. */
export function rowTextToPoint(
  row: CoordinateRowText,
  anchor: ChartDrawingAnchor,
  timeCoordinate?: TimeCoordinateMode,
  timeModel?: TimeModel,
): ChartDrawingPoint | undefined {
  if (timeCoordinate === 'bar') {
    return barRowToPoint(row, anchor, timeModel);
  }
  if (invalidCoordinateFields(row, anchor).length > 0) {
    return undefined;
  }
  return {
    timeMs: anchor === 'price' ? null : (rowTimeMs(row) ?? null),
    price: anchor === 'time' ? null : row.price,
  };
}

/** The point a bar-mode row names: its slot read through the loaded bars, and never without them. */
function barRowToPoint(
  row: CoordinateRowText,
  anchor: ChartDrawingAnchor,
  timeModel: TimeModel | undefined,
): ChartDrawingPoint | undefined {
  if (invalidCoordinateFields(row, anchor, 'bar').length > 0) {
    return undefined;
  }
  if (anchor === 'price') {
    return { timeMs: null, price: row.price };
  }
  if (timeModel === undefined || timeModel.bars.length === 0) {
    return undefined;
  }
  const timeMs = Math.round(slotToTimeMs(timeModel, Number(row.bar)));
  return Number.isFinite(timeMs) ? { timeMs, price: anchor === 'time' ? null : row.price } : undefined;
}

/** Whether two lists of rows read the same, field by field. */
export function sameRowTexts(first: readonly CoordinateRowText[], second: readonly CoordinateRowText[]): boolean {
  return (
    first.length === second.length &&
    first.every(
      (row, index) =>
        row.date === second[index].date &&
        row.time === second[index].time &&
        row.price === second[index].price &&
        (row.bar ?? '') === (second[index].bar ?? ''),
    )
  );
}
