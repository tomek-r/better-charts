import { expect, test } from '@playwright/test';

import {
  MINUS_SIGN,
  draftLevel,
  formatSignedMoney,
  normalizedPrice,
  positiveTickSize,
  snapToTickSize,
  ticketPrice,
} from '../src/shared/format';

test.describe('draftLevel', () => {
  const usableLevels: ReadonlyArray<{ name: string; value: number; expected: string }> = [
    { name: 'a plain decimal', value: 1.5, expected: '1.5' },
    { name: 'a whole number below the exponent ceiling', value: 1e20, expected: '100000000000000000000' },
    { name: 'float noise without exponent notation', value: 0.1 + 0.2, expected: '0.30000000000000004' },
    { name: 'a small exponent value expanded to decimal', value: 1e-7, expected: '0.0000001' },
  ];

  for (const { name, value, expected } of usableLevels) {
    test(`keeps ${name}`, () => {
      expect(draftLevel(value)).toBe(expected);
    });
  }

  const unusableLevels: ReadonlyArray<{ name: string; value: number | undefined }> = [
    { name: 'a missing value', value: undefined },
    { name: 'not a number', value: NaN },
    { name: 'an infinite value', value: Infinity },
    { name: 'a negative infinite value', value: -Infinity },
    { name: 'zero', value: 0 },
    { name: 'a negative value', value: -5 },
    { name: 'the exponent ceiling', value: 1e21 },
    { name: 'a value above the exponent ceiling', value: 1e22 },
    { name: 'a positive value that rounds to zero at twelve decimals', value: 1e-13 },
  ];

  for (const { name, value } of unusableLevels) {
    test(`leaves undefined for ${name}`, () => {
      expect(draftLevel(value)).toBeUndefined();
    });
  }
});

test.describe('positiveTickSize', () => {
  const cases: ReadonlyArray<{ name: string; raw: string | undefined; expected: number | undefined }> = [
    { name: 'a positive decimal', raw: '0.25', expected: 0.25 },
    { name: 'a positive integer', raw: '1', expected: 1 },
    { name: 'zero', raw: '0', expected: undefined },
    { name: 'blank text', raw: '', expected: undefined },
    { name: 'a negative decimal', raw: '-0.5', expected: undefined },
    { name: 'non-numeric text', raw: 'abc', expected: undefined },
    { name: 'infinite text', raw: 'Infinity', expected: undefined },
    { name: 'missing text', raw: undefined, expected: undefined },
  ];

  for (const { name, raw, expected } of cases) {
    test(`reads ${name} as ${expected ?? 'undefined'}`, () => {
      expect(positiveTickSize(raw)).toBe(expected);
    });
  }
});

test.describe('snapToTickSize', () => {
  const cases: ReadonlyArray<{ name: string; value: number; tickSize: number | undefined; expected: number }> = [
    { name: 'a whole tick', value: 10, tickSize: 3, expected: 9 },
    { name: 'a fractional tick', value: 1.2, tickSize: 0.5, expected: 1 },
    { name: 'a missing tick size', value: 10, tickSize: undefined, expected: 10 },
    { name: 'a NaN tick size', value: 10, tickSize: NaN, expected: 10 },
    { name: 'an infinite tick size', value: 10, tickSize: Infinity, expected: 10 },
    { name: 'a zero tick size', value: 10, tickSize: 0, expected: 10 },
    { name: 'a negative tick size', value: 10, tickSize: -2, expected: 10 },
  ];

  for (const { name, value, tickSize, expected } of cases) {
    test(`handles ${name}`, () => {
      expect(snapToTickSize(value, tickSize)).toBe(expected);
    });
  }
});

test.describe('ticketPrice', () => {
  const cases: ReadonlyArray<{
    name: string;
    value: number | string;
    digits: number | undefined;
    tickSize?: number;
    expected: string;
  }> = [
    { name: 'formats with the requested digits', value: 12.346, digits: 2, expected: '12.35' },
    { name: 'defaults to two digits', value: 12.346, digits: undefined, expected: '12.35' },
    { name: 'snaps to the tick size before formatting', value: 1.24, digits: 2, tickSize: 0.5, expected: '1' },
    { name: 'keeps a positive price that displays as zero', value: 0.004, digits: 2, expected: '0' },
    { name: 'returns empty when snapping yields zero', value: 0.004, digits: 2, tickSize: 1, expected: '' },
    { name: 'returns empty for a zero price', value: 0, digits: 2, expected: '' },
    { name: 'returns empty for a negative price', value: -2, digits: 2, expected: '' },
    { name: 'returns empty for non-numeric text', value: 'abc', digits: 2, expected: '' },
    { name: 'returns empty for an infinite price', value: Infinity, digits: 2, expected: '' },
  ];

  for (const { name, value, digits, tickSize, expected } of cases) {
    test(name, () => {
      expect(ticketPrice(value, digits, tickSize)).toBe(expected);
    });
  }
});

test.describe('normalizedPrice', () => {
  const validCases: ReadonlyArray<{ name: string; value: string; expected: string }> = [
    { name: 'keeps an integer', value: '12', expected: '12' },
    { name: 'keeps one decimal digit', value: '1.2', expected: '1.2' },
    { name: 'keeps several decimal digits', value: '1.25', expected: '1.25' },
    { name: 'trims surrounding whitespace', value: ' 1.25 ', expected: '1.25' },
  ];

  for (const { name, value, expected } of validCases) {
    test(name, () => {
      expect(normalizedPrice(value)).toBe(expected);
    });
  }

  const invalidCases: ReadonlyArray<{ name: string; value: string | null | undefined }> = [
    { name: 'returns null for a missing value', value: undefined },
    { name: 'returns null for a null value', value: null },
    { name: 'returns null for a dangling point', value: '1.' },
    { name: 'returns null without a leading digit', value: '.5' },
    { name: 'returns null for exponent notation', value: '1e3' },
    { name: 'returns null for a negative value', value: '-1.25' },
    { name: 'returns null for blank text', value: '   ' },
    { name: 'returns null for non-numeric text', value: 'abc' },
  ];

  for (const { name, value } of invalidCases) {
    test(name, () => {
      expect(normalizedPrice(value)).toBeNull();
    });
  }
});

test.describe('formatSignedMoney', () => {
  const cases: ReadonlyArray<{ name: string; value: number; expected: string }> = [
    { name: 'prefixes a positive amount with plus', value: 1.5, expected: '+1.50 USD' },
    { name: 'prefixes zero with plus', value: 0, expected: '+0.00 USD' },
    { name: 'prefixes a negative amount with the minus sign', value: -1.5, expected: `${MINUS_SIGN}1.50 USD` },
  ];

  for (const { name, value, expected } of cases) {
    test(name, () => {
      expect(formatSignedMoney(value, 'USD')).toBe(expected);
    });
  }
});
