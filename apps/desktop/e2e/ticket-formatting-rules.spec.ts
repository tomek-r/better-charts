import { expect, test } from '@playwright/test';

import { CHECKING_LABEL, formatOrderMetric, formatQuoted } from '../src/features/order-ticket/review/ticketFormatting';

const EM_DASH = '—';

type TimestampCase = {
  name: string;
  milliseconds: number;
};

type OrderMetricCase = {
  name: string;
  value: string | null | undefined;
  expected: string;
};

type SuffixedOrderMetricCase = OrderMetricCase & {
  suffix: string;
};

const validTimestamps: TimestampCase[] = [
  { name: 'epoch', milliseconds: 0 },
  { name: 'one millisecond before the epoch', milliseconds: -1 },
  { name: 'recent epoch milliseconds', milliseconds: 1_700_000_000_000 },
];

const rejectedTimestamps: TimestampCase[] = [
  { name: 'not a number', milliseconds: NaN },
  { name: 'positive infinity', milliseconds: Infinity },
  { name: 'negative infinity', milliseconds: -Infinity },
];

const orderMetrics: OrderMetricCase[] = [
  { name: 'decimal text', value: '1.25', expected: '1.25' },
  { name: 'whole number text', value: '42', expected: '42' },
  { name: 'zero text', value: '0', expected: '0' },
  { name: 'whitespace text kept verbatim', value: ' ', expected: ' ' },
  { name: 'undefined', value: undefined, expected: EM_DASH },
  { name: 'null', value: null, expected: EM_DASH },
  { name: 'empty text', value: '', expected: EM_DASH },
];

const suffixedOrderMetrics: SuffixedOrderMetricCase[] = [
  { name: 'decimal text with a percent suffix', value: '1.25', suffix: '%', expected: '1.25%' },
  { name: 'whole number text with an empty suffix', value: '42', suffix: '', expected: '42' },
  { name: 'whitespace text with a percent suffix', value: ' ', suffix: '%', expected: ' %' },
  { name: 'undefined with a percent suffix', value: undefined, suffix: '%', expected: EM_DASH },
  { name: 'null with a percent suffix', value: null, suffix: '%', expected: EM_DASH },
  { name: 'empty text with a percent suffix', value: '', suffix: '%', expected: EM_DASH },
];

test('CHECKING_LABEL names the MT5 OrderCheck in flight', () => {
  expect(CHECKING_LABEL).toBe('Checking with MT5…');
});

test('formatQuoted shows the em dash when no timestamp is given', () => {
  expect(formatQuoted()).toBe(EM_DASH);
});

test('formatQuoted shows the em dash when the timestamp is not a valid date', () => {
  for (const rejectedCase of rejectedTimestamps) {
    expect(formatQuoted(rejectedCase.milliseconds), rejectedCase.name).toBe(EM_DASH);
  }
});

test('formatQuoted renders a valid timestamp with the locale date and time format', () => {
  for (const timestampCase of validTimestamps) {
    expect(formatQuoted(timestampCase.milliseconds), timestampCase.name).toBe(
      new Date(timestampCase.milliseconds).toLocaleString(),
    );
  }
});

test('formatOrderMetric keeps present text verbatim and shows the em dash for a missing value', () => {
  for (const metricCase of orderMetrics) {
    expect(formatOrderMetric(metricCase.value), metricCase.name).toBe(metricCase.expected);
  }
});

test('formatOrderMetric appends an explicit suffix to present text only', () => {
  for (const metricCase of suffixedOrderMetrics) {
    expect(formatOrderMetric(metricCase.value, metricCase.suffix), metricCase.name).toBe(metricCase.expected);
  }
});
