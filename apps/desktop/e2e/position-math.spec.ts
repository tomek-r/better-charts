import { expect, test } from '@playwright/test';
import {
  holdEntry,
  holdStop,
  holdTarget,
  levelPercent,
  newPositionPrices,
  newPositionRightEdge,
  rewardRiskRatio,
  roundToTick,
} from '../src/features/tools/positions/positionLevels';
import type { PositionPrices } from '../src/features/tools/positions/positionLevels';
import {
  accountAfterLevel,
  moveMoney,
  positionMoneyRates,
  positionQuantity,
  riskAmount,
} from '../src/features/tools/positions/positionMoney';
import type { PositionMoneyRates, PositionRisk } from '../src/features/tools/positions/positionMoney';
import { positionOutcome } from '../src/features/tools/positions/positionOutcome';
import type { BarAt, PriceBar } from '../src/features/tools/positions/positionOutcome';
import type { BrokerSymbol } from '../src/shared/bridge/types';

/**
 * The arithmetic a long and a short position are drawn and sized by, worked out by hand: the levels a new
 * position starts at, the bars its entry and close fall on, the lots its risk and leverage allow, and the
 * money a move to its stop or its target makes.
 */

/** The tick the level cases round to: an exact fraction, so every expected price is exact. */
const LEVEL_TICK = 0.25;

/** The account a position is sized against unless its case names its own. */
const ACCOUNT_SIZE = 10_000;

/** A broker symbol whose tick weighs 1 account unit of profit and 2 of loss, on the volume step a case names. */
function symbolOf(volumeStep: string): BrokerSymbol {
  return {
    tickSize: '0.5',
    tickValueCurrency: 'USD',
    tickValueProfit: '1',
    tickValueLoss: '2',
    volumeStep,
  } as unknown as BrokerSymbol;
}

/** The money rates of that symbol: 2 account units per 1.0 of price per lot gained, 4 lost. */
function ratesOf(volumeStep: string): PositionMoneyRates {
  const rates = positionMoneyRates(symbolOf(volumeStep), 'USD');
  if (rates === undefined) {
    throw new Error(`a symbol with volume step ${volumeStep} carries no money rates`);
  }
  return rates;
}

const FINE_STEP_RATES = ratesOf('0.01');
const TENTH_STEP_RATES = ratesOf('0.1');

/** A long position that risks 1.0 of price to make 1.5, and a short position that mirrors it. */
const LONG: PositionPrices = { side: 'long', entry: 100, stop: 99, target: 101.5 };
const SHORT: PositionPrices = { side: 'short', entry: 100, stop: 101, target: 98 };

/** A chart holding the bars a case gives, by index: every index the case leaves out holds no bar. */
function chartOf(bars: readonly (PriceBar | undefined)[]): BarAt {
  return (index) => bars[index];
}

test('a price rounds to the nearest tick', () => {
  expect(roundToTick(1.36, LEVEL_TICK)).toBe(1.25);
  expect(roundToTick(1.375, LEVEL_TICK)).toBe(1.5);
  expect(roundToTick(100, LEVEL_TICK)).toBe(100);
});

test('a price that rounds away or is not a price has no tick', () => {
  expect(roundToTick(0.1, LEVEL_TICK)).toBeUndefined();
  expect(roundToTick(0, LEVEL_TICK)).toBeUndefined();
  expect(roundToTick(1, 0)).toBeUndefined();
  expect(roundToTick(Number.NaN, LEVEL_TICK)).toBeUndefined();
});

test('a new long position puts its stop and target 20 percent of the visible range away', () => {
  expect(newPositionPrices('long', 100, 2, LEVEL_TICK)).toEqual({
    side: 'long',
    entry: 100,
    stop: 99.5,
    target: 100.5,
  });
});

test('a new short position puts its stop above and its target below its entry', () => {
  expect(newPositionPrices('short', 100, 2, LEVEL_TICK)).toEqual({
    side: 'short',
    entry: 100,
    stop: 100.5,
    target: 99.5,
  });
});

test('a new position keeps its entry on a tick and its levels a tick away at the nearest', () => {
  expect(newPositionPrices('long', 100.3, 2, LEVEL_TICK)).toEqual({
    side: 'long',
    entry: 100.25,
    stop: 99.75,
    target: 100.75,
  });
  expect(newPositionPrices('long', 100, 0.5, LEVEL_TICK)).toEqual({
    side: 'long',
    entry: 100,
    stop: 99.75,
    target: 100.25,
  });
  expect(newPositionPrices('long', 100, 0, LEVEL_TICK)).toBeUndefined();
});

test('a stop is held on its side of the entry', () => {
  expect(holdStop('long', 100, 100.1, LEVEL_TICK)).toBe(99.75);
  expect(holdStop('long', 100, 98, LEVEL_TICK)).toBe(98);
  expect(holdStop('short', 100, 99, LEVEL_TICK)).toBe(100.25);
  expect(holdStop('short', 100, 104, LEVEL_TICK)).toBe(104);
});

test('a target is held on its side of the entry', () => {
  expect(holdTarget('long', 100, 99.9, LEVEL_TICK)).toBe(100.25);
  expect(holdTarget('long', 100, 101.1, LEVEL_TICK)).toBe(101);
  expect(holdTarget('short', 100, 100.2, LEVEL_TICK)).toBe(99.75);
});

test('an entry is held at least one tick inside the stop and the target', () => {
  expect(holdEntry('long', 110, 99, 101, LEVEL_TICK)).toBe(100.75);
  expect(holdEntry('long', 90, 99, 101, LEVEL_TICK)).toBe(99.25);
  expect(holdEntry('short', 90, 101, 99, LEVEL_TICK)).toBe(99.25);
  expect(holdEntry('short', 200, 101, 99, LEVEL_TICK)).toBe(100.75);
  expect(holdEntry('long', 100, 99, 101, LEVEL_TICK)).toBe(100);
});

test('an entry has nowhere to sit when the levels leave no room', () => {
  expect(holdEntry('long', 100, 99, 99.25, LEVEL_TICK)).toBeUndefined();
});

test('a new position ends 15 percent of the visible bars right of its entry, at least three', () => {
  expect(newPositionRightEdge(10, 100)).toBe(25);
  expect(newPositionRightEdge(10, 40)).toBe(16);
  expect(newPositionRightEdge(10, 20)).toBe(13);
  expect(newPositionRightEdge(4, 10)).toBe(7);
});

test('a right edge needs a whole bar index and whole visible bars', () => {
  expect(newPositionRightEdge(-1, 40)).toBeUndefined();
  expect(newPositionRightEdge(10, 0)).toBeUndefined();
  expect(newPositionRightEdge(10, 40.5)).toBeUndefined();
});

test('a position pays its target a set number of times over its stop', () => {
  expect(rewardRiskRatio(100, 99, 103)).toBe(3);
  expect(rewardRiskRatio(100, 101, 97)).toBe(3);
  expect(rewardRiskRatio(100, 100, 103)).toBeUndefined();
  expect(rewardRiskRatio(0, 99, 103)).toBeUndefined();
});

test('a level reads as a percentage of the entry', () => {
  expect(levelPercent(100, 103)).toBe(3);
  expect(levelPercent(100, 97)).toBe(3);
  expect(levelPercent(200, 250)).toBe(25);
  expect(levelPercent(0, 5)).toBeUndefined();
  expect(levelPercent(100, -3)).toBeUndefined();
});

test('a broker symbol prices a 1.0 move per lot for profit and for loss', () => {
  expect(positionMoneyRates(symbolOf('0.01'), 'USD')).toEqual({
    currency: 'USD',
    currencyDigits: 2,
    profitRate: 2,
    lossRate: 4,
    volumeStep: 0.01,
  });
  expect(positionMoneyRates(symbolOf('0.01'), 'USD', 3)?.currencyDigits).toBe(3);
});

test('money rates need the account currency and a volume step', () => {
  expect(positionMoneyRates(symbolOf('0.01'), 'EUR')).toBeUndefined();
  expect(positionMoneyRates(undefined, 'USD')).toBeUndefined();
  expect(positionMoneyRates(symbolOf('0'), 'USD')).toBeUndefined();
});

test('a risk is a share of the account in percent or the money itself, never more', () => {
  expect(riskAmount(ACCOUNT_SIZE, { basis: 'percent', value: 1 })).toBe(100);
  expect(riskAmount(ACCOUNT_SIZE, { basis: 'money', value: 250 })).toBe(250);
  expect(riskAmount(1_000, { basis: 'money', value: 5_000 })).toBe(1_000);
  expect(riskAmount(1_000, { basis: 'percent', value: 500 })).toBe(1_000);
});

test('a risk that is not positive or not priced leaves no amount', () => {
  expect(riskAmount(0, { basis: 'percent', value: 1 })).toBeUndefined();
  expect(riskAmount(ACCOUNT_SIZE, { basis: 'percent', value: 0 })).toBeUndefined();
  expect(riskAmount(ACCOUNT_SIZE, { basis: 'money', value: Number.NaN })).toBeUndefined();
  const unknownBasis = { basis: 'lots', value: 1 } as unknown as PositionRisk;
  expect(riskAmount(ACCOUNT_SIZE, unknownBasis)).toBeUndefined();
});

test('a position is sized by the risk it may lose', () => {
  const sizing = { entry: 100, stop: 99, accountSize: ACCOUNT_SIZE, leverage: 30, riskMoney: 200 };
  expect(positionQuantity(sizing, FINE_STEP_RATES)).toBe(50);
});

test('a position is sized by the leverage when that binds first', () => {
  const sizing = { entry: 100, stop: 99.5, accountSize: ACCOUNT_SIZE, leverage: 1, riskMoney: 100 };
  expect(positionQuantity(sizing, FINE_STEP_RATES)).toBe(25);
});

test('a whole number of volume steps keeps its step despite float noise', () => {
  const sizing = { entry: 100, stop: 99.5, accountSize: 120, leverage: 1, riskMoney: 100 };
  expect(positionQuantity(sizing, TENTH_STEP_RATES)).toBe(0.3);
});

test('a position too small for one volume step is left undefined', () => {
  const sizing = { entry: 100, stop: 99.5, accountSize: 12, leverage: 1, riskMoney: 10 };
  expect(positionQuantity(sizing, TENTH_STEP_RATES)).toBeUndefined();
});

test('a quantity with a missing input leaves no lots', () => {
  const sizing = { entry: 100, stop: 99, accountSize: ACCOUNT_SIZE, leverage: 30, riskMoney: 200 };
  expect(positionQuantity({ ...sizing, entry: 0 }, FINE_STEP_RATES)).toBeUndefined();
  expect(positionQuantity({ ...sizing, stop: 100 }, FINE_STEP_RATES)).toBeUndefined();
  expect(positionQuantity({ ...sizing, leverage: 0 }, FINE_STEP_RATES)).toBeUndefined();
  expect(positionQuantity(sizing, { ...FINE_STEP_RATES, lossRate: 0 })).toBeUndefined();
});

test('a long position gains at the profit rate and loses at the loss rate', () => {
  expect(moveMoney(LONG, 101.5, 20, FINE_STEP_RATES)).toBe(60);
  expect(moveMoney(LONG, 99, 20, FINE_STEP_RATES)).toBe(-80);
  expect(accountAfterLevel(ACCOUNT_SIZE, LONG, 101.5, 20, FINE_STEP_RATES)).toBe(10_060);
  expect(accountAfterLevel(ACCOUNT_SIZE, LONG, 99, 20, FINE_STEP_RATES)).toBe(9_920);
});

test('a short position gains as the price falls and loses as it rises', () => {
  expect(moveMoney(SHORT, 98, 20, FINE_STEP_RATES)).toBe(80);
  expect(moveMoney(SHORT, 101, 20, FINE_STEP_RATES)).toBe(-80);
  expect(accountAfterLevel(ACCOUNT_SIZE, SHORT, 98, 20, FINE_STEP_RATES)).toBe(10_080);
});

test('a move to a level that is not a price leaves no money', () => {
  expect(moveMoney(LONG, 0, 20, FINE_STEP_RATES)).toBeUndefined();
  expect(moveMoney(LONG, 101.5, 0, FINE_STEP_RATES)).toBeUndefined();
  expect(moveMoney(LONG, 101.5, 20, { ...FINE_STEP_RATES, lossRate: 0 })).toBeUndefined();
  expect(accountAfterLevel(0, LONG, 101.5, 20, FINE_STEP_RATES)).toBeUndefined();
});

test('a long position opens on the first bar holding its entry and closes on the target', () => {
  const barAt = chartOf([
    { high: 99.9, low: 98.5 },
    { high: 100.5, low: 99.5 },
    { high: 100.2, low: 99.8 },
    { high: 101.6, low: 100 },
    { high: 101.8, low: 100.5 },
  ]);
  expect(positionOutcome(LONG, 1, 4, barAt)).toEqual({
    entryBarIndex: 1,
    close: { barIndex: 3, price: 101.5 },
  });
});

test('a bar reaching the stop and the target at once counts as the stop', () => {
  const barAt = chartOf([
    { high: 100.4, low: 99.6 },
    { high: 102, low: 98 },
  ]);
  expect(positionOutcome(LONG, 0, 1, barAt)).toEqual({
    entryBarIndex: 0,
    close: { barIndex: 1, price: 99 },
  });
});

test('a bar with no data neither opens nor closes a position', () => {
  const barAt = chartOf([
    undefined,
    { high: 100.5, low: 99.5 },
    undefined,
    { high: 100.2, low: 99.8 },
    { high: 100.1, low: 98.9 },
  ]);
  expect(positionOutcome(LONG, 0, 4, barAt)).toEqual({
    entryBarIndex: 1,
    close: { barIndex: 4, price: 99 },
  });
});

test('a position opens before its right edge and can close on it', () => {
  const entryOnlyOnTheRightEdge = chartOf([
    { high: 99.5, low: 99 },
    { high: 100.5, low: 99.6 },
  ]);
  expect(positionOutcome(LONG, 0, 1, entryOnlyOnTheRightEdge)).toBeUndefined();
  const closesOnTheRightEdge = chartOf([
    { high: 100.4, low: 99.6 },
    { high: 100, low: 98.4 },
  ]);
  expect(positionOutcome(LONG, 0, 1, closesOnTheRightEdge)).toEqual({
    entryBarIndex: 0,
    close: { barIndex: 1, price: 99 },
  });
});

test('a position whose bars reach neither level stays open', () => {
  const barAt = chartOf([
    { high: 100.4, low: 99.6 },
    { high: 100.6, low: 99.7 },
    { high: 100.8, low: 99.8 },
  ]);
  expect(positionOutcome(LONG, 0, 2, barAt)).toEqual({ entryBarIndex: 0, close: undefined });
});

test('a short position closes on its stop above and on its target below', () => {
  const stopped = chartOf([
    { high: 100.2, low: 99.8 },
    { high: 101.4, low: 100.4 },
  ]);
  expect(positionOutcome(SHORT, 0, 1, stopped)).toEqual({ entryBarIndex: 0, close: { barIndex: 1, price: 101 } });
  const targeted = chartOf([
    { high: 100.2, low: 99.8 },
    { high: 100.1, low: 98 },
  ]);
  expect(positionOutcome(SHORT, 0, 1, targeted)).toEqual({ entryBarIndex: 0, close: { barIndex: 1, price: 98 } });
});

test('an outcome without usable prices or bars is undefined', () => {
  const barAt = chartOf([{ high: 100.4, low: 99.6 }]);
  expect(positionOutcome({ ...LONG, entry: 0 }, 0, 1, barAt)).toBeUndefined();
  expect(positionOutcome(LONG, 1, 1, barAt)).toBeUndefined();
  expect(positionOutcome(LONG, -1, 2, barAt)).toBeUndefined();
  expect(positionOutcome(LONG, 0, 1.5, barAt)).toBeUndefined();
});
