import { expect, test } from '@playwright/test';
import {
  INTERVAL_OUT_OF_RANGE_MESSAGE,
  INTERVAL_UNREADABLE_MESSAGE,
  MAX_DAYS_PER_BAR,
  MAX_HOURS_PER_BAR,
  MAX_MINUTES_PER_BAR,
  MAX_MONTHS_PER_BAR,
  MAX_RANGE_TICKS_PER_BAR,
  MAX_SECONDS_PER_BAR,
  MAX_TICKS_PER_BAR,
  MAX_WEEKS_PER_BAR,
  chartIntervalLabel,
  chartIntervalLongLabel,
  chartIntervalOf,
  isDrawableInterval,
  parseIntervalInput,
} from '../src/shared/bridge/chartIntervalModel';
import { timeframeOptions } from '../src/shared/bridge/timeframes';

/**
 * The edges of the interval model: every kind and time unit one count either side of its cap,
 * the units no code may name, and the labels a code the model cannot classify falls back to.
 */

/** The message `text` is refused with, or the code it wrongly names, so a failing case says which. */
const refusalMessage = (text: string): string => {
  const parsed = parseIntervalInput(text);
  return parsed.ok ? `"${text}" names the interval ${parsed.interval.code}` : parsed.message;
};

/** Every time unit on its cap: the code exactly there, the native base it groups from and one past it. */
const UNIT_CAP_EDGES = [
  ['M', MAX_MINUTES_PER_BAR, 'M1440', 'M30', 'M1441'],
  ['H', MAX_HOURS_PER_BAR, 'H24', 'H12', 'H25'],
  ['D', MAX_DAYS_PER_BAR, 'D365', 'D1', 'D366'],
  ['W', MAX_WEEKS_PER_BAR, 'W52', 'W1', 'W53'],
  ['MN', MAX_MONTHS_PER_BAR, 'MN12', 'MN1', 'MN13'],
] as const;

test.describe('a counted code either side of its kind’s cap', () => {
  test('seconds count up to one day of them and stop there', () => {
    expect(chartIntervalOf('S1')).toEqual({ kind: 'seconds', code: 'S1', seconds: 1 });
    expect(chartIntervalOf(`S${MAX_SECONDS_PER_BAR}`)).toEqual({
      kind: 'seconds',
      code: 'S86400',
      seconds: 86400,
    });
    expect(chartIntervalOf(`S${MAX_SECONDS_PER_BAR + 1}`)).toBeUndefined();
  });

  test('ticks count up to their cap and stop there', () => {
    expect(chartIntervalOf(`T${MAX_TICKS_PER_BAR}`)).toEqual({
      kind: 'ticks',
      code: 'T100000',
      ticksPerBar: 100000,
    });
    expect(chartIntervalOf(`T${MAX_TICKS_PER_BAR + 1}`)).toBeUndefined();
  });

  test('range ticks count up to their cap and stop there', () => {
    expect(chartIntervalOf(`R${MAX_RANGE_TICKS_PER_BAR}`)).toEqual({
      kind: 'range',
      code: 'R10000',
      rangeTicks: 10000,
    });
    expect(chartIntervalOf(`R${MAX_RANGE_TICKS_PER_BAR + 1}`)).toBeUndefined();
  });
});

test.describe('a time unit either side of its cap', () => {
  test('every unit is configured natively at count 1, so any count has a divisor', () => {
    const wires = timeframeOptions.map(({ wire }) => wire);
    for (const unit of ['M', 'H', 'D', 'W', 'MN']) {
      expect(wires).toContain(`${unit}1`);
    }
  });

  test('a count on the cap is aggregated from a native base, one past it is no interval', () => {
    for (const [unit, cap, onCap, base, pastCap] of UNIT_CAP_EDGES) {
      expect(chartIntervalOf(onCap)).toEqual({ kind: 'aggregated', code: onCap, unit, count: cap, base });
      expect(chartIntervalOf(pastCap)).toBeUndefined();
    }
  });

  test('a count within the cap is aggregated from the largest native count dividing it', () => {
    expect(chartIntervalOf('M90')).toEqual({ kind: 'aggregated', code: 'M90', unit: 'M', count: 90, base: 'M30' });
    expect(chartIntervalOf('H5')).toEqual({ kind: 'aggregated', code: 'H5', unit: 'H', count: 5, base: 'H1' });
  });

  test('a unit letter no time code names classifies as no interval at all', () => {
    for (const code of ['X9', 'Q40', 'AB7']) {
      expect(chartIntervalOf(code)).toBeUndefined();
    }
  });
});

test.describe('the text the interval input refuses', () => {
  test('the two messages spell the contract’s words exactly', () => {
    expect(INTERVAL_UNREADABLE_MESSAGE).toBe('Type an interval like 37T, 5s, 7m, 4M or 10R.');
    expect(INTERVAL_OUT_OF_RANGE_MESSAGE).toBe('That interval is outside the supported range.');
  });

  test('a unit letter no unit carries is unreadable, never out of range', () => {
    for (const text of ['5q', '12Z', 'Q5', 'XL4']) {
      expect(refusalMessage(text)).toBe(INTERVAL_UNREADABLE_MESSAGE);
    }
  });

  test('seconds typed as text are accepted on the cap and refused past it', () => {
    expect(parseIntervalInput('86400s')).toEqual({
      ok: true,
      interval: { kind: 'seconds', code: 'S86400', seconds: 86400 },
    });
    expect(refusalMessage('86401s')).toBe(INTERVAL_OUT_OF_RANGE_MESSAGE);
    expect(refusalMessage('0')).toBe(INTERVAL_OUT_OF_RANGE_MESSAGE);
  });
});

test.describe('the labels of a code the model cannot classify', () => {
  test('a code outside the model keeps the wire text the timeframe labels give it', () => {
    expect(chartIntervalLabel('BOGUS')).toBe('BOGUS');
    expect(chartIntervalLongLabel('BOGUS')).toBe('BOGUS');
  });

  test('a zero tick count falls back to the timeframe labels', () => {
    expect(chartIntervalLabel('T0')).toBe('0T');
    expect(chartIntervalLongLabel('T0')).toBe('T0');
  });

  test('a seconds count past its cap falls back to the timeframe labels', () => {
    expect(chartIntervalLabel('S86401')).toBe('86401S');
    expect(chartIntervalLongLabel('S86401')).toBe('S86401');
  });

  test('a seconds code within its cap is labelled in seconds', () => {
    expect(chartIntervalLabel('S86400')).toBe('86400s');
    expect(chartIntervalLongLabel('S86400')).toBe('86400 seconds');
    expect(chartIntervalLabel('S1')).toBe('1s');
    expect(chartIntervalLongLabel('S1')).toBe('1 second');
  });

  test('a range and a tick code within their caps keep their own long labels', () => {
    expect(chartIntervalLongLabel('R10000')).toBe('Range 10000');
    expect(chartIntervalLongLabel('T100000')).toBe('100000 ticks');
    expect(chartIntervalLongLabel('T1')).toBe('1 tick');
  });
});

test.describe('the intervals the chart can draw', () => {
  test('the count on a cap is drawable and one past it is not', () => {
    for (const [, , onCap, , pastCap] of UNIT_CAP_EDGES) {
      expect(isDrawableInterval(onCap)).toBe(true);
      expect(isDrawableInterval(pastCap)).toBe(false);
    }
    expect(isDrawableInterval('S86400')).toBe(true);
    expect(isDrawableInterval('S86401')).toBe(false);
  });
});
