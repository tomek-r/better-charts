import { expect, test } from '@playwright/test';

import { isPriceSwapDisabled, priceToTicks, tickSizeOf } from '../src/features/order-ticket/pricing/priceTicks';
import type { BrokerSymbol, OrderKind } from '../src/shared/bridge/types';

type TickSizeCase = {
  name: string;
  instrument: BrokerSymbol | undefined;
  tickSize: number;
  tickKnown: boolean;
};

type PriceMode = 'offset' | 'absolute';

type SwapCase = {
  name: string;
  orderKind: OrderKind;
  priceMode: PriceMode;
  hasQuote: boolean;
  tickKnown: boolean;
  swapDisabled: boolean;
};

type TicksCase = {
  name: string;
  price: string;
  entry: string;
  tickSize: number;
  expected: string;
};

function brokerSymbol(tickSize: string): BrokerSymbol {
  return {
    symbol: 'EURUSD',
    description: 'Euro vs US Dollar',
    digits: 5,
    tickSize,
    pointSize: '0.00001',
    contractSize: '100000',
    volumeMin: '0.01',
    volumeMax: '100',
    volumeStep: '0.01',
    stopsLevel: 0,
    freezeLevel: 0,
    fillingMode: 1,
    orderMode: 15,
    expirationMode: 0,
    tradeExecution: 2,
    tradeMode: 4,
  };
}

function priceSwap(
  name: string,
  orderKind: OrderKind,
  priceMode: PriceMode,
  hasQuote: boolean,
  tickKnown: boolean,
  swapDisabled: boolean,
): SwapCase {
  return { name, orderKind, priceMode, hasQuote, tickKnown, swapDisabled };
}

const tickSizeCases: TickSizeCase[] = [
  { name: 'tick size above zero', instrument: brokerSymbol('0.01'), tickSize: 0.01, tickKnown: true },
  { name: 'tick size of zero', instrument: brokerSymbol('0'), tickSize: 0, tickKnown: false },
  { name: 'negative tick size', instrument: brokerSymbol('-0.01'), tickSize: -0.01, tickKnown: false },
  { name: 'infinite tick size', instrument: brokerSymbol('Infinity'), tickSize: Infinity, tickKnown: false },
  { name: 'no instrument', instrument: undefined, tickSize: NaN, tickKnown: false },
  { name: 'non-numeric tick size', instrument: brokerSymbol('x'), tickSize: NaN, tickKnown: false },
];

const priceSwapCases: SwapCase[] = [
  priceSwap('market order on an offset price', 'market', 'offset', true, true, true),
  priceSwap('market order on an absolute price', 'market', 'absolute', true, true, true),
  priceSwap('absolute price without a quote', 'limit', 'absolute', false, true, true),
  priceSwap('absolute price without a tick size', 'limit', 'absolute', true, false, true),
  priceSwap('absolute price with a quote and a tick size', 'limit', 'absolute', true, true, false),
  priceSwap('offset price without a quote', 'limit', 'offset', false, true, false),
  priceSwap('offset price without a tick size', 'limit', 'offset', true, false, false),
  priceSwap('offset price with a quote and a tick size', 'limit', 'offset', true, true, false),
];

const ticksCases: TicksCase[] = [
  { name: 'value above entry', price: '100.5', entry: '100', tickSize: 0.25, expected: '2' },
  { name: 'value below entry', price: '99.5', entry: '100', tickSize: 0.25, expected: '2' },
  { name: 'value level with entry', price: '100', entry: '100', tickSize: 0.25, expected: '0' },
  { name: 'whole unit above entry', price: '101', entry: '100', tickSize: 0.25, expected: '4' },
  { name: 'value rounds down to a tick', price: '100.6', entry: '100', tickSize: 0.25, expected: '2' },
  { name: 'value rounds up to a tick', price: '100.7', entry: '100', tickSize: 0.25, expected: '3' },
  { name: 'padded value above entry', price: ' 100.5 ', entry: '100', tickSize: 0.25, expected: '2' },
  { name: 'blank price', price: '', entry: '100', tickSize: 0.25, expected: '' },
  { name: 'whitespace price', price: '   ', entry: '100', tickSize: 0.25, expected: '' },
  { name: 'non-numeric price', price: 'x', entry: '100', tickSize: 0.25, expected: '' },
  { name: 'infinite price', price: 'Infinity', entry: '100', tickSize: 0.25, expected: '' },
  { name: 'zero price', price: '0', entry: '100', tickSize: 0.25, expected: '' },
  { name: 'negative price', price: '-1', entry: '100', tickSize: 0.25, expected: '' },
  { name: 'non-numeric entry', price: '100.5', entry: 'x', tickSize: 0.25, expected: '' },
  { name: 'infinite entry', price: '100.5', entry: 'Infinity', tickSize: 0.25, expected: '' },
  { name: 'zero entry', price: '100.5', entry: '0', tickSize: 0.25, expected: '' },
  { name: 'negative entry', price: '100.5', entry: '-5', tickSize: 0.25, expected: '' },
];

test('tickSizeOf reads the tick size and marks it known only above zero', () => {
  for (const tickCase of tickSizeCases) {
    const tick = tickSizeOf(tickCase.instrument);
    // Object.is so a missing or non-numeric tick size compares equal to the expected NaN.
    expect(Object.is(tick.tickSize, tickCase.tickSize), `${tickCase.name} tick size`).toBe(true);
    expect(tick.tickKnown, `${tickCase.name} tick known`).toBe(tickCase.tickKnown);
  }
});

test('isPriceSwapDisabled disables the swap for market orders or an absolute price it cannot convert', () => {
  for (const swapCase of priceSwapCases) {
    expect(isPriceSwapDisabled(swapCase), swapCase.name).toBe(swapCase.swapDisabled);
  }
});

test('priceToTicks converts a price to whole ticks from the entry price', () => {
  for (const ticksCase of ticksCases) {
    const ticks = priceToTicks(ticksCase.price, true, 'limit', ticksCase.entry, '', ticksCase.tickSize);
    expect(ticks, ticksCase.name).toBe(ticksCase.expected);
  }
});

test('priceToTicks returns nothing while the tick size is unknown', () => {
  expect(priceToTicks('100.5', false, 'limit', '100', '', 0.25)).toBe('');
});

test('priceToTicks measures a stop limit order from its limit price', () => {
  expect(priceToTicks('100.5', true, 'stop_limit', '99', '100', 0.25)).toBe('2');
});
