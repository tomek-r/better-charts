import { expect, test } from '@playwright/test';

import {
  passedStopEntryGuidance,
  type PassedStopEntryInput,
} from '../src/features/order-ticket/pricing/passedStopEntry';
import type { OrderKind, QuoteSnapshot, RiskSide } from '../src/shared/bridge/types';

const buyGuidance = 'Price moved past your stop entry (Ask 1.1). Move the entry above Ask or switch to Market.';
const sellGuidance = 'Price moved past your stop entry (Bid 1.1). Move the entry below Bid or switch to Market.';

function quoteWith({ ask, bid }: { ask: string; bid: string }): QuoteSnapshot {
  return {
    symbol: 'EURUSD',
    timeMs: 1_700_000_000_000,
    bid,
    ask,
    last: '1.0',
    volume: 1,
    volumeReal: '1',
    flags: 0,
  };
}

const buyQuote = quoteWith({ ask: '1.1', bid: '0.9' });
const sellQuote = quoteWith({ ask: '1.3', bid: '1.1' });

function inputWith(overrides: Partial<PassedStopEntryInput> = {}): PassedStopEntryInput {
  return {
    orderCheckError: 'stop entry must be above 1.1',
    orderKind: 'stop',
    side: 'buy',
    entry: '1.0',
    quote: buyQuote,
    ...overrides,
  };
}

type PriceFields = {
  side: RiskSide;
  entry: string;
  quote: QuoteSnapshot;
};

type QuotePriceCase = PriceFields & {
  name: string;
  expected: string | undefined;
};

type InvalidPriceCase = PriceFields & {
  name: string;
};

type MessageCase = {
  name: string;
  orderCheckError: string;
};

type BlockedKindCase = {
  name: string;
  orderKind: OrderKind;
};

function inputForPrice(priceCase: PriceFields): PassedStopEntryInput {
  return inputWith({ side: priceCase.side, entry: priceCase.entry, quote: priceCase.quote });
}

const matchingMessages: MessageCase[] = [
  { name: 'stop entry wording after leading spaces', orderCheckError: '  stop entry must be above 1.1' },
  { name: 'upper-case stop entry wording', orderCheckError: 'STOP ENTRY MUST BE ABOVE 1.1' },
  { name: 'stop limit wording after padding', orderCheckError: ' stop_limit trigger must be below 1.1 ' },
  { name: 'mixed-case stop limit wording', orderCheckError: 'Stop_Limit Trigger Must Be Below 1.1' },
];

const quotePriceCases: QuotePriceCase[] = [
  { name: 'buy entry below ask', side: 'buy', entry: '1.0', quote: buyQuote, expected: buyGuidance },
  { name: 'buy entry equal to ask', side: 'buy', entry: '1.1', quote: buyQuote, expected: buyGuidance },
  { name: 'buy entry above ask', side: 'buy', entry: '1.2', quote: buyQuote, expected: undefined },
  { name: 'sell entry above bid', side: 'sell', entry: '1.2', quote: sellQuote, expected: sellGuidance },
  { name: 'sell entry equal to bid', side: 'sell', entry: '1.1', quote: sellQuote, expected: sellGuidance },
  { name: 'sell entry below bid', side: 'sell', entry: '1.0', quote: sellQuote, expected: undefined },
];

const invalidPriceCases: InvalidPriceCase[] = [
  { name: 'zero entry', side: 'buy', entry: '0', quote: buyQuote },
  { name: 'negative entry', side: 'buy', entry: '-1', quote: buyQuote },
  { name: 'blank entry', side: 'buy', entry: '', quote: buyQuote },
  { name: 'non-numeric entry', side: 'buy', entry: 'abc', quote: buyQuote },
  { name: 'infinite entry', side: 'buy', entry: 'Infinity', quote: buyQuote },
  { name: 'zero ask', side: 'buy', entry: '1.0', quote: quoteWith({ ask: '0', bid: '0.9' }) },
  { name: 'negative ask', side: 'buy', entry: '1.0', quote: quoteWith({ ask: '-1', bid: '0.9' }) },
  { name: 'zero bid', side: 'sell', entry: '1.0', quote: quoteWith({ ask: '1.3', bid: '0' }) },
  { name: 'non-numeric bid', side: 'sell', entry: '1.0', quote: quoteWith({ ask: '1.3', bid: 'abc' }) },
  { name: 'infinite bid', side: 'sell', entry: '1.0', quote: quoteWith({ ask: '1.3', bid: 'Infinity' }) },
];

const blockedKinds: BlockedKindCase[] = [
  { name: 'market order', orderKind: 'market' },
  { name: 'limit order', orderKind: 'limit' },
];

test('matches each rejection prefix after trimming and ignoring case', () => {
  for (const messageCase of matchingMessages) {
    expect(passedStopEntryGuidance(inputWith({ orderCheckError: messageCase.orderCheckError })), messageCase.name).toBe(
      buyGuidance,
    );
  }
});

test('returns exact Ask guidance when a buy stop entry is reached', () => {
  expect(passedStopEntryGuidance(inputWith())).toBe(buyGuidance);
});

test('returns exact Bid guidance when a sell stop entry is reached', () => {
  const sellInput = inputWith({
    orderCheckError: 'stop_limit trigger must be below 1.1',
    orderKind: 'stop_limit',
    side: 'sell',
    entry: '1.2',
    quote: sellQuote,
  });
  expect(passedStopEntryGuidance(sellInput)).toBe(sellGuidance);
});

test('ignores a rejection that is not a passed-trigger wording', () => {
  expect(passedStopEntryGuidance(inputWith({ orderCheckError: 'invalid price' }))).toBeUndefined();
});

test('ignores a missing rejection message', () => {
  expect(passedStopEntryGuidance(inputWith({ orderCheckError: undefined }))).toBeUndefined();
});

test('returns undefined when the live quote is missing', () => {
  expect(passedStopEntryGuidance(inputWith({ quote: undefined }))).toBeUndefined();
});

test('ignores market and limit orders even when the rejection matches', () => {
  for (const kindCase of blockedKinds) {
    expect(passedStopEntryGuidance(inputWith({ orderKind: kindCase.orderKind })), kindCase.name).toBeUndefined();
  }
});

test('ignores an empty side even when the trigger rejection matches', () => {
  expect(passedStopEntryGuidance(inputWith({ side: '' }))).toBeUndefined();
});

test('compares the entry with the quote side price at every boundary', () => {
  for (const quoteCase of quotePriceCases) {
    expect(passedStopEntryGuidance(inputForPrice(quoteCase)), quoteCase.name).toBe(quoteCase.expected);
  }
});

test('returns undefined when either price is not a positive finite number', () => {
  for (const invalidPriceCase of invalidPriceCases) {
    expect(passedStopEntryGuidance(inputForPrice(invalidPriceCase)), invalidPriceCase.name).toBeUndefined();
  }
});
