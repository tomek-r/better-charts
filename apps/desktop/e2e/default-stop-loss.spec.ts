import { expect, test } from '@playwright/test';
import { defaultStopLossPrice } from '../src/features/order-ticket/exits/defaultStopLoss';
import type { BrokerSymbol, OrderKind, QuoteSnapshot, RiskSide } from '../src/shared/bridge/types';
import { us100Instrument, us100Quote } from './helpers/us100Fixtures';

type InstrumentSizes = {
  digits?: number;
  tickSize?: string;
  pointSize?: string;
  stopsLevel?: number;
};

function instrument(sizes: InstrumentSizes = {}): BrokerSymbol {
  return us100Instrument({
    digits: sizes.digits ?? 2,
    tickSize: sizes.tickSize ?? '0.01',
    pointSize: sizes.pointSize ?? '0.01',
    stopsLevel: sizes.stopsLevel ?? 0,
  });
}

type StopScenario = {
  side?: RiskSide;
  entry?: number;
  orderKind?: OrderKind;
  instrument?: BrokerSymbol | undefined;
  quote?: QuoteSnapshot;
  range?: { min: number; max: number };
};

function stopLossPrice(scenario: StopScenario): string | undefined {
  const broker = 'instrument' in scenario ? scenario.instrument : instrument();
  return defaultStopLossPrice(
    scenario.entry ?? 100,
    scenario.side ?? 'buy',
    scenario.orderKind ?? 'limit',
    broker,
    scenario.quote,
    scenario.range,
  );
}

function expectStop(scenario: StopScenario, expected: number): void {
  expect(Number(stopLossPrice(scenario))).toBeCloseTo(expected, 8);
}

test('the default stop sits two ticks beyond a twenty-tick minimum distance', () => {
  expectStop({}, 99.78);
  expectStop({ side: 'sell' }, 100.22);
});

test('a wide broker stops level replaces the twenty-tick minimum distance', () => {
  expectStop({ instrument: instrument({ stopsLevel: 50, pointSize: '0.1' }) }, 94.98);
});

const unusableEntries = [
  { label: 'a zero entry', entry: 0 },
  { label: 'a negative entry', entry: -1 },
  { label: 'an unreadable entry', entry: Number.NaN },
];

for (const unusable of unusableEntries) {
  test(`the default stop is undefined for ${unusable.label}`, () => {
    expect(stopLossPrice({ entry: unusable.entry })).toBeUndefined();
  });
}

test('a market stop measures from the quoted side while a limit stop measures from the entry', () => {
  const quote = us100Quote('99', '99.1');
  expectStop({ orderKind: 'market', quote }, 98.78);
  expectStop({ side: 'sell', orderKind: 'market', quote }, 99.32);
  expectStop({ quote }, 99.78);
});

test('a market stop falls back to the entry when its quote side is unusable', () => {
  expectStop({ orderKind: 'market', quote: us100Quote('0', '99.1') }, 99.78);
  expectStop({ side: 'sell', orderKind: 'market', quote: us100Quote('99', '0') }, 100.22);
});

const fallbackSizeCases: { label: string; instrument: BrokerSymbol | undefined }[] = [
  { label: 'no instrument', instrument: undefined },
  { label: 'a zero tick size', instrument: instrument({ tickSize: '0' }) },
  { label: 'a negative tick size', instrument: instrument({ tickSize: '-1' }) },
  { label: 'an unreadable tick size', instrument: instrument({ tickSize: 'x' }) },
  { label: 'a zero point size', instrument: instrument({ pointSize: '0' }) },
  { label: 'a negative point size', instrument: instrument({ pointSize: '-1' }) },
  { label: 'an unreadable point size', instrument: instrument({ pointSize: 'x' }) },
];

for (const fallback of fallbackSizeCases) {
  test(`the default stop is 0.1% of the entry for ${fallback.label}`, () => {
    expectStop({ instrument: fallback.instrument }, 99.9);
  });
}

test('without usable sizes the fallback stop is a quarter of the visible range', () => {
  expectStop({ instrument: undefined, range: { min: 98, max: 102 } }, 99);
  expectStop({ side: 'sell', instrument: undefined, range: { min: 98, max: 102 } }, 101);
});

const unusableRanges = [
  { label: 'a reversed range', range: { min: 101, max: 99 } },
  { label: 'a flat range', range: { min: 100, max: 100 } },
  { label: 'an unreadable range minimum', range: { min: Number.NaN, max: 101 } },
  { label: 'an unreadable range maximum', range: { min: 99, max: Number.NaN } },
];

for (const unusable of unusableRanges) {
  test(`the 0.1% fallback survives ${unusable.label}`, () => {
    expectStop({ instrument: undefined, range: unusable.range }, 99.9);
  });
}

type RangeEdgeCase = {
  label: string;
  side: RiskSide;
  range: { min: number; max: number };
  expected?: number;
};

const rangeEdgeCases: RangeEdgeCase[] = [
  { label: 'a buy stop on the range bottom', side: 'buy', range: { min: 99.78, max: 101 } },
  { label: 'a buy stop inside the range bottom', side: 'buy', range: { min: 99.77, max: 101 }, expected: 99.78 },
  { label: 'a sell stop on the range top', side: 'sell', range: { min: 99, max: 100.22 } },
  { label: 'a sell stop inside the range top', side: 'sell', range: { min: 99, max: 100.23 }, expected: 100.22 },
];

for (const edge of rangeEdgeCases) {
  test(`a default stop at the range edge follows the range rule: ${edge.label}`, () => {
    if (edge.expected === undefined) {
      expect(stopLossPrice({ side: edge.side, range: edge.range })).toBeUndefined();
      return;
    }
    expectStop({ side: edge.side, range: edge.range }, edge.expected);
  });
}

test('an entry outside the range puts the default stop one tick inside it', () => {
  expectStop({ side: 'buy', range: { min: 90, max: 99.5 } }, 99.49);
  expectStop({ side: 'sell', range: { min: 100.5, max: 110 } }, 100.51);
});

test('without an instrument the stop steps past the distances that round back to the entry', () => {
  expectStop({ instrument: undefined, entry: 3 }, 2.99);
  expectStop({ instrument: undefined, entry: 100, range: { min: 0, max: 10 } }, 9.99);
});

type UnplaceableStop = { label: string; scenario: StopScenario };

const unplaceableStops: UnplaceableStop[] = [
  { label: 'five attempts that all round back to the entry', scenario: { instrument: undefined, entry: 2.4 } },
  {
    label: 'a zero entry inside a visible range',
    scenario: { instrument: undefined, side: 'sell', entry: 0, range: { min: 0, max: 10 } },
  },
  {
    label: 'a range out of reach of the entry',
    scenario: { instrument: undefined, side: 'sell', entry: 3, range: { min: 100, max: 100.02 } },
  },
];

for (const unplaceable of unplaceableStops) {
  test(`the default stop is undefined for ${unplaceable.label}`, () => {
    expect(stopLossPrice(unplaceable.scenario)).toBeUndefined();
  });
}

test('a wide stops level clears the entry when prices carry one digit', () => {
  const wideStops = instrument({ pointSize: '1', tickSize: '0.01', digits: 1, stopsLevel: 30 });
  expect(stopLossPrice({ side: 'sell', entry: 3, instrument: wideStops })).toBe('40.5');
});

test('whole-number prices cannot place the stop clear of a small entry', () => {
  const wholePrices = instrument({ pointSize: '1', tickSize: '0.01', digits: 0 });
  expect(stopLossPrice({ entry: 3, instrument: wholePrices })).toBeUndefined();
});
