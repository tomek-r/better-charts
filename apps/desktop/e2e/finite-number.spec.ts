import { expect, test } from '@playwright/test';

import { isPositiveFinite, parsePositiveNumber, parseToFiniteNumber } from '../src/shared/finiteNumber';

type BooleanCase = {
  name: string;
  value: number | null | undefined;
  expected: boolean;
};

type ParseCase = {
  name: string;
  input: string | null | undefined;
  expected: number | undefined;
};

const booleanCases: BooleanCase[] = [
  { name: 'whole above zero', value: 1, expected: true },
  { name: 'fraction above zero', value: 0.5, expected: true },
  { name: 'zero', value: 0, expected: false },
  { name: 'negative', value: -1, expected: false },
  { name: 'NaN', value: NaN, expected: false },
  { name: 'Infinity', value: Infinity, expected: false },
  { name: 'null', value: null, expected: false },
  { name: 'undefined', value: undefined, expected: false },
];

const rejectedInputCases: ParseCase[] = [
  { name: 'blank text', input: '', expected: undefined },
  { name: 'whitespace text', input: '  ', expected: undefined },
  { name: 'non-numeric text', input: 'x', expected: undefined },
  { name: 'infinite text', input: 'Infinity', expected: undefined },
  { name: 'null', input: null, expected: undefined },
  { name: 'undefined', input: undefined, expected: undefined },
];

const positiveNumberCases: ParseCase[] = [
  { name: 'plain integer text', input: '5', expected: 5 },
  { name: 'padded integer text', input: ' 5 ', expected: 5 },
  { name: 'decimal text', input: '0.1', expected: 0.1 },
  { name: 'zero text', input: '0', expected: undefined },
  { name: 'negative text', input: '-1', expected: undefined },
  ...rejectedInputCases,
];

const finiteNumberCases: ParseCase[] = [
  { name: 'zero text', input: '0', expected: 0 },
  { name: 'negative decimal text', input: '-1.5', expected: -1.5 },
  { name: 'padded integer text', input: ' 2 ', expected: 2 },
  ...rejectedInputCases,
];

test('isPositiveFinite is true only for finite values above zero', () => {
  for (const numberCase of booleanCases) {
    expect(isPositiveFinite(numberCase.value), numberCase.name).toBe(numberCase.expected);
  }
});

test('parsePositiveNumber returns positive finite numbers and rejects the rest', () => {
  for (const parseCase of positiveNumberCases) {
    expect(parsePositiveNumber(parseCase.input), parseCase.name).toBe(parseCase.expected);
  }
});

test('parseToFiniteNumber returns finite numbers and rejects blank or non-finite text', () => {
  for (const parseCase of finiteNumberCases) {
    expect(parseToFiniteNumber(parseCase.input), parseCase.name).toBe(parseCase.expected);
  }
});
