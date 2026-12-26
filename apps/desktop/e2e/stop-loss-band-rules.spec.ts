import { expect, test } from '@playwright/test';
import { deriveStopLossBand, type StopLossBandInput } from '../src/features/order-ticket/stagedOrder/stopLossBand';
import type { BrokerSymbol } from '../src/shared/bridge/types';
import { brokerSymbolFixture } from './helpers/tauriStub';

// US100-like CFD: 0.01 tick and point, 0.01 per tick (1 USD per price unit per lot), 0.1 minimum lot.
const us100: BrokerSymbol = {
  ...brokerSymbolFixture('US100', 'US Tech 100'),
  digits: 2,
  tickSize: '0.01',
  pointSize: '0.01',
  stopsLevel: 0,
  tickValueProfit: '0.01',
  tickValueLoss: '0.01',
  volumeMin: '0.1',
  volumeMax: '100',
};

type BandInputOverrides = Pick<Partial<StopLossBandInput>, 'entry' | 'limitPrice' | 'orderKind'> & {
  instrument?: BrokerSymbol;
};

/** A USD equity-mode limit buy risking 6.25 USD at a 20000 entry, with only what a spec overrides. */
function bandInput(input: BandInputOverrides = {}): StopLossBandInput {
  return {
    instrument: input.instrument ?? us100,
    account: { currency: 'USD', currencyDigits: 2 },
    unitsMode: 'equity',
    riskBudget: '6.25',
    side: 'buy',
    orderKind: input.orderKind ?? 'limit',
    entry: input.entry ?? '20000',
    limitPrice: input.limitPrice ?? '',
    quote: undefined,
  };
}

/** 20 ticks of 0.01 sit the nearest stop 0.21 under the 20000 entry; the budget reaches 62.5 points. */
function expectTwentyTickFloor(band: ReturnType<typeof deriveStopLossBand>): void {
  expect(band?.nearPrice).toBeCloseTo(19999.79, 8);
  expect(band?.farPrice).toBeCloseTo(19937.5, 8);
}

/** The band of a symbol on a 500-point stops level, which only a point size in use lifts. */
function bandOnHighStopsLevel(symbol: BrokerSymbol): ReturnType<typeof deriveStopLossBand> {
  return deriveStopLossBand(bandInput({ instrument: { ...symbol, stopsLevel: 500 } }));
}

test('a point size in use lifts the nearest stop above the 20-tick floor', () => {
  // 500 points x 0.01 = 5.00, which the guard has to clear by a tick: 20000 - 5.01.
  const band = bandOnHighStopsLevel(us100);
  expect(band?.nearPrice).toBeCloseTo(19994.99, 8);
  expect(band?.farPrice).toBeCloseTo(19937.5, 8);
});

const unusablePointSizes = [
  { label: 'a zero point size', pointSize: '0' },
  { label: 'a blank point size', pointSize: '' },
  { label: 'a negative point size', pointSize: '-0.01' },
  { label: 'an unreadable point size', pointSize: 'x' },
  { label: 'an unbounded point size', pointSize: 'Infinity' },
];

for (const pointSizeCase of unusablePointSizes) {
  test(`${pointSizeCase.label} leaves the 20-tick floor`, () => {
    expectTwentyTickFloor(bandOnHighStopsLevel({ ...us100, pointSize: pointSizeCase.pointSize }));
  });
}

test('a zero point size is never multiplied into a non-finite stops level', () => {
  // 0 x Infinity is NaN, so an unusable point size has to leave the stops level alone.
  const band = deriveStopLossBand(
    bandInput({ instrument: { ...us100, pointSize: '0', stopsLevel: Number.POSITIVE_INFINITY } }),
  );
  expectTwentyTickFloor(band);
});

const blankReferences: { label: string; fields: BandInputOverrides }[] = [
  { label: 'a blank entry', fields: { entry: '' } },
  { label: 'a whitespace-only entry', fields: { entry: '   ' } },
  { label: 'a blank stop_limit limit price', fields: { orderKind: 'stop_limit', limitPrice: '   ' } },
];

for (const referenceCase of blankReferences) {
  test(`${referenceCase.label} adds no band`, () => {
    expect(deriveStopLossBand(bandInput(referenceCase.fields))).toBeUndefined();
  });
}

test('a padded entry reference prices the band like the bare number', () => {
  expectTwentyTickFloor(deriveStopLossBand(bandInput({ entry: ' 20000 ' })));
});
