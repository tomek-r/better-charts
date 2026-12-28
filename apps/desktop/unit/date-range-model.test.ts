import { expect, test } from 'vitest';
import {
  DATE_RANGE_PRESETS,
  computePresetRange,
  formatDateTimeInputsInZone,
  parseWallDateTimeToBarSeconds,
  presetTargetTimeframe,
  timeZoneSummaryLabel,
  validateCustomRange,
  type DateRangePreset,
  type DateRangePresetId,
} from '../src/features/chart/dateRange/dateRangeModel';
import { EXCHANGE_TIME_ZONE, UTC_TIME_ZONE } from '../src/features/chart/timeZone/chartTimeZones';

/** The broker offset the stub's bridge reports, in minutes. */
const BROKER_OFFSET = 180;
const NEW_YORK = 'America/New_York';

/** 12:30:45 UTC on 31 March 2026: a 31-day month end, so the months back have to clamp their day. */
const ANCHOR_SECONDS = utcSeconds(2026, 3, 31, 12, 30, 45);

/** The Unix seconds of one UTC date and clock, written the way a spec reads. */
function utcSeconds(year: number, month: number, day: number, hour = 0, minute = 0, second = 0): number {
  return Date.UTC(year, month - 1, day, hour, minute, second) / 1000;
}

/** A written date and time read as the dialog reads its fields: in the chart's zone, at the broker's offset. */
function barSecondsIn(zone: string, date: string, time: string, defaultEndOfDay = false): number | null {
  return parseWallDateTimeToBarSeconds(date, time, zone, BROKER_OFFSET, defaultEndOfDay);
}

interface PresetCase {
  readonly id: DateRangePresetId;
  /** Where the preset's range starts, anchored at `ANCHOR_SECONDS`. */
  readonly fromSeconds: number;
}

const PRESET_CASES: readonly PresetCase[] = [
  { id: '1D', fromSeconds: utcSeconds(2026, 3, 30, 12, 30, 45) },
  { id: '5D', fromSeconds: utcSeconds(2026, 3, 26, 12, 30, 45) },
  { id: '1M', fromSeconds: utcSeconds(2026, 2, 28, 12, 30, 45) },
  { id: '3M', fromSeconds: utcSeconds(2025, 12, 31, 12, 30, 45) },
  { id: '6M', fromSeconds: utcSeconds(2025, 9, 30, 12, 30, 45) },
  { id: 'YTD', fromSeconds: utcSeconds(2026, 1, 1) },
  { id: '1Y', fromSeconds: utcSeconds(2025, 3, 31, 12, 30, 45) },
  { id: '5Y', fromSeconds: utcSeconds(2021, 3, 31, 12, 30, 45) },
  { id: 'All', fromSeconds: 0 },
];

for (const presetCase of PRESET_CASES) {
  test(`the ${presetCase.id} preset frames the span it names up to the anchor bar`, () => {
    expect(computePresetRange(presetCase.id, ANCHOR_SECONDS)).toEqual({
      fromSeconds: presetCase.fromSeconds,
      toSeconds: ANCHOR_SECONDS,
    });
  });
}

test('a leap day a year back clamps to the last day of February', () => {
  const anchorSeconds = utcSeconds(2024, 2, 29, 8, 0);

  expect(computePresetRange('1Y', anchorSeconds)).toEqual({
    fromSeconds: utcSeconds(2023, 2, 28, 8, 0),
    toSeconds: anchorSeconds,
  });
});

test('an anchor with part of a second still frames whole seconds', () => {
  expect(computePresetRange('1D', ANCHOR_SECONDS + 0.75)).toEqual({
    fromSeconds: utcSeconds(2026, 3, 30, 12, 30, 45),
    toSeconds: ANCHOR_SECONDS,
  });
});

test('the quick ranges run from one day to all history, each with its own timeframe', () => {
  expect(DATE_RANGE_PRESETS.map((preset) => preset.label)).toEqual([
    '1D',
    '5D',
    '1M',
    '3M',
    '6M',
    'YTD',
    '1Y',
    '5Y',
    'All',
  ]);
  expect(DATE_RANGE_PRESETS.map((preset) => preset.timeframe)).toEqual([
    'M1',
    'M5',
    'M30',
    'H1',
    'H4',
    'D1',
    'D1',
    'W1',
    'W1',
  ]);
});

/** The preset of one id, as the footer holds it. */
function presetOf(id: DateRangePresetId): DateRangePreset {
  const preset = DATE_RANGE_PRESETS.find((candidate) => candidate.id === id);
  if (preset === undefined) {
    throw new Error(`no preset named ${id}`);
  }
  return preset;
}

test('a preset picks its own timeframe while the bridge offers it', () => {
  expect(presetTargetTimeframe(presetOf('1M'), ['M5', 'M30', 'H1'], 'M5')).toBe('M30');
});

test('a preset the bridge cannot offer keeps the timeframe already on the chart', () => {
  expect(presetTargetTimeframe(presetOf('5Y'), ['M1', 'M5', 'H1'], 'H1')).toBe('H1');
});

test('a preset whose bridge advertises no timeframes falls back to the one already shown', () => {
  expect(presetTargetTimeframe(presetOf('1D'), [], 'M5')).toBe('M5');
  expect(presetTargetTimeframe(presetOf('1D'), [], undefined)).toBeUndefined();
});

test('the exchange reads a bar as its own wall clock and writes it back unchanged', () => {
  const barSeconds = utcSeconds(2026, 1, 2, 9, 5);

  const inputs = formatDateTimeInputsInZone(barSeconds, EXCHANGE_TIME_ZONE, BROKER_OFFSET);

  expect(inputs).toEqual({ date: '2026-01-02', time: '09:05' });
  expect(barSecondsIn(EXCHANGE_TIME_ZONE, inputs.date, inputs.time)).toBe(barSeconds);
});

test('without a broker offset the wall clock is the bar time itself', () => {
  const barSeconds = utcSeconds(2026, 1, 2, 9, 5);

  const inputs = formatDateTimeInputsInZone(barSeconds, UTC_TIME_ZONE, null);

  expect(inputs).toEqual({ date: '2026-01-02', time: '09:05' });
  expect(parseWallDateTimeToBarSeconds(inputs.date, inputs.time, UTC_TIME_ZONE, null, false)).toBe(barSeconds);
});

test('a UTC chart reads broker time three hours earlier, and writes it back to the same bar', () => {
  const barSeconds = utcSeconds(2026, 1, 2, 9, 5);

  const inputs = formatDateTimeInputsInZone(barSeconds, UTC_TIME_ZONE, BROKER_OFFSET);

  expect(inputs).toEqual({ date: '2026-01-02', time: '06:05' });
  expect(barSecondsIn(UTC_TIME_ZONE, inputs.date, inputs.time)).toBe(barSeconds);
});

test('a New York chart reads and writes the same bar in its winter and summer offsets', () => {
  const winterBar = utcSeconds(2026, 1, 2, 9, 5);
  const summerBar = utcSeconds(2026, 7, 2, 9, 5);

  const winter = formatDateTimeInputsInZone(winterBar, NEW_YORK, BROKER_OFFSET);
  const summer = formatDateTimeInputsInZone(summerBar, NEW_YORK, BROKER_OFFSET);

  // Broker time is UTC+3, so New York reads five hours back in winter and four in summer.
  expect(winter).toEqual({ date: '2026-01-02', time: '01:05' });
  expect(summer).toEqual({ date: '2026-07-02', time: '02:05' });
  expect(barSecondsIn(NEW_YORK, winter.date, winter.time)).toBe(winterBar);
  expect(barSecondsIn(NEW_YORK, summer.date, summer.time)).toBe(summerBar);
});

test('an empty time is the start of the day, or its last second for the end of a range', () => {
  expect(barSecondsIn(EXCHANGE_TIME_ZONE, '2026-01-02', '')).toBe(utcSeconds(2026, 1, 2));
  expect(barSecondsIn(EXCHANGE_TIME_ZONE, '2026-01-02', '', true)).toBe(utcSeconds(2026, 1, 2, 23, 59, 59));
});

test('a day the calendar does not have is refused rather than rolled into the next month', () => {
  expect(barSecondsIn(EXCHANGE_TIME_ZONE, '2026-02-30', '09:00')).toBeNull();
  expect(barSecondsIn(EXCHANGE_TIME_ZONE, '2026-13-01', '09:00')).toBeNull();
  expect(barSecondsIn(EXCHANGE_TIME_ZONE, '2 January', '09:00')).toBeNull();
});

test('a clock reading no day has is refused', () => {
  expect(barSecondsIn(EXCHANGE_TIME_ZONE, '2026-02-28', '24:00')).toBeNull();
  expect(barSecondsIn(EXCHANGE_TIME_ZONE, '2026-02-28', '09:60')).toBeNull();
  expect(barSecondsIn(EXCHANGE_TIME_ZONE, '2026-02-28', 'nine')).toBeNull();
});

test('a custom range whose end precedes its start is refused with a sentence the user can act on', () => {
  expect(validateCustomRange(utcSeconds(2026, 1, 2), utcSeconds(2026, 1, 1))).toEqual({
    ok: false,
    error: 'End date must be on or after start date.',
  });
});

test('a custom range names the field that is missing when either one names no day', () => {
  const start = utcSeconds(2026, 1, 1);

  expect(validateCustomRange(null, start)).toEqual({ ok: false, error: 'Enter a valid start date.' });
  expect(validateCustomRange(start, null)).toEqual({ ok: false, error: 'Enter a valid end date.' });
});

test('a custom range of one moment is a range the chart can frame', () => {
  const moment = utcSeconds(2026, 1, 2, 9, 5);

  expect(validateCustomRange(moment, moment)).toEqual({
    ok: true,
    range: { fromSeconds: moment, toSeconds: moment },
  });
});

test('the time zone summary names the exchange after the broker offset and every other zone by itself', () => {
  expect(timeZoneSummaryLabel(EXCHANGE_TIME_ZONE, BROKER_OFFSET)).toBe('Exchange (UTC+3)');
  expect(timeZoneSummaryLabel(EXCHANGE_TIME_ZONE, null)).toBe('Exchange');
  expect(timeZoneSummaryLabel(UTC_TIME_ZONE, BROKER_OFFSET)).toBe('UTC');
  expect(timeZoneSummaryLabel(NEW_YORK, BROKER_OFFSET)).toBe(NEW_YORK);
});
