// @vitest-environment jsdom
import { act, cleanup } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { createBridgeSessionStores, createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import {
  createOrderTicketStores,
  type OrderTicketDraftStore,
  type OrderTicketStores,
} from '../src/features/order-ticket/draft/orderTicketStores';
import type { BrokerSymbol, Candle, QuoteSnapshot, RiskSide } from '../src/shared/bridge/types';
import { brokerSymbolOf, candleOf, quoteOf } from './helpers/tradingData';
import { mountSideFlipHook } from './helpers/sideFlipHarness';

afterEach(cleanup);

/** The draft a ticket starts from, so every case names only the fields its flip changes. */
const TICKET_DRAFT = createOrderTicketStores().draft.getState();

/** A EURUSD quote whose spread brackets the dragged entries the flip cases carry. */
const EURUSD_QUOTE = quoteOf('EURUSD', '1.0850', '1.0852', { last: '1.0851', volume: 10 });

/** A broker symbol as the bridge reports it; `overrides` sets only what a case reads. */
function symbolInfo(overrides: Partial<BrokerSymbol> = {}): BrokerSymbol {
  return brokerSymbolOf({
    volumeMax: '100',
    fillingMode: 0,
    orderMode: 0,
    tradeExecution: 0,
    tradeMode: 0,
    tickValueProfit: undefined,
    tickValueLoss: undefined,
    tickValueCurrency: undefined,
    ...overrides,
  });
}

/** The five-digit symbol whose ticks the dragged entries are priced on. */
const FIVE_DIGIT_SYMBOL = symbolInfo();

/** The four-digit symbol the exit cases measure their distances in. */
const FOUR_DIGIT_SYMBOL = symbolInfo({ digits: 4, tickSize: '0.0001', pointSize: '0.0001' });

/** One bar of the chart's series, priced to the close a flip with no quote falls back to. */
function barAt(close: string, minutesAgo: number): Candle {
  return candleOf({
    timeMs: 1_700_000_000_000 - minutesAgo * 60_000,
    open: close,
    high: close,
    low: close,
    close,
    tickVolume: 100,
    spread: 2,
    realVolume: 100,
  });
}

/** One call the flip made to stage the draft: the side it staged and whether it asked for a fresh one. */
interface StageCall {
  readonly side: RiskSide;
  readonly fresh: boolean | undefined;
}

/** What a case starts from: the draft, the market data last published and the entry each side quotes. */
interface Scene {
  /** The draft fields the case sets; every other field keeps the ticket's own default. */
  readonly draft?: Partial<OrderTicketDraftStore>;
  /** The quote the bridge published last; undefined leaves the quote store without one. */
  readonly quote?: QuoteSnapshot;
  /** The symbol info the market store holds; undefined leaves it not yet arrived. */
  readonly instrument?: BrokerSymbol;
  /** The forming candle of the market store; undefined leaves the store without one. */
  readonly latestCandle?: Candle;
  /** The candles of the chart snapshot, oldest first. */
  readonly candles?: readonly Candle[];
  /** The precision an earlier symbol left in the ticket's ref. */
  readonly digits?: number;
  /** The entry each side quotes when the ticket stages it. */
  readonly entries?: Partial<Record<'buy' | 'sell', number>>;
}

/** The mounted hook of one case, with the staging calls its flips made. */
interface Rig {
  readonly stores: OrderTicketStores;
  readonly stages: readonly StageCall[];
  readonly resets: { count: number };
  /** The flip callback the render that committed last returned. */
  callback(): (side: RiskSide) => void;
  /** Runs the flip callback of the committed render. */
  flip(side: RiskSide): void;
  /** Hands the hook another remembered precision, so a case can watch the callback's identity. */
  rerenderDigits(instrumentDigitsRef: { current: number | undefined }): void;
}

/** Mounts the flip on the ticket stores the scene describes, recording every staging call it makes. */
function mountSideFlip(scene: Scene): Rig {
  const stores = createOrderTicketStores();
  const bridgeStores = createBridgeSessionStores(createSharedBridgeStores());
  stores.draft.setState({ ...stores.draft.getState(), ...scene.draft });
  bridgeStores.market.setState({
    ...bridgeStores.market.getState(),
    instrument: scene.instrument,
    latestCandle: scene.latestCandle,
    snapshot: { complete: true, candles: [...(scene.candles ?? [])] },
  });
  bridgeStores.quote.setState({ quote: scene.quote });
  const stages: StageCall[] = [];
  const resets = { count: 0 };
  const entries: Record<'buy' | 'sell', number> = {
    buy: scene.entries?.buy ?? 1.0852,
    sell: scene.entries?.sell ?? 1.083,
  };
  const staging = {
    resetOrderDraft: () => {
      resets.count += 1;
    },
    stageOrderDraft: (side: RiskSide, fresh?: boolean) => {
      stages.push({ side, fresh });
    },
    quoteEntryFor: (side: RiskSide) => entries[side === 'sell' ? 'sell' : 'buy'],
  };
  const hook = mountSideFlipHook(stores, bridgeStores, staging, scene.digits);
  return {
    stores,
    stages,
    resets,
    callback: () => hook.result.current,
    flip: (side) => {
      act(() => {
        hook.result.current(side);
      });
    },
    rerenderDigits: (instrumentDigitsRef) => {
      hook.rerender({ instrumentDigitsRef });
    },
  };
}

test('the side the draft already holds only restages the ticket and never flips it', () => {
  const draft: Partial<OrderTicketDraftStore> = {
    riskSide: 'buy',
    entry: '1.0850',
    stopLoss: '1.0800',
    takeProfit: '1.0900',
    slOn: true,
    tpOn: true,
    orderKind: 'limit',
    priceReference: 'bid',
  };
  const rig = mountSideFlip({ draft, quote: EURUSD_QUOTE, instrument: FIVE_DIGIT_SYMBOL });

  rig.flip('buy');

  expect(rig.stores.draft.getState()).toStrictEqual({ ...TICKET_DRAFT, ...draft, priceReference: 'ask' });
  expect(rig.stages).toStrictEqual([{ side: 'buy', fresh: false }]);
  expect(rig.resets.count).toBe(0);
});

/** A bought limit draft whose dragged entry the case names, quoted against the four-digit symbol. */
function limitScene(entry: string): Scene {
  return {
    draft: { riskSide: 'buy', orderKind: 'limit', entry },
    quote: EURUSD_QUOTE,
    instrument: FOUR_DIGIT_SYMBOL,
  };
}

/** The draft a flip to the sell quote leaves when it stages that quote's own entry as a market order. */
const MARKET_AT_SELL_QUOTE: Partial<OrderTicketDraftStore> = {
  riskSide: 'sell',
  orderKind: 'market',
  entry: '1.083',
  priceReference: 'bid',
};

/** The draft a flip leaves when it starts the ticket's own draft fresh on the sell side. */
const FRESH_SELL: Partial<OrderTicketDraftStore> = { riskSide: 'sell', priceReference: 'bid' };

/** The bought limit draft the dragged-entry cases flip; its entry is exactly the quote's bid. */
const DRAGGED_LIMIT: Partial<OrderTicketDraftStore> = { riskSide: 'buy', orderKind: 'limit', entry: '1.0850' };

/** The entries a dragged draft can hold that are no positive price, each named for its case. */
const NON_PRICE_ENTRIES: readonly { readonly entry: string; readonly reason: string }[] = [
  { entry: '', reason: 'an empty entry' },
  { entry: '0', reason: 'a zero entry' },
  { entry: '-1.0850', reason: 'a negative entry' },
  { entry: 'abc', reason: 'an entry that is not a number' },
  { entry: 'Infinity', reason: 'an infinite entry' },
];

/** One scene a flip to sell starts from, and the draft and staging that flip leaves behind. */
interface EntryFlipCase {
  readonly name: string;
  readonly scene: Scene;
  readonly afterFlip: Partial<OrderTicketDraftStore>;
  readonly fresh: boolean;
  readonly resets: number;
}

const ENTRY_FLIP_CASES: readonly EntryFlipCase[] = [
  {
    name: 'turns a dragged limit entry inside the spread into a market order at the sell quote',
    scene: limitScene('1.0850'),
    afterFlip: MARKET_AT_SELL_QUOTE,
    fresh: false,
    resets: 0,
  },
  {
    name: 'restages a market order at its entry with a fresh draft',
    scene: {
      draft: { riskSide: 'buy', orderKind: 'market', entry: '1.0850' },
      quote: EURUSD_QUOTE,
      instrument: FOUR_DIGIT_SYMBOL,
    },
    afterFlip: FRESH_SELL,
    fresh: true,
    resets: 1,
  },
  ...NON_PRICE_ENTRIES.map((noPrice) => ({
    name: `starts a fresh draft for ${noPrice.reason}`,
    scene: limitScene(noPrice.entry),
    afterFlip: FRESH_SELL,
    fresh: true,
    resets: 1,
  })),
  {
    name: 'starts a fresh draft for a draft with no side yet',
    scene: {
      draft: { riskSide: '', orderKind: 'limit', entry: '1.0850' },
      quote: EURUSD_QUOTE,
      instrument: FOUR_DIGIT_SYMBOL,
    },
    afterFlip: FRESH_SELL,
    fresh: true,
    resets: 1,
  },
  {
    name: 'prices a dragged entry from the forming candle close when no quote arrived',
    scene: {
      draft: DRAGGED_LIMIT,
      instrument: FIVE_DIGIT_SYMBOL,
      latestCandle: barAt('1.0850', 0),
      // The snapshot's newest close is a different price, so only the forming candle prices this entry.
      candles: [barAt('1.0900', 5), barAt('1.0950', 4)],
    },
    afterFlip: MARKET_AT_SELL_QUOTE,
    fresh: false,
    resets: 0,
  },
  {
    name: 'prices a dragged entry from the snapshot last candle close when the forming candle is absent',
    scene: {
      draft: DRAGGED_LIMIT,
      instrument: FIVE_DIGIT_SYMBOL,
      candles: [barAt('1.0800', 6), barAt('1.0850', 5)],
    },
    afterFlip: MARKET_AT_SELL_QUOTE,
    fresh: false,
    resets: 0,
  },
];

for (const flipCase of ENTRY_FLIP_CASES) {
  test(`a flip to sell ${flipCase.name}`, () => {
    const rig = mountSideFlip(flipCase.scene);

    rig.flip('sell');

    expect(rig.stores.draft.getState()).toStrictEqual({
      ...TICKET_DRAFT,
      ...flipCase.scene.draft,
      ...flipCase.afterFlip,
    });
    expect(rig.stages).toStrictEqual([{ side: 'sell', fresh: flipCase.fresh }]);
    expect(rig.resets.count).toBe(flipCase.resets);
  });
}

/** The bought market draft the exit cases flip, its levels each 0.0500 away from the entry. */
const EXIT_FLIPPED_DRAFT: Partial<OrderTicketDraftStore> = {
  riskSide: 'buy',
  entry: '1.2500',
  stopLoss: '1.2000',
  takeProfit: '1.3000',
  orderKind: 'market',
};

/** One enabled-exit combination, and the levels and flags a flip to the sell quote leaves. */
const EXIT_FLIP_CASES: readonly {
  readonly name: string;
  readonly draft: Partial<OrderTicketDraftStore>;
  readonly afterFlip: Partial<OrderTicketDraftStore>;
}[] = [
  {
    name: 'both exits enabled',
    draft: { slOn: true, tpOn: true },
    afterFlip: { slOn: true, tpOn: true, stopLoss: '1.305', takeProfit: '1.205' },
  },
  {
    name: 'only the take-profit enabled',
    draft: { slOn: false, tpOn: true },
    afterFlip: { slOn: false, tpOn: true, stopLoss: '', takeProfit: '1.205' },
  },
  {
    name: 'only the stop-loss enabled',
    draft: { slOn: true, tpOn: false },
    afterFlip: { slOn: true, tpOn: false, stopLoss: '1.305', takeProfit: '' },
  },
];

for (const exitCase of EXIT_FLIP_CASES) {
  test(`flipping a bought draft with ${exitCase.name} mirrors each level across the sell quote`, () => {
    const draft: Partial<OrderTicketDraftStore> = { ...EXIT_FLIPPED_DRAFT, ...exitCase.draft };
    const rig = mountSideFlip({ draft, instrument: FOUR_DIGIT_SYMBOL, entries: { sell: 1.255 } });

    rig.flip('sell');

    expect(rig.stores.draft.getState()).toStrictEqual({
      ...TICKET_DRAFT,
      ...draft,
      riskSide: 'sell',
      priceReference: 'bid',
      entry: '1.255',
      ...exitCase.afterFlip,
    });
    expect(rig.stages).toStrictEqual([{ side: 'sell', fresh: false }]);
    expect(rig.resets.count).toBe(0);
  });
}

/** Where a flip reads its price precision from, and the texts it writes at that many digits. */
const DIGIT_SOURCE_CASES: readonly {
  readonly name: string;
  readonly instrument?: BrokerSymbol;
  readonly quote: QuoteSnapshot;
  readonly afterFlip: Partial<OrderTicketDraftStore>;
}[] = [
  {
    name: 'the symbol info, over the four digits of the quote text',
    instrument: FIVE_DIGIT_SYMBOL,
    quote: EURUSD_QUOTE,
    afterFlip: { entry: '1.08556', stopLoss: '1.13556' },
  },
  {
    name: 'the quote text, when the symbol info has not arrived',
    quote: { ...EURUSD_QUOTE, bid: '1.085552', ask: '1.085578' },
    afterFlip: { entry: '1.085557', stopLoss: '1.135557' },
  },
];

/** The bought draft the precision cases flip: a market order whose stop-loss sits 0.0500 below it. */
const DIGIT_FLIPPED_DRAFT: Partial<OrderTicketDraftStore> = {
  riskSide: 'buy',
  entry: '1.2500',
  stopLoss: '1.2000',
  slOn: true,
  orderKind: 'market',
};

for (const digitsCase of DIGIT_SOURCE_CASES) {
  test(`the flip writes its entry and mirrored stop at the digits of ${digitsCase.name}`, () => {
    const rig = mountSideFlip({
      draft: DIGIT_FLIPPED_DRAFT,
      quote: digitsCase.quote,
      instrument: digitsCase.instrument,
      entries: { sell: 1.085557 },
      digits: 3,
    });

    rig.flip('sell');

    expect(rig.stores.draft.getState()).toStrictEqual({
      ...TICKET_DRAFT,
      ...DIGIT_FLIPPED_DRAFT,
      riskSide: 'sell',
      priceReference: 'bid',
      ...digitsCase.afterFlip,
    });
  });
}

test('the flip callback is rebuilt for a newly remembered precision and quotes at its digits', () => {
  const rig = mountSideFlip({ draft: DIGIT_FLIPPED_DRAFT, digits: 3, entries: { sell: 1.0857 } });
  const firstFlip = rig.callback();

  rig.rerenderDigits({ current: 6 });
  expect(rig.callback()).not.toBe(firstFlip);

  rig.flip('sell');

  expect(rig.stores.draft.getState()).toStrictEqual({
    ...TICKET_DRAFT,
    ...DIGIT_FLIPPED_DRAFT,
    riskSide: 'sell',
    priceReference: 'bid',
    entry: '1.0857',
    stopLoss: '1.1357',
  });
});
