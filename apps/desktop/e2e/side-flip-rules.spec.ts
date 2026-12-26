import { expect, test } from '@playwright/test';
import { flipExits, quoteTextFor, sideReference } from '../src/features/order-ticket/sideFlip/sideFlip';

const QUOTE = {
  symbol: 'EURUSD',
  timeMs: 1_700_000_000_000,
  bid: '1.2000',
  ask: '1.2345',
  last: '1.2100',
  volume: 1,
  volumeReal: '1',
  flags: 0,
};

type Draft = { entry: string; stopLoss: string; takeProfit: string; slOn: boolean; tpOn: boolean };

type FlipCase = {
  name: string;
  draft: Partial<Draft>;
  expected: ReturnType<typeof flipExits>;
  newEntry?: number;
  digits?: number;
  tickSize?: number;
};

const BASE_DRAFT: Draft = { entry: '100.0', stopLoss: '95.0', takeProfit: '110.0', slOn: true, tpOn: true };

const FLIP_CASES: FlipCase[] = [
  {
    name: 'mirrors both enabled levels at their old distance',
    draft: {},
    expected: { stopLoss: '104.5', takeProfit: '89.5' },
  },
  {
    name: 'leaves a disabled stop empty and still mirrors the take profit',
    draft: { slOn: false },
    expected: { stopLoss: '', takeProfit: '89.5' },
  },
  {
    name: 'reads an enabled blank stop as empty and still mirrors the take profit',
    draft: { stopLoss: '' },
    expected: { stopLoss: '', takeProfit: '89.5' },
  },
  {
    name: 'reads an enabled whitespace stop as empty and still mirrors the take profit',
    draft: { stopLoss: '   ' },
    expected: { stopLoss: '', takeProfit: '89.5' },
  },
  {
    name: 'starts a fresh draft when both levels are off',
    draft: { slOn: false, tpOn: false },
    expected: undefined,
  },
  {
    name: 'starts a fresh draft when both enabled levels are blank',
    draft: { stopLoss: '', takeProfit: '' },
    expected: undefined,
  },
  {
    name: 'refuses an enabled stop of exactly zero',
    draft: { stopLoss: '0', tpOn: false },
    expected: undefined,
  },
  {
    name: 'refuses an enabled negative stop',
    draft: { stopLoss: '-5', tpOn: false },
    expected: undefined,
  },
  {
    name: 'refuses a non-numeric level',
    draft: { stopLoss: 'abc', tpOn: false },
    expected: undefined,
  },
  {
    name: 'refuses an infinite level',
    draft: { stopLoss: 'Infinity', tpOn: false },
    expected: undefined,
  },
  {
    name: 'refuses a take profit mirrored to exactly zero',
    draft: { takeProfit: '199.5' },
    expected: undefined,
  },
  {
    name: 'refuses a take profit mirrored below zero',
    draft: { takeProfit: '300.0' },
    expected: undefined,
  },
  {
    name: 'refuses a stop loss mirrored below zero',
    draft: { stopLoss: '300.0' },
    expected: undefined,
  },
  {
    name: 'refuses a new entry of exactly zero',
    draft: { stopLoss: '95.0', takeProfit: '97.0' },
    expected: undefined,
    newEntry: 0,
  },
  {
    name: 'refuses a negative new entry',
    draft: { stopLoss: '80.0', takeProfit: '85.0' },
    expected: undefined,
    newEntry: -5,
  },
  {
    name: 'refuses a non-finite new entry',
    draft: {},
    expected: undefined,
    newEntry: Number.NaN,
  },
  {
    name: 'refuses an infinite new entry',
    draft: {},
    expected: undefined,
    newEntry: Number.POSITIVE_INFINITY,
  },
  {
    name: 'refuses an entry of exactly zero',
    draft: { entry: '0' },
    expected: undefined,
  },
  {
    name: 'refuses a negative entry',
    draft: { entry: '-100.0' },
    expected: undefined,
  },
  {
    name: 'refuses a non-numeric entry',
    draft: { entry: 'abc' },
    expected: undefined,
  },
  {
    name: 'refuses a blank entry',
    draft: { entry: '' },
    expected: undefined,
  },
  {
    name: 'snaps the mirrored levels to a tick size',
    draft: {},
    expected: { stopLoss: '104', takeProfit: '90' },
    tickSize: 2,
  },
  {
    name: 'rounds the mirrored levels to zero digits',
    draft: {},
    expected: { stopLoss: '105', takeProfit: '90' },
    newEntry: 99.7,
    digits: 0,
  },
];

test('a buy reads the ask and every other side the bid', () => {
  expect(quoteTextFor('buy', QUOTE)).toBe('1.2345');
  expect(quoteTextFor('sell', QUOTE)).toBe('1.2000');
  expect(quoteTextFor('', QUOTE)).toBe('1.2000');
});

test('a buy measures from the ask and every other side from the bid', () => {
  expect(sideReference('buy')).toBe('ask');
  expect(sideReference('sell')).toBe('bid');
  expect(sideReference('')).toBe('ask');
});

// Every case mirrors 99.5 at one digit unless it pins another entry or digit count.
for (const flipCase of FLIP_CASES) {
  test(`flipExits ${flipCase.name}`, () => {
    const exits = flipExits(
      { ...BASE_DRAFT, ...flipCase.draft },
      flipCase.newEntry ?? 99.5,
      flipCase.digits ?? 1,
      flipCase.tickSize,
    );
    if (flipCase.expected === undefined) {
      expect(exits).toBeUndefined();
      return;
    }
    expect(exits).toEqual(flipCase.expected);
  });
}

test('flipExits keeps two decimals when the digits are undefined', () => {
  const exits = flipExits({ ...BASE_DRAFT, entry: '100.25' }, 99.5, undefined);
  expect(exits).toEqual({ stopLoss: '104.75', takeProfit: '89.75' });
});
