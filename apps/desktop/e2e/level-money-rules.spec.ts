import { expect, test } from '@playwright/test';
import type { RiskSide } from '../src/shared/bridge/types';
import {
  accountMoneyBasis,
  currencyFractionDigits,
  estimateLevelMoney,
  lossPerPriceUnitPerLot,
  type AccountMoneyBasis,
} from '../src/shared/money';
import { brokerSymbolFixture } from './helpers/tauriStub';

// 0.25 per tick, 0.5 paid per winning tick and 0.75 paid per losing one: every amount below is exact.
const money: AccountMoneyBasis = {
  currency: 'USD',
  tickSize: 0.25,
  tickValueProfit: 0.5,
  tickValueLoss: 0.75,
};

/** A value the wire can deliver as null, which the parameter types do not spell out. */
const nullFromWire = null as unknown as never;

test('a buy earns its winning ticks and pays its losing ones', () => {
  // 100 -> 101 is one price unit: 4 ticks of 0.25, 0.5 each, 2 lots.
  expect(estimateLevelMoney(100, 101, 2, 'buy', money)).toBe(4);
  // 100 -> 99 is the same 4 ticks against the position, at 0.75 each.
  expect(estimateLevelMoney(100, 99, 2, 'buy', money)).toBe(-6);
});

test('a sell measures the same ticks from the other side of the entry', () => {
  expect(estimateLevelMoney(100, 99, 2, 'sell', money)).toBe(4);
  expect(estimateLevelMoney(100, 101, 2, 'sell', money)).toBe(-6);
});

test('a level inside a tick is charged the fraction of a tick it moves', () => {
  // 100 -> 99.5 is 2 ticks down: -2 * 0.75 * 2 lots.
  expect(estimateLevelMoney(100, 99.5, 2, 'buy', money)).toBe(-3);
  // 100 -> 100.125 is half a tick up: 0.5 * 0.5 * 1 lot.
  expect(estimateLevelMoney(100, 100.125, 1, 'buy', money)).toBe(0.25);
});

test('a level at the entry is worth nothing on either side', () => {
  expect(estimateLevelMoney(100, 100, 2, 'buy', money)).toBe(0);
  expect(estimateLevelMoney(100, 100, 2, 'sell', money)).toBe(0);
});

test('a losing level charges the loss rate for each price unit it moves against the position', () => {
  const lossPerPriceUnit = lossPerPriceUnitPerLot(money);
  expect(lossPerPriceUnit).toBe(3);
  expect(estimateLevelMoney(100, 99, 1, 'buy', money)).toBe(-lossPerPriceUnit);
  expect(estimateLevelMoney(100, 101, 1, 'sell', money)).toBe(-lossPerPriceUnit);
});

test('an amount beyond any finite number is refused rather than quoted', () => {
  // One tick of 1e-300 is 1e300 ticks per price unit, each worth 1e300: the product runs past Number.MAX_VALUE.
  const oversized = { ...money, tickSize: 1e-300, tickValueProfit: 1e300 };
  expect(estimateLevelMoney(100, 101, 1e10, 'buy', oversized)).toBeUndefined();
});

type LevelMoneyCall = [entry: number, level: number, volume: number, side: RiskSide, money: AccountMoneyBasis];

const refusedCalls: { label: string; call: LevelMoneyCall }[] = [
  { label: 'a zero entry', call: [0, 101, 2, 'buy', money] },
  { label: 'a negative entry', call: [-100, 101, 2, 'buy', money] },
  { label: 'an unbounded entry', call: [Number.POSITIVE_INFINITY, 101, 2, 'buy', money] },
  { label: 'a zero level', call: [100, 0, 2, 'buy', money] },
  { label: 'a negative level', call: [100, -101, 2, 'buy', money] },
  { label: 'an unreadable level', call: [100, Number.NaN, 2, 'buy', money] },
  { label: 'a zero volume', call: [100, 101, 0, 'buy', money] },
  { label: 'a negative volume', call: [100, 101, -2, 'buy', money] },
  { label: 'an unreadable volume', call: [100, 101, Number.NaN, 'buy', money] },
  { label: 'an empty side', call: [100, 101, 2, '', money] },
  { label: 'a zero tick size', call: [100, 101, 2, 'buy', { ...money, tickSize: 0 }] },
  { label: 'a negative tick size', call: [100, 101, 2, 'buy', { ...money, tickSize: -0.25 }] },
  { label: 'a zero profit tick value', call: [100, 101, 2, 'buy', { ...money, tickValueProfit: 0 }] },
  { label: 'a zero loss tick value', call: [100, 101, 2, 'buy', { ...money, tickValueLoss: 0 }] },
  { label: 'an unreadable loss value', call: [100, 101, 2, 'buy', { ...money, tickValueLoss: Number.NaN }] },
];

for (const refused of refusedCalls) {
  test(`no level estimate for ${refused.label}`, () => {
    expect(estimateLevelMoney(...refused.call)).toBeUndefined();
  });
}

const digitCalls: { label: string; digits: number | undefined; expected: number }[] = [
  { label: 'a missing digit count', digits: undefined, expected: 2 },
  { label: 'zero digits', digits: 0, expected: 0 },
  { label: 'three digits', digits: 3, expected: 3 },
  { label: 'eight digits', digits: 8, expected: 8 },
  { label: 'a negative digit count', digits: -1, expected: 2 },
  { label: 'nine digits', digits: 9, expected: 2 },
  { label: 'a fractional digit count', digits: 2.5, expected: 2 },
  { label: 'a not-a-number digit count', digits: Number.NaN, expected: 2 },
  { label: 'an unbounded digit count', digits: Number.POSITIVE_INFINITY, expected: 2 },
];

for (const digitCall of digitCalls) {
  test(`${digitCall.label} resolves to ${digitCall.expected} currency decimals`, () => {
    expect(currencyFractionDigits(digitCall.digits)).toBe(digitCall.expected);
  });
}

test('a null digit count from the wire reads as the default two', () => {
  expect(currencyFractionDigits(nullFromWire)).toBe(2);
});

const euroSymbol = brokerSymbolFixture('EURUSD', 'Euro vs US Dollar');

test('the account basis needs a currency the symbol quotes its tick values in', () => {
  expect(accountMoneyBasis(euroSymbol, undefined)).toBeUndefined();
  expect(accountMoneyBasis(euroSymbol, nullFromWire)).toBeUndefined();
  expect(accountMoneyBasis(euroSymbol, '   ')).toBeUndefined();
  expect(accountMoneyBasis(euroSymbol, 'usd')).toBeUndefined();
  expect(accountMoneyBasis(euroSymbol, ' USD ')).toBeUndefined();
  expect(accountMoneyBasis(undefined, 'USD')).toBeUndefined();
});

test('a symbol quoted in the account currency reports its tick basis in the default two digits', () => {
  expect(accountMoneyBasis(euroSymbol, 'USD')).toEqual({
    currency: 'USD',
    currencyDigits: 2,
    tickSize: 0.00001,
    tickValueProfit: 1,
    tickValueLoss: 1,
  });
  expect(accountMoneyBasis(euroSymbol, 'USD', 3)?.currencyDigits).toBe(3);
});
