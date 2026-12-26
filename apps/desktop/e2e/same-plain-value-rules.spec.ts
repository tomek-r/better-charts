import { expect, test } from '@playwright/test';

import { samePlainFields, samePlainValue } from '../src/shared/samePlainValue';

type PlainValueCase = {
  name: string;
  first: unknown;
  second: unknown;
  expected: boolean;
};

const primitiveCases: PlainValueCase[] = [
  { name: 'equal numbers', first: 5, second: 5, expected: true },
  { name: 'different numbers', first: 5, second: 6, expected: false },
  { name: 'equal text', first: 'text', second: 'text', expected: true },
  { name: 'equal nulls', first: null, second: null, expected: true },
  { name: 'equal undefineds', first: undefined, second: undefined, expected: true },
  { name: 'NaN against NaN', first: NaN, second: NaN, expected: false },
  { name: 'number against object', first: 5, second: {}, expected: false },
  { name: 'object against number', first: {}, second: 5, expected: false },
  { name: 'null against object', first: null, second: {}, expected: false },
  { name: 'object against null', first: {}, second: null, expected: false },
  { name: 'number against text', first: 5, second: 'text', expected: false },
  { name: 'text against object', first: 'text', second: {}, expected: false },
  { name: 'text against array', first: 'ab', second: [1, 2], expected: false },
];

const arrayCases: PlainValueCase[] = [
  { name: 'equal arrays', first: [1, 2], second: [1, 2], expected: true },
  { name: 'different array entries', first: [1], second: [2], expected: false },
  { name: 'different array lengths', first: [1], second: [1, 2], expected: false },
  { name: 'empty array against [1]', first: [], second: [1], expected: false },
  { name: 'array against indexed object', first: [1], second: { 0: 1 }, expected: false },
  { name: 'empty array against empty object', first: [], second: {}, expected: false },
  { name: 'array against sized object', first: [1, 2], second: { length: 2 }, expected: false },
  { name: 'array against copied entry object', first: [1], second: { 0: 1, length: 1 }, expected: false },
];

const objectCases: PlainValueCase[] = [
  { name: 'equal objects', first: { width: 1 }, second: { width: 1 }, expected: true },
  { name: 'different field values', first: { width: 1 }, second: { width: 2 }, expected: false },
  { name: 'different field names', first: { width: 1 }, second: { height: 1 }, expected: false },
  { name: 'extra field on first', first: { width: 1, height: 2 }, second: { width: 1 }, expected: false },
  { name: 'extra field on second', first: { width: 1 }, second: { width: 1, height: 2 }, expected: false },
  { name: 'empty against filled object', first: {}, second: { width: 1 }, expected: false },
  { name: 'undefined field on first', first: { width: undefined }, second: {}, expected: true },
  { name: 'undefined field on second', first: {}, second: { width: undefined }, expected: true },
  { name: 'undefined field on both', first: { width: undefined }, second: { width: undefined }, expected: true },
  { name: 'undefined beside a value', first: { width: 1, height: undefined }, second: { width: 1 }, expected: true },
  { name: 'nested equal arrays', first: { width: [1, 2] }, second: { width: [1, 2] }, expected: true },
  { name: 'nested values differ', first: { width: { left: 1 } }, second: { width: { left: 2 } }, expected: false },
];

test('samePlainValue matches primitives only by strict equality', () => {
  for (const plainCase of primitiveCases) {
    expect(samePlainValue(plainCase.first, plainCase.second), plainCase.name).toBe(plainCase.expected);
  }
});

test('samePlainValue compares arrays entry by entry and never against a non-array', () => {
  for (const plainCase of arrayCases) {
    expect(samePlainValue(plainCase.first, plainCase.second), plainCase.name).toBe(plainCase.expected);
  }
});

test('samePlainValue compares objects field by field, ignoring fields held undefined', () => {
  for (const plainCase of objectCases) {
    expect(samePlainValue(plainCase.first, plainCase.second), plainCase.name).toBe(plainCase.expected);
  }
});

test('samePlainFields compares only the named fields', () => {
  expect(samePlainFields({ width: 3, height: 4 }, { width: 3, height: 5 }, ['width'])).toBe(true);
  expect(samePlainFields({ width: 3 }, { width: 3, height: 4 }, ['width', 'height'])).toBe(false);
});
