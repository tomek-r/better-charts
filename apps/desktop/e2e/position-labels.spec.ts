import { expect, test } from '@playwright/test';
import { positionLabels } from '../src/features/tools/positions/positionLabels';
import type {
  PositionLabelInput,
  PositionLabels,
  PositionLabelSizing,
} from '../src/features/tools/positions/positionLabels';
import type { PositionMoneyRates } from '../src/features/tools/positions/positionMoney';
import type { PositionPrices } from '../src/features/tools/positions/positionLevels';
import type { PositionOutcome } from '../src/features/tools/positions/positionOutcome';

/**
 * The texts of a long and a short position's labels, worked out by hand: what the target, the stop and the
 * middle label write before the entry fills, while the position is open and once it closes at either level.
 */

/** The chart's price decimals these cases write distances with, unless a case names its own. */
const PRICE_DIGITS = 2;

/** The account, the risk it may lose and the leverage every case sizes its position from. */
const SIZING: PositionLabelSizing = {
  accountSize: 10_000,
  risk: { basis: 'percent', value: 1 },
  leverage: 30,
};

/** The broker's rates: 2 account units per 1.0 of price per lot gained, 4 lost, on a 0.01 lot step. */
const RATES: PositionMoneyRates = {
  currency: 'USD',
  currencyDigits: 2,
  profitRate: 2,
  lossRate: 4,
  volumeStep: 0.01,
};

/** A long position risking 1.0 of price to make 1.5, and the short position that mirrors it. */
const LONG: PositionPrices = { side: 'long', entry: 100, stop: 99, target: 101.5 };
const SHORT: PositionPrices = { side: 'short', entry: 100, stop: 101, target: 98 };

/** The outcome of a position whose entry has filled and that has not closed yet. */
const OPEN: PositionOutcome = { entryBarIndex: 1, close: undefined };

/** The parts of a label input a case may change; the prices are always the case's own. */
type LabelDetails = Partial<Omit<PositionLabelInput, 'prices'>>;

/** A position's three labels, normal form and unfilled unless the case says otherwise. */
function labelsOf(prices: PositionPrices, details: LabelDetails = {}): PositionLabels {
  const labels = positionLabels({
    prices,
    priceDigits: PRICE_DIGITS,
    sizing: SIZING,
    rates: RATES,
    outcome: undefined,
    currentPrice: undefined,
    form: 'normal',
    ...details,
  });
  if (labels === undefined) {
    throw new Error('the case prices write labels');
  }
  return labels;
}

test('a long position writes its target and stop with their distance, percent and account after them', () => {
  const labels = labelsOf(LONG);
  expect(labels.target).toBe('Target: 1.50 (1.500%), Amount: 10075.00 USD');
  expect(labels.stop).toBe('Stop: 1.00 (1.000%), Amount: 9900.00 USD');
});

test('a short position writes its target and stop the way its own side measures them', () => {
  const labels = labelsOf(SHORT);
  expect(labels.target).toBe('Target: 2.00 (2.000%), Amount: 10100.00 USD');
  expect(labels.stop).toBe('Stop: 1.00 (1.000%), Amount: 9900.00 USD');
});

test('the compact form keeps a target and a stop to their distance and percent', () => {
  const long = labelsOf(LONG, { form: 'compact' });
  expect(long.target).toBe('1.50 (1.500%)');
  expect(long.stop).toBe('1.00 (1.000%)');
  const short = labelsOf(SHORT, { form: 'compact' });
  expect(short.target).toBe('2.00 (2.000%)');
  expect(short.stop).toBe('1.00 (1.000%)');
});

test('a position whose entry has not filled writes its lots and its ratio alone', () => {
  const labels = labelsOf(LONG);
  expect(labels.middleLines).toEqual(['Qty: 25 lots', 'Risk/reward ratio: 1.50']);
  const compact = labelsOf(SHORT, { form: 'compact' });
  expect(compact.middleLines).toEqual(['Qty: 25 lots', '2.00']);
});

test('a filled position still open writes its open P&L at the current price', () => {
  const long = labelsOf(LONG, { outcome: OPEN, currentPrice: 100.5 });
  expect(long.middleLines[0]).toBe('Open P&L: 25.00 USD, Qty: 25 lots');
  expect(long.middleLines[1]).toBe('Risk/reward ratio: 1.50');
  const short = labelsOf(SHORT, { outcome: OPEN, currentPrice: 99 });
  expect(short.middleLines[0]).toBe('Open P&L: 50.00 USD, Qty: 25 lots');
  expect(short.middleLines[1]).toBe('Risk/reward ratio: 2.00');
});

test('a long position closed at its target writes the closed P&L at the target price', () => {
  const closedAtTarget: PositionOutcome = { entryBarIndex: 1, close: { barIndex: 3, price: 101.5 } };
  const labels = labelsOf(LONG, { outcome: closedAtTarget, currentPrice: 100 });
  expect(labels.middleLines[0]).toBe('Closed P&L: 75.00 USD, Qty: 25 lots');
  expect(labels.middleLines[1]).toBe('Risk/reward ratio: 1.50');
});

test('a long position closed at its stop writes its loss with a typographic minus', () => {
  const closedAtStop: PositionOutcome = { entryBarIndex: 1, close: { barIndex: 3, price: 99 } };
  const labels = labelsOf(LONG, { outcome: closedAtStop });
  expect(labels.middleLines[0]).toBe('Closed P&L: \u2212100.00 USD, Qty: 25 lots');
  expect(labels.middleLines[1]).toBe('Risk/reward ratio: 1.50');
});

test('a short position closed at its target and at its stop writes the same shape', () => {
  const atTarget = labelsOf(SHORT, { outcome: { entryBarIndex: 1, close: { barIndex: 3, price: 98 } } });
  expect(atTarget.middleLines[0]).toBe('Closed P&L: 100.00 USD, Qty: 25 lots');
  const atStop = labelsOf(SHORT, { outcome: { entryBarIndex: 1, close: { barIndex: 3, price: 101 } } });
  expect(atStop.middleLines[0]).toBe('Closed P&L: \u2212100.00 USD, Qty: 25 lots');
});

test('the compact middle keeps the money, the lots and the ratio alone', () => {
  const open = labelsOf(LONG, { form: 'compact', outcome: OPEN, currentPrice: 100.5 });
  expect(open.middleLines[0]).toBe('25.00 USD, 25 lots');
  expect(open.middleLines[1]).toBe('1.50');
  const closedAtStop = labelsOf(SHORT, {
    form: 'compact',
    outcome: { entryBarIndex: 1, close: { barIndex: 3, price: 101 } },
  });
  expect(closedAtStop.middleLines[0]).toBe('\u2212100.00 USD, 25 lots');
  expect(closedAtStop.middleLines[1]).toBe('2.00');
});

test('without the broker tick value the labels keep their distances and say the quantity is unknown', () => {
  const labels = labelsOf(SHORT, { rates: undefined });
  expect(labels.target).toBe('Target: 2.00 (2.000%)');
  expect(labels.stop).toBe('Stop: 1.00 (1.000%)');
  expect(labels.middleLines[0]).toBe('Quantity unknown: no broker tick value yet');
  expect(labels.middleLines[1]).toBe('Risk/reward ratio: 2.00');
  const compact = labelsOf(LONG, { rates: undefined, form: 'compact' });
  expect(compact.target).toBe('1.50 (1.500%)');
  expect(compact.middleLines[0]).toBe('Quantity unknown: no broker tick value yet');
  expect(compact.middleLines[1]).toBe('1.50');
});

test('a position below one volume step says so and leaves the money out', () => {
  const prices: PositionPrices = { side: 'long', entry: 100, stop: 99.5, target: 101 };
  const details: LabelDetails = {
    sizing: { accountSize: 12, risk: { basis: 'money', value: 10 }, leverage: 1 },
    rates: { ...RATES, volumeStep: 0.1 },
  };
  const labels = labelsOf(prices, details);
  expect(labels.target).toBe('Target: 1.00 (1.000%)');
  expect(labels.stop).toBe('Stop: 0.50 (0.500%)');
  expect(labels.middleLines[0]).toBe('Quantity below the smallest lot');
  expect(labels.middleLines[1]).toBe('Risk/reward ratio: 2.00');
});

test('distances read in the chart price decimals and money in the currency digits', () => {
  const labels = labelsOf(LONG, { priceDigits: 3, rates: { ...RATES, currencyDigits: 3 } });
  expect(labels.target).toBe('Target: 1.500 (1.500%), Amount: 10075.000 USD');
  expect(labels.stop).toBe('Stop: 1.000 (1.000%), Amount: 9900.000 USD');
});

test('a filled position with no current price says so and keeps its lots', () => {
  const labels = labelsOf(LONG, { outcome: OPEN, currentPrice: undefined });
  expect(labels.middleLines[0]).toBe('P&L unknown: no price yet, Qty: 25 lots');
  expect(labels.middleMoney).toBe('none');
  const compact = labelsOf(LONG, { form: 'compact', outcome: OPEN, currentPrice: undefined });
  expect(compact.middleLines[0]).toBe('P&L unknown: no price yet, Qty: 25 lots');
});

test('the middle label names its money a gain above or at zero and a loss below zero', () => {
  expect(labelsOf(LONG, { outcome: OPEN, currentPrice: 100.5 }).middleMoney).toBe('gain');
  expect(labelsOf(LONG, { outcome: OPEN, currentPrice: 100 }).middleMoney).toBe('gain');
  const closedAtStop: PositionOutcome = { entryBarIndex: 1, close: { barIndex: 3, price: 99 } };
  expect(labelsOf(LONG, { outcome: closedAtStop }).middleMoney).toBe('loss');
  expect(labelsOf(SHORT, { outcome: { entryBarIndex: 1, close: { barIndex: 3, price: 98 } } }).middleMoney).toBe(
    'gain',
  );
});

test('the middle label names no money while no money is shown', () => {
  expect(labelsOf(LONG).middleMoney).toBe('none');
  expect(labelsOf(LONG, { rates: undefined }).middleMoney).toBe('none');
  const belowLot = labelsOf(
    { side: 'long', entry: 100, stop: 99.5, target: 101 },
    {
      sizing: { accountSize: 12, risk: { basis: 'money', value: 10 }, leverage: 1 },
      rates: { ...RATES, volumeStep: 0.1 },
    },
  );
  expect(belowLot.middleMoney).toBe('none');
});

test('a position whose prices cannot be written has no labels', () => {
  const input: PositionLabelInput = {
    prices: { ...LONG, entry: 0 },
    priceDigits: PRICE_DIGITS,
    sizing: SIZING,
    rates: RATES,
    outcome: undefined,
    currentPrice: undefined,
    form: 'normal',
  };
  expect(positionLabels(input)).toBeUndefined();
});
