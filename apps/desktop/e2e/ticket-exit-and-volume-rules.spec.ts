import { expect, test } from '@playwright/test';
import { stopDistanceGuard } from '../src/features/order-ticket/exits/stopDistance';
import { isLimitPriceValid } from '../src/features/order-ticket/pricing/orderEntryPrice';
import { orderVolumeIssue } from '../src/features/order-ticket/sizing/volumeRules';
import type { BrokerSymbol, OrderKind, QuoteSnapshot, RiskSide } from '../src/shared/bridge/types';
import { riskRewardRatio } from '../src/shared/trading/riskReward';
import { brokerSymbolFixture } from './helpers/tauriStub';

const instrumentSizes = {
  tickSize: '0.01',
  pointSize: '0.01',
  stopsLevel: 0,
  volumeMin: '0.01',
  volumeMax: '100',
  volumeStep: '0.01',
};
type InstrumentSizes = typeof instrumentSizes;

// US100-like instrument: a 0.01 tick and point size leave 20 ticks of margin as a 0.20 minimum stop distance.
function ticketInstrument(sizes: Partial<InstrumentSizes> = {}): BrokerSymbol {
  return brokerSymbolFixture('US100', 'US Tech 100', {
    tickSize: sizes.tickSize ?? instrumentSizes.tickSize,
    pointSize: sizes.pointSize ?? instrumentSizes.pointSize,
    stopsLevel: sizes.stopsLevel ?? instrumentSizes.stopsLevel,
    volumeMin: sizes.volumeMin ?? instrumentSizes.volumeMin,
    volumeMax: sizes.volumeMax ?? instrumentSizes.volumeMax,
    volumeStep: sizes.volumeStep ?? instrumentSizes.volumeStep,
  });
}

const ticket = ticketInstrument();

function quoteOf(bid: string, ask: string): QuoteSnapshot {
  return { symbol: 'US100', timeMs: 0, bid, ask, last: bid, volume: 0, volumeReal: '0', flags: 0 };
}

test('the stop distance guard is disabled without a usable instrument size', () => {
  expect(stopDistanceGuard(undefined, 'buy', '100', '99', '101', undefined, 'market', '')).toBeUndefined();
  const unreadableSizes: Partial<InstrumentSizes>[] = [
    { pointSize: '0' },
    { pointSize: '-1' },
    { pointSize: 'x' },
    { tickSize: '0' },
    { tickSize: '-1' },
    { tickSize: 'x' },
  ];
  for (const unreadable of unreadableSizes) {
    expect(
      stopDistanceGuard(ticketInstrument(unreadable), 'buy', '100', '99', '101', undefined, 'market', ''),
    ).toBeUndefined();
  }
});

test('a broker stops level sets the minimum stop distance above the 20-tick margin', () => {
  // 50 x 0.1 point size = a 5.00 minimum, so a 4.00 stop is inside it and a 6.00 stop is not.
  const wideStops = ticketInstrument({ stopsLevel: 50, pointSize: '0.1' });
  const insideMinimum = stopDistanceGuard(wideStops, 'buy', '100', '96', '', undefined, 'limit', '');
  expect(insideMinimum?.slTooClose).toBe(true);
  expect(insideMinimum?.tpTooClose).toBe(false);
  const outsideMinimum = stopDistanceGuard(wideStops, 'buy', '100', '94', '', undefined, 'limit', '');
  expect(outsideMinimum?.slTooClose).toBe(false);
});

test('a market order measures from the entry when a quote side is unusable', () => {
  const zeroBid = stopDistanceGuard(ticket, 'buy', '100', '99', '', quoteOf('0', '100.1'), 'market', '');
  expect(zeroBid?.slTooClose).toBe(false);
  const zeroAsk = stopDistanceGuard(ticket, 'buy', '100', '', '100.1', quoteOf('100', '0'), 'market', '');
  expect(zeroAsk?.tpTooClose).toBe(true);
});

type GuardRefs = {
  side: RiskSide;
  orderKind: OrderKind;
  entry: string;
  stop: string;
  take: string;
  limit: string;
};

const limitBuy: GuardRefs = { side: 'buy', orderKind: 'limit', entry: '100', stop: '', take: '', limit: '' };

const missingPriceCases: { label: string; refs: GuardRefs }[] = [
  {
    label: 'a stop_limit buy without a limit price',
    refs: { ...limitBuy, orderKind: 'stop_limit', stop: '99', take: '101' },
  },
  {
    label: 'a stop_limit buy with a zero limit price',
    refs: { ...limitBuy, orderKind: 'stop_limit', stop: '99', take: '101', limit: '0' },
  },
  {
    label: 'a stop_limit buy with a blank entry',
    refs: { ...limitBuy, orderKind: 'stop_limit', entry: '', stop: '99.9', take: '101', limit: '100' },
  },
  {
    label: 'a stop_limit buy with a zero entry',
    refs: { ...limitBuy, orderKind: 'stop_limit', entry: '0', stop: '99.9', take: '101', limit: '100' },
  },
  { label: 'a sell limit without a stop', refs: { ...limitBuy, side: 'sell' } },
  { label: 'a sell limit with a zero stop', refs: { ...limitBuy, side: 'sell', stop: '0' } },
  { label: 'a buy limit without a take profit', refs: limitBuy },
  { label: 'a buy limit with a zero take profit', refs: { ...limitBuy, take: '0' } },
];

for (const missing of missingPriceCases) {
  test(`nothing is too close for ${missing.label}`, () => {
    const guard = stopDistanceGuard(
      ticket,
      missing.refs.side,
      missing.refs.entry,
      missing.refs.stop,
      missing.refs.take,
      undefined,
      missing.refs.orderKind,
      missing.refs.limit,
    );
    expect(guard?.slTooClose).toBe(false);
    expect(guard?.tpTooClose).toBe(false);
    expect(guard?.reason).toBeUndefined();
  });
}

test('a buy limit stop exactly on the minimum distance is too close while a far stop is silent', () => {
  const far = stopDistanceGuard(ticket, 'buy', '100', '99', '101', undefined, 'limit', '');
  expect(far?.slTooClose).toBe(false);
  expect(far?.tpTooClose).toBe(false);
  expect(far?.reason).toBeUndefined();
  const atMinimum = stopDistanceGuard(ticket, 'buy', '100', '99.80', '101', undefined, 'limit', '');
  expect(atMinimum?.slTooClose).toBe(true);
  expect(atMinimum?.tpTooClose).toBe(false);
  expect(atMinimum?.reason).toBeUndefined();
});

test('riskRewardRatio reads reward over risk on both sides', () => {
  expect(riskRewardRatio('sell', 100, 102, 94)).toBe('3.00');
  expect(riskRewardRatio('buy', 100, 99, 103)).toBe('3.00');
});

type PricedLevels = {
  label: string;
  side: RiskSide;
  entry: string | number;
  stop: string | number;
  target: string | number;
};

const unusablePriceLevels: PricedLevels[] = [
  { label: 'a break-even stop', side: 'buy', entry: 100, stop: 100, target: 103 },
  { label: 'a stop above the entry on a buy', side: 'buy', entry: 100, stop: 101, target: 103 },
  { label: 'a target at the entry', side: 'buy', entry: 100, stop: 99, target: 100 },
  { label: 'a target below the entry on a buy', side: 'buy', entry: 100, stop: 99, target: 99 },
  { label: 'a zero stop', side: 'buy', entry: 100, stop: 0, target: 103 },
  { label: 'a zero target', side: 'sell', entry: 100, stop: 101, target: 0 },
  { label: 'an unreadable entry', side: 'buy', entry: 'x', stop: 99, target: 103 },
  { label: 'an unreadable stop', side: 'buy', entry: 100, stop: 'x', target: 103 },
  { label: 'an unreadable target', side: 'buy', entry: 100, stop: 99, target: 'x' },
];

for (const priced of unusablePriceLevels) {
  test(`riskRewardRatio is undefined for ${priced.label}`, () => {
    expect(riskRewardRatio(priced.side, priced.entry, priced.stop, priced.target)).toBeUndefined();
  });
}

type RiskEstimate = NonNullable<Parameters<typeof riskRewardRatio>[4]>;

test('riskRewardRatio prefers usable currency estimates over price distances', () => {
  expect(riskRewardRatio('buy', 100, 99, 103, { estimatedRisk: '10', estimatedReward: '25' })).toBe('2.50');
  expect(riskRewardRatio('buy', 100, 99, 103, { estimatedRisk: '10', estimatedReward: '0' })).toBe('0.00');
});

const unusableEstimates: { label: string; estimate: RiskEstimate }[] = [
  { label: 'a zero risk estimate', estimate: { estimatedRisk: '0', estimatedReward: '25' } },
  { label: 'a negative risk estimate', estimate: { estimatedRisk: '-1', estimatedReward: '25' } },
  { label: 'an unreadable risk estimate', estimate: { estimatedRisk: 'x', estimatedReward: '25' } },
  { label: 'a negative reward estimate', estimate: { estimatedRisk: '10', estimatedReward: '-5' } },
  { label: 'an unreadable reward estimate', estimate: { estimatedRisk: '10', estimatedReward: 'x' } },
  { label: 'a missing reward estimate', estimate: { estimatedRisk: '10', estimatedReward: null } },
];

for (const fallback of unusableEstimates) {
  test(`riskRewardRatio falls back to the price distance for ${fallback.label}`, () => {
    expect(riskRewardRatio('buy', 100, 99, 103, fallback.estimate)).toBe('3.00');
  });
}

test('orderVolumeIssue rejects a non-numeric or blank volume without an instrument', () => {
  expect(orderVolumeIssue('x')).toBe('Volume must be a positive decimal.');
  expect(orderVolumeIssue('')).toBe('Volume must be a positive decimal.');
});

test('orderVolumeIssue accepts volumes exactly on the instrument bounds', () => {
  expect(orderVolumeIssue('0.01', ticket)).toBeUndefined();
  expect(orderVolumeIssue('100', ticket)).toBeUndefined();
});

test('orderVolumeIssue absorbs float noise in the volume step', () => {
  expect(orderVolumeIssue('0.3', ticketInstrument({ volumeStep: '0.1' }))).toBeUndefined();
});

test('orderVolumeIssue skips the step check when the step is not a positive number', () => {
  expect(orderVolumeIssue('0.015', ticketInstrument({ volumeStep: '0' }))).toBeUndefined();
  expect(orderVolumeIssue('0.015', ticketInstrument({ volumeStep: 'x' }))).toBeUndefined();
});

test('isLimitPriceValid requires a positive resting price only on stop_limit orders', () => {
  expect(isLimitPriceValid('stop_limit', '99')).toBe(true);
  expect(isLimitPriceValid('limit', '')).toBe(true);
  const unusablePrices = ['', ' ', '0', '-1', 'x', 'Infinity'];
  for (const limitPrice of unusablePrices) {
    expect(isLimitPriceValid('stop_limit', limitPrice)).toBe(false);
  }
});
