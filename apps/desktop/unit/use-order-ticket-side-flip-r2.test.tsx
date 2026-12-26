// @vitest-environment jsdom
import { act, cleanup } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { createBridgeSessionStores, createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import { createOrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import type { OrderTicketDraftStore, OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import type { BrokerSymbol, Candle, QuoteSnapshot, RiskSide } from '../src/shared/bridge/types';
import { brokerSymbolOf, candleOf, quoteOf } from './helpers/tradingData';
import { mountSideFlipHook } from './helpers/sideFlipHarness';

/** The symbol info the market store carries once the bridge answered: four digits, one-tick steps. */
const GBPUSD = brokerSymbolOf({
  symbol: 'GBPUSD',
  description: 'Great Britain Pound vs US Dollar',
  digits: 4,
  tickSize: '0.0001',
  pointSize: '0.0001',
  volumeMin: '0.1',
  volumeMax: '50',
  volumeStep: '0.1',
  stopsLevel: 5,
  freezeLevel: 3,
  fillingMode: 2,
  tickValueProfit: undefined,
  tickValueLoss: undefined,
  tickValueCurrency: undefined,
});

/** The tick the quote store carries: 1.0845 bid against 1.0846 ask, no last deal of its own. */
const TICK = quoteOf('GBPUSD', '1.0845', '1.0846', { last: '0' });

/** One bar of the market store, priced at `close` from open to close. */
function bar(close: string): Candle {
  return candleOf({ open: close, high: close, low: close, close, tickVolume: 1, spread: 1, realVolume: 0 });
}

/** The draft a fresh ticket holds, the state every case below is built on. */
const TICKET_DEFAULTS: OrderTicketDraftStore = createOrderTicketStores().draft.getState();

/** The entry each side of the ticket quotes while a case runs, unless the case quotes its own. */
interface QuotedEntries {
  readonly buy: number;
  readonly sell: number;
}

const QUOTED: QuotedEntries = { buy: 1.0846, sell: 1.0845 };

/** One thing the flip asked its ticket to do, as the ticket that owns it would hear it. */
type TicketCall =
  | { readonly action: 'resetOrderDraft' }
  | { readonly action: 'stageOrderDraft'; readonly side: RiskSide; readonly fresh: boolean | undefined }
  | { readonly action: 'quoteEntryFor'; readonly side: RiskSide };

const RESET_ORDER_DRAFT: TicketCall = { action: 'resetOrderDraft' };

function stageOrderDraft(side: RiskSide, fresh: boolean): TicketCall {
  return { action: 'stageOrderDraft', side, fresh };
}

function quoteEntryFor(side: RiskSide): TicketCall {
  return { action: 'quoteEntryFor', side };
}

/** What the market and quote stores hold when the user clicks a side. */
interface FlipScene {
  /** The draft the ticket carries into the click, on top of the fresh ticket's own state. */
  readonly draft?: Partial<OrderTicketDraftStore>;
  /** The symbol info the market store carries; null for the moments before it arrives. */
  readonly instrument?: BrokerSymbol | null;
  /** The tick the quote store carries; null before the first one. */
  readonly quote?: QuoteSnapshot | null;
  /** The closes of the bars the market snapshot carries, oldest first. */
  readonly bars?: readonly string[];
  /** The close of the live bar the market store carries, when a tick built one. */
  readonly liveClose?: string;
  /** The entry each side quotes. */
  readonly quotes?: QuotedEntries;
  /** The digits the ticket remembers for when neither symbol info nor a quote arrived. */
  readonly digits?: number;
}

interface FlipRig {
  readonly stores: OrderTicketStores;
  /** Everything the flip asked its ticket for, oldest first. */
  readonly calls: TicketCall[];
  /** Clicks a side the way the ticket's quote buttons do. */
  flip(side: RiskSide): void;
  /** The flip callback of the render that committed last, so a case can watch its identity. */
  currentFlip(): (side: RiskSide) => void;
  /** Replaces the digits the ticket remembers, the way a symbol switch does. */
  rememberDigits(digits: number): void;
}

/** Mounts the flip on real ticket and bridge stores, with only the ticket that owns it scripted. */
function mountFlip(scene: FlipScene = {}): FlipRig {
  const stores = createOrderTicketStores();
  const bridgeStores = createBridgeSessionStores(createSharedBridgeStores());
  const candles = (scene.bars ?? []).map(bar);
  stores.draft.setState({ ...TICKET_DEFAULTS, ...scene.draft });
  bridgeStores.market.setState({
    ...bridgeStores.market.getState(),
    instrument: scene.instrument === undefined ? GBPUSD : (scene.instrument ?? undefined),
    latestCandle: scene.liveClose === undefined ? undefined : bar(scene.liveClose),
    snapshot: { complete: candles.length > 0, candles },
  });
  bridgeStores.quote.setState({ quote: scene.quote === undefined ? TICK : (scene.quote ?? undefined) });
  const entries = scene.quotes ?? QUOTED;
  const calls: TicketCall[] = [];
  const staging = {
    resetOrderDraft: () => {
      calls.push(RESET_ORDER_DRAFT);
    },
    stageOrderDraft: (side: RiskSide, fresh?: boolean) => {
      calls.push({ action: 'stageOrderDraft', side, fresh });
    },
    quoteEntryFor: (side: RiskSide) => {
      calls.push({ action: 'quoteEntryFor', side });
      return side === 'buy' ? entries.buy : entries.sell;
    },
  };
  const hook = mountSideFlipHook(stores, bridgeStores, staging, scene.digits);
  return {
    stores,
    calls,
    flip: (side) => {
      act(() => {
        hook.result.current(side);
      });
    },
    currentFlip: () => hook.result.current,
    rememberDigits: (digits) => {
      hook.rerender({ instrumentDigitsRef: { current: digits } });
    },
  };
}

/** One click of a side, with the draft it starts from and the whole draft and calls it must leave. */
interface FlipCase extends FlipScene {
  readonly name: string;
  readonly side: RiskSide;
  /** The fields the flip changes, on top of the fresh ticket's own state. */
  readonly draftAfter: Partial<OrderTicketDraftStore>;
  readonly calls: readonly TicketCall[];
}

/** The pending entry of a case: this side, this kind, this dragged price. */
const PENDING_BUY: Pick<OrderTicketDraftStore, 'riskSide' | 'orderKind' | 'entry'> = {
  riskSide: 'buy',
  orderKind: 'limit',
  entry: '1.08455',
};

/** The calls a sell makes when the flip prices its entry at the sell quote and stages the result. */
const SELL_QUOTE_CALLS: readonly TicketCall[] = [quoteEntryFor('sell'), stageOrderDraft('sell', false)];

/** The calls a sell makes when the flip only restages the entry it kept. */
const SELL_STAGE_CALLS: readonly TicketCall[] = [stageOrderDraft('sell', false)];

/** The draft a sell leaves once the pending entry is a market order priced at the sell quote. */
const SELL_MARKET_AT_BID: Partial<OrderTicketDraftStore> = {
  riskSide: 'sell',
  orderKind: 'market',
  entry: '1.0845',
  priceReference: 'bid',
};

const FLIP_CASES: readonly FlipCase[] = [
  {
    name: 'a pending buy limit inside the tick spread becomes a market order at the sell quote',
    draft: PENDING_BUY,
    bars: ['1.0800'],
    side: 'sell',
    draftAfter: SELL_MARKET_AT_BID,
    calls: SELL_QUOTE_CALLS,
  },
  {
    name: 'a pending buy limit at the ask edge of the tick spread is still inside it',
    draft: { ...PENDING_BUY, entry: '1.0846' },
    side: 'sell',
    draftAfter: SELL_MARKET_AT_BID,
    calls: SELL_QUOTE_CALLS,
  },
  {
    name: 'a pending buy limit at the bid edge of the tick spread is still inside it',
    draft: { ...PENDING_BUY, entry: '1.0845' },
    side: 'sell',
    draftAfter: SELL_MARKET_AT_BID,
    calls: SELL_QUOTE_CALLS,
  },
  {
    name: 'a pending buy limit one tick below the tick spread becomes a sell stop at the level it kept',
    draft: { ...PENDING_BUY, entry: '1.0844' },
    bars: ['1.0800'],
    side: 'sell',
    draftAfter: { riskSide: 'sell', orderKind: 'stop', entry: '1.0844', priceReference: 'bid' },
    calls: SELL_STAGE_CALLS,
  },
  {
    name: 'a pending sell stop below the tick spread becomes a buy limit at the level it kept',
    draft: { riskSide: 'sell', orderKind: 'stop', entry: '1.0844', priceReference: 'bid' },
    bars: ['1.0800'],
    side: 'buy',
    draftAfter: { riskSide: 'buy', orderKind: 'limit', entry: '1.0844' },
    calls: [stageOrderDraft('buy', false)],
  },
  {
    name: 'a pending sell limit one tick above the tick spread becomes a buy stop at the level it kept',
    draft: { riskSide: 'sell', orderKind: 'limit', entry: '1.0847', priceReference: 'bid' },
    bars: ['1.0800'],
    side: 'buy',
    draftAfter: { riskSide: 'buy', orderKind: 'stop', entry: '1.0847' },
    calls: [stageOrderDraft('buy', false)],
  },
  {
    name: 'a tick whose ask is not a price leaves the spread to the last deal, not to the tick',
    draft: PENDING_BUY,
    quote: { ...TICK, ask: '0', last: '1.0850' },
    bars: ['1.0800'],
    side: 'sell',
    draftAfter: { riskSide: 'sell', orderKind: 'stop', entry: '1.08455', priceReference: 'bid' },
    calls: SELL_STAGE_CALLS,
  },
  {
    name: 'a tick whose bid is not a price leaves the spread to the live bar close',
    draft: { ...PENDING_BUY, entry: '1.0895' },
    quote: { ...TICK, bid: '0' },
    liveClose: '1.0900',
    bars: ['1.0800'],
    side: 'sell',
    draftAfter: { riskSide: 'sell', orderKind: 'stop', entry: '1.0895', priceReference: 'bid' },
    calls: SELL_STAGE_CALLS,
  },
  {
    name: 'with no tick the newest bar close is the spread the kind is read from',
    draft: { ...PENDING_BUY, entry: '1.0900' },
    quote: null,
    bars: ['1.0800', '1.0900'],
    side: 'sell',
    draftAfter: SELL_MARKET_AT_BID,
    calls: SELL_QUOTE_CALLS,
  },
  {
    name: 'with no tick and no bar the kind stays and the kept level mirrors its stop',
    draft: { ...PENDING_BUY, entry: '1.0845', slOn: true, stopLoss: '1.0800' },
    quote: null,
    side: 'sell',
    draftAfter: {
      riskSide: 'sell',
      orderKind: 'limit',
      entry: '1.0845',
      slOn: true,
      stopLoss: '1.089',
      priceReference: 'bid',
    },
    calls: SELL_STAGE_CALLS,
  },
  {
    name: 'a pending stop-limit keeps its kind and its level, mirroring both exits across it',
    draft: {
      ...PENDING_BUY,
      orderKind: 'stop_limit',
      slOn: true,
      stopLoss: '1.0800',
      tpOn: true,
      takeProfit: '1.0900',
    },
    bars: ['1.0800'],
    side: 'sell',
    draftAfter: {
      riskSide: 'sell',
      orderKind: 'stop_limit',
      entry: '1.08455',
      slOn: true,
      stopLoss: '1.0891',
      tpOn: true,
      takeProfit: '1.0791',
      priceReference: 'bid',
    },
    calls: SELL_STAGE_CALLS,
  },
  {
    name: 'a market ticket flips to the sell quote, mirroring its stop across the new entry',
    draft: { riskSide: 'buy', orderKind: 'market', entry: '1.08500', slOn: true, stopLoss: '1.08000' },
    bars: ['1.0800'],
    side: 'sell',
    draftAfter: {
      riskSide: 'sell',
      orderKind: 'market',
      entry: '1.0845',
      slOn: true,
      stopLoss: '1.0895',
      priceReference: 'bid',
    },
    calls: SELL_QUOTE_CALLS,
  },
  {
    name: 'a click on the side the ticket already shows only restages the draft it holds',
    draft: { ...PENDING_BUY, riskSide: 'sell', slOn: true, stopLoss: '1.0800' },
    bars: ['1.0800'],
    side: 'sell',
    draftAfter: {
      riskSide: 'sell',
      orderKind: 'limit',
      entry: '1.08455',
      slOn: true,
      stopLoss: '1.0800',
      priceReference: 'bid',
    },
    calls: SELL_STAGE_CALLS,
  },
];

for (const flipCase of FLIP_CASES) {
  test(flipCase.name, () => {
    const rig = mountFlip(flipCase);

    rig.flip(flipCase.side);

    expect(rig.stores.draft.getState()).toStrictEqual({ ...TICKET_DEFAULTS, ...flipCase.draftAfter });
    expect(rig.calls).toStrictEqual(flipCase.calls);
  });
}

/** One click that starts the ticket over instead of flipping what it holds. */
interface FreshCase extends FlipScene {
  readonly name: string;
  readonly side: RiskSide;
  /** The fields the hook itself wrote before it asked for the reset. */
  readonly owned: Pick<OrderTicketDraftStore, 'riskSide' | 'priceReference'>;
  readonly calls: readonly TicketCall[];
}

const FRESH_CASES: readonly FreshCase[] = [
  {
    name: 'a ticket with no side yet resets its draft and stages a fresh one',
    side: 'buy',
    owned: { riskSide: 'buy', priceReference: 'ask' },
    calls: [quoteEntryFor('buy'), RESET_ORDER_DRAFT, stageOrderDraft('buy', true)],
  },
  {
    name: 'a pending order whose entry reads as no price resets instead of keeping that level',
    draft: { riskSide: 'buy', orderKind: 'limit' },
    side: 'sell',
    owned: { riskSide: 'sell', priceReference: 'bid' },
    calls: [quoteEntryFor('sell'), RESET_ORDER_DRAFT, stageOrderDraft('sell', true)],
  },
];

for (const freshCase of FRESH_CASES) {
  test(freshCase.name, () => {
    const rig = mountFlip(freshCase);

    rig.flip(freshCase.side);

    // The fields a reset owns belong to the reset hook; the ticket here only logs that it was asked.
    expect(rig.stores.draft.getState()).toMatchObject(freshCase.owned);
    expect(rig.calls).toStrictEqual(freshCase.calls);
  });
}

afterEach(cleanup);

test('a new digits memory rebuilds the flip, and the flip prices its entry and exit with it', () => {
  const rig = mountFlip({
    draft: { riskSide: 'buy', orderKind: 'market', entry: '1.08450', slOn: true, stopLoss: '1.08000' },
    instrument: null,
    quote: null,
    digits: 2,
  });
  const firstFlip = rig.currentFlip();

  rig.flip('sell');
  expect(rig.stores.draft.getState()).toStrictEqual({
    ...TICKET_DEFAULTS,
    riskSide: 'sell',
    orderKind: 'market',
    entry: '1.08',
    slOn: true,
    stopLoss: '1.09',
    priceReference: 'bid',
  });

  rig.rememberDigits(4);
  expect(rig.currentFlip()).not.toBe(firstFlip);
  act(() => {
    rig.stores.draft.setState({
      ...TICKET_DEFAULTS,
      riskSide: 'sell',
      orderKind: 'market',
      entry: '1.08450',
      slOn: true,
      stopLoss: '1.08000',
    });
  });

  rig.flip('buy');
  expect(rig.stores.draft.getState()).toStrictEqual({
    ...TICKET_DEFAULTS,
    riskSide: 'buy',
    orderKind: 'market',
    entry: '1.0846',
    slOn: true,
    stopLoss: '1.0891',
  });
  expect(rig.calls).toStrictEqual([
    quoteEntryFor('sell'),
    stageOrderDraft('sell', false),
    quoteEntryFor('buy'),
    stageOrderDraft('buy', false),
  ]);
});
