import { expect, test } from '@playwright/test';
import {
  timeframeBarOffset,
  timeframeBarTime,
  timeframeLabel,
  timeframeLongLabel,
  timeframeSeconds,
  timeframeSection,
  type TimeframeSection,
} from '../src/shared/bridge/timeframes';

/**
 * The timeframe rules called directly, with no page fixture and no harness: one input per
 * expectation, and every expected instant written out in epoch seconds as the source yields it.
 */

/** `2024-01-05T12:00:00Z`: the month start the calendar-month offsets are measured from. */
const JANUARY_FIFTH_NOON = 1_704_456_000;
/** `2024-01-15T12:30:45Z`: a whole-minute instant, so a month step keeps its time of day. */
const JANUARY_FIFTEENTH = 1_705_321_845;

test('a wire code is labelled by its unit and a code off the pattern is shown as it came', () => {
  const labels: { wire: string; label: string }[] = [
    { wire: 'M15', label: '15m' },
    { wire: 'MN4', label: '4M' },
    { wire: 'H1', label: '1H' },
    { wire: 'W2', label: '2W' },
    { wire: 'tick', label: 'tick' },
    { wire: '', label: '' },
  ];

  for (const { wire, label } of labels) {
    expect(timeframeLabel(wire), `label of ${wire}`).toBe(label);
  }
});

test('a wire code is spelled out in words while an unknown unit or shape is shown as it came', () => {
  const longLabels: { wire: string; longLabel: string }[] = [
    { wire: 'M3', longLabel: '3 minutes' },
    { wire: 'H1', longLabel: '1 hour' },
    { wire: 'MN1', longLabel: '1 month' },
    { wire: 'D5', longLabel: '5 days' },
    { wire: 'W2', longLabel: '2 weeks' },
    { wire: 'S5', longLabel: 'S5' },
    { wire: 'tick', longLabel: 'tick' },
  ];

  for (const { wire, longLabel } of longLabels) {
    expect(timeframeLongLabel(wire), `long label of ${wire}`).toBe(longLabel);
  }
});

test('the menu groups minutes, hours and every other unit or shape under days', () => {
  const sections: { wire: string; section: TimeframeSection }[] = [
    { wire: 'M7', section: 'minutes' },
    { wire: 'H1', section: 'hours' },
    { wire: 'D1', section: 'days' },
    { wire: 'MN1', section: 'days' },
    { wire: 'W1', section: 'days' },
    { wire: 'tick', section: 'days' },
  ];

  for (const { wire, section } of sections) {
    expect(timeframeSection(wire), `section of ${wire}`).toBe(section);
  }
});

test('a bar spans its config entry, else its own unit, else the default minute', () => {
  const seconds: { wire: string; span: number }[] = [
    { wire: 'M15', span: 900 },
    { wire: 'MN1', span: 2_592_000 },
    { wire: 'MN4', span: 10_368_000 },
    { wire: 'S5', span: 5 },
    { wire: 'M7', span: 420 },
    { wire: 'H5', span: 18_000 },
    { wire: 'D5', span: 432_000 },
    { wire: 'W2', span: 1_209_600 },
    { wire: 'M0', span: 60 },
    { wire: 'X9', span: 60 },
    { wire: 'tick', span: 60 },
  ];

  for (const { wire, span } of seconds) {
    expect(timeframeSeconds(wire), `seconds of ${wire}`).toBe(span);
  }
});

test('a calendar-month bar opens on the first of the month its offset lands in', () => {
  const monthBarTimes: { wire: string; offset: number; barTime: number }[] = [
    { wire: 'MN1', offset: 0, barTime: 1_704_112_245 },
    { wire: 'MN1', offset: 1, barTime: 1_706_790_645 },
    { wire: 'MN4', offset: 1, barTime: 1_714_566_645 },
    { wire: 'MN1', offset: -1, barTime: 1_701_433_845 },
  ];

  for (const { wire, offset, barTime } of monthBarTimes) {
    expect(timeframeBarTime(wire, JANUARY_FIFTEENTH, offset), `${wire} plus ${offset} bars`).toBe(barTime);
  }
});

test('a seven-minute bar steps on its day grid, where the last bar before midnight is short', () => {
  const dayGridBarTimes: { rule: string; startSeconds: number; offset: number; barTime: number }[] = [
    { rule: 'the short last bar opens where it starts', startSeconds: 86_100, offset: 0, barTime: 86_100 },
    { rule: 'the short last bar ends at midnight', startSeconds: 86_100, offset: 1, barTime: 86_400 },
    { rule: 'its middle is half a bar before midnight', startSeconds: 86_250, offset: 1, barTime: 86_610 },
    { rule: 'a bar step from midnight crosses into the next day', startSeconds: 86_400, offset: 1, barTime: 86_820 },
  ];

  for (const { rule, startSeconds, offset, barTime } of dayGridBarTimes) {
    expect(timeframeBarTime('M7', startSeconds, offset), rule).toBe(barTime);
  }
});

test('a bar off the day grid steps by its own span, whatever its unit or code', () => {
  const plainBarTimes: { wire: string; startSeconds: number; offset: number; barTime: number }[] = [
    { wire: 'M15', startSeconds: 1_000_000, offset: 2, barTime: 1_001_800 },
    { wire: 'D5', startSeconds: 1_000_000, offset: 2, barTime: 1_864_000 },
    { wire: 'tick', startSeconds: 1_000, offset: 3, barTime: 1_180 },
  ];

  for (const { wire, startSeconds, offset, barTime } of plainBarTimes) {
    expect(timeframeBarTime(wire, startSeconds, offset), `${wire} plus ${offset} bars`).toBe(barTime);
  }
});

test('a calendar-month offset counts whole months from the month opening, both sides included', () => {
  const monthOffsets: { rule: string; wire: string; startSeconds: number; timeSeconds: number; offset: number }[] = [
    {
      rule: 'a time before the February opening counts January alone',
      wire: 'MN1',
      startSeconds: JANUARY_FIFTH_NOON,
      timeSeconds: 1_706_767_200,
      offset: 2_656_800 / 2_678_400,
    },
    {
      rule: 'a time after the February opening keeps the whole month',
      wire: 'MN1',
      startSeconds: JANUARY_FIFTH_NOON,
      timeSeconds: 1_706_810_400,
      offset: 1 + 21_600 / 2_505_600,
    },
    {
      rule: 'a time exactly on the March opening counts February in full',
      wire: 'MN1',
      startSeconds: JANUARY_FIFTH_NOON,
      timeSeconds: 1_709_294_400,
      offset: 2,
    },
    {
      rule: 'a four-month bar divides the month offset by four',
      wire: 'MN4',
      startSeconds: JANUARY_FIFTH_NOON,
      timeSeconds: 1_706_810_400,
      offset: (1 + 21_600 / 2_505_600) / 4,
    },
    {
      rule: 'a year on from the January before counts twelve months',
      wire: 'MN1',
      startSeconds: 1_704_067_200,
      timeSeconds: 1_735_689_600,
      offset: 12,
    },
  ];

  for (const { rule, wire, startSeconds, timeSeconds, offset } of monthOffsets) {
    expect(timeframeBarOffset(wire, startSeconds, timeSeconds), rule).toBe(offset);
  }
});

test('a gridded or plain offset is the fraction of the bar the time falls at', () => {
  const barOffsets: { rule: string; wire: string; startSeconds: number; timeSeconds: number; offset: number }[] = [
    {
      rule: 'half a seven-minute bar inside the day',
      wire: 'M7',
      startSeconds: 0,
      timeSeconds: 210,
      offset: 0.5,
    },
    {
      rule: 'the short last bar of a seven-minute day counts as one bar',
      wire: 'M7',
      startSeconds: 86_100,
      timeSeconds: 86_400,
      offset: 1,
    },
    {
      rule: 'two fifteen-minute bars, whose length divides the day',
      wire: 'M15',
      startSeconds: 1_000_000,
      timeSeconds: 1_001_800,
      offset: 2,
    },
    {
      rule: 'two five-day bars, whose unit is not intraday',
      wire: 'D5',
      startSeconds: 1_000_000,
      timeSeconds: 1_864_000,
      offset: 2,
    },
    {
      rule: 'one default minute bar under a code off the pattern',
      wire: 'tick',
      startSeconds: 0,
      timeSeconds: 60,
      offset: 1,
    },
  ];

  for (const { rule, wire, startSeconds, timeSeconds, offset } of barOffsets) {
    expect(timeframeBarOffset(wire, startSeconds, timeSeconds), rule).toBe(offset);
  }
});

test('a bar length that fills the day evenly keeps the exact plain offset at a real epoch second', () => {
  // 900 s divides the day, so the grid has nothing to add; at an epoch this far from 1970 its index
  // arithmetic rounds, and only the plain division returns one nine-hundredth of a bar exactly.
  expect(timeframeBarOffset('M15', 1_700_000_000, 1_700_000_001)).toBe(1 / 900);
});
