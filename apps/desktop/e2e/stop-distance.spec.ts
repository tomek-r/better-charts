import { expect, test } from '@playwright/test';
import { stopDistanceGuard, type StopDistanceGuard } from '../src/features/order-ticket/exits/stopDistance';
import type { BrokerSymbol, OrderKind, QuoteSnapshot, RiskSide } from '../src/shared/bridge/types';
import { us100Instrument, us100Quote } from './helpers/us100Fixtures';

const DEFAULT_SIZES = { digits: 2, tickSize: '1', pointSize: '1', stopsLevel: 0 };

type InstrumentSizes = Partial<typeof DEFAULT_SIZES>;

function brokerInstrument(sizes: InstrumentSizes = {}): BrokerSymbol {
  return us100Instrument({
    digits: sizes.digits ?? DEFAULT_SIZES.digits,
    tickSize: sizes.tickSize ?? DEFAULT_SIZES.tickSize,
    pointSize: sizes.pointSize ?? DEFAULT_SIZES.pointSize,
    stopsLevel: sizes.stopsLevel ?? DEFAULT_SIZES.stopsLevel,
  });
}

type GuardScenario = {
  side?: RiskSide;
  orderKind?: OrderKind;
  entry?: string;
  limitPrice?: string;
  stopLoss?: string;
  takeProfit?: string;
  quote?: QuoteSnapshot;
  instrument?: BrokerSymbol | undefined;
};

function guard(scenario: GuardScenario): StopDistanceGuard | undefined {
  const broker = 'instrument' in scenario ? scenario.instrument : brokerInstrument();
  const entry = scenario.entry ?? '100';
  // A limit order prices from its limit level, which mirrors the entry unless the scenario overrides it.
  const limitPrice = scenario.limitPrice ?? entry;
  return stopDistanceGuard(
    broker,
    scenario.side ?? 'buy',
    entry,
    scenario.stopLoss ?? '',
    scenario.takeProfit ?? '',
    scenario.quote,
    scenario.orderKind ?? 'limit',
    limitPrice,
  );
}

function expectNeitherFlag(outcome: StopDistanceGuard | undefined): void {
  expect(outcome).toEqual({ slTooClose: false, tpTooClose: false, reason: undefined });
}

test('a sell stop at the quote is inside a wide stops level', () => {
  const outcome = guard({
    side: 'sell',
    orderKind: 'market',
    entry: '98',
    stopLoss: '98',
    quote: us100Quote('98', '98'),
    instrument: brokerInstrument({ stopsLevel: 30 }),
  });
  expect(outcome).toEqual({ slTooClose: true, tpTooClose: false, reason: undefined });
});

type TooCloseTakeProfit = { label: string; orderKind: OrderKind; limitPrice: string; reason: string };

const tooCloseTakeProfits: TooCloseTakeProfit[] = [
  {
    label: 'a market take profit measured from the bid',
    orderKind: 'market',
    limitPrice: '',
    reason: 'take_profit too close: distance −4 pts, required >= 20 pts (20 ticks margin)',
  },
  {
    label: 'a limit take profit measured from the limit price',
    orderKind: 'limit',
    limitPrice: '102',
    reason: 'take_profit too close: distance 0 pts, required >= 20 pts (20 ticks margin)',
  },
];

for (const takeProfitCase of tooCloseTakeProfits) {
  test(`a sell take profit reports its distance: ${takeProfitCase.label}`, () => {
    const outcome = guard({
      side: 'sell',
      orderKind: takeProfitCase.orderKind,
      entry: '102',
      limitPrice: takeProfitCase.limitPrice,
      takeProfit: '102',
      quote: us100Quote('98', '102'),
    });
    expect(outcome).toEqual({ slTooClose: false, tpTooClose: true, reason: takeProfitCase.reason });
  });
}

type IncompleteQuote = { label: string; quote: QuoteSnapshot };

const incompleteQuotes: IncompleteQuote[] = [
  { label: 'a missing bid', quote: us100Quote('', '102') },
  { label: 'a missing ask', quote: us100Quote('102', '') },
];

for (const incomplete of incompleteQuotes) {
  test(`a market stop falls back to the entry with ${incomplete.label}`, () => {
    const outcome = guard({
      orderKind: 'market',
      entry: '100',
      stopLoss: '100.2',
      quote: incomplete.quote,
    });
    expect(outcome?.slTooClose).toBe(true);
  });
}

type DistantStop = { label: string; side: RiskSide; entry: string; stopLoss: string };

const distantStops: DistantStop[] = [
  { label: 'a buy stop below its limit price', side: 'buy', entry: '99.8', stopLoss: '98' },
  { label: 'a sell stop above its limit price', side: 'sell', entry: '98', stopLoss: '99.8' },
];

for (const distant of distantStops) {
  test(`a stop more than twenty ticks away is left alone: ${distant.label}`, () => {
    const outcome = guard({
      side: distant.side,
      entry: distant.entry,
      stopLoss: distant.stopLoss,
      instrument: brokerInstrument({ tickSize: '0.01' }),
    });
    expectNeitherFlag(outcome);
  });
}

type UncheckedLevels = { label: string; scenario: GuardScenario };

const uncheckedLevels: UncheckedLevels[] = [
  { label: 'a blank stop and a blank take profit', scenario: {} },
  { label: 'a blank entry', scenario: { entry: '', limitPrice: '100', stopLoss: '100' } },
  {
    label: 'a stop_limit order without a limit price',
    scenario: { orderKind: 'stop_limit', stopLoss: '100', limitPrice: '' },
  },
  {
    label: 'a stop_limit stop far below its limit price',
    scenario: { orderKind: 'stop_limit', stopLoss: '100', limitPrice: '150' },
  },
];

for (const unchecked of uncheckedLevels) {
  test(`the guard passes without a measurable level: ${unchecked.label}`, () => {
    expectNeitherFlag(guard(unchecked.scenario));
  });
}

test('a stop_limit stop inside the minimum of its limit price is too close', () => {
  const outcome = guard({ orderKind: 'stop_limit', stopLoss: '140', limitPrice: '150' });
  expect(outcome?.slTooClose).toBe(true);
});

type ToleranceBoundary = { label: string; stopLoss: string; slTooClose: boolean };

const toleranceBoundaries: ToleranceBoundary[] = [
  { label: 'exactly at the minimum plus the tolerance', stopLoss: '107.99999999999988631316', slTooClose: true },
  { label: 'past the minimum plus the tolerance', stopLoss: '107.9999', slTooClose: false },
];

for (const boundary of toleranceBoundaries) {
  test(`a buy stop ${boundary.label} is too close: ${boundary.slTooClose}`, () => {
    expect(guard({ entry: '128', stopLoss: boundary.stopLoss })?.slTooClose).toBe(boundary.slTooClose);
  });
}

type UnusableInstrument = { label: string; instrument: BrokerSymbol | undefined };

const unusableInstruments: UnusableInstrument[] = [
  { label: 'no instrument', instrument: undefined },
  { label: 'an unreadable point size', instrument: brokerInstrument({ pointSize: 'x' }) },
  { label: 'a zero tick size', instrument: brokerInstrument({ tickSize: '0' }) },
];

for (const unusable of unusableInstruments) {
  test(`the guard is undefined with ${unusable.label}`, () => {
    expect(guard({ instrument: unusable.instrument, stopLoss: '100' })).toBeUndefined();
  });
}
