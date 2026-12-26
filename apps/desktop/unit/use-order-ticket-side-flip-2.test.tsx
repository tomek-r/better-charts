// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { createBridgeSessionStores, createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import { createOrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import { useOrderTicketSideFlip } from '../src/features/order-ticket/sideFlip/useOrderTicketSideFlip';
import type { OrderTicketDraftStore, OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import type { BrokerSymbol, QuoteSnapshot, RiskSide } from '../src/shared/bridge/types';
import { brokerSymbolOf, quoteOf } from './helpers/tradingData';

afterEach(cleanup);

/** The symbol info the market store carries once the bridge has answered: five digits, one-tick steps. */
const EURUSD = brokerSymbolOf({
  volumeMax: '100',
  tickValueProfit: undefined,
  tickValueLoss: undefined,
  tickValueCurrency: undefined,
});

/** The tick the quote store carries while the ticket flips: 1.08450 bid against 1.08460 ask. */
const LIVE_QUOTE = quoteOf('EURUSD', '1.08450', '1.08460', { last: '0' });

/** The entry each side quotes while the tests run: Sell reads the bid, Buy the ask. */
interface TicketEntries {
  readonly buy: number;
  readonly sell: number;
}

const QUOTED_ENTRIES: TicketEntries = { buy: 1.0846, sell: 1.0845 };

/** The ticket actions the hook drives, as the ticket that mounts it hands them over. */
interface FlipStaging {
  resetOrderDraft: () => void;
  stageOrderDraft: (side: RiskSide, fresh?: boolean) => void;
  quoteEntryFor: (side: RiskSide) => number;
}

/** What the hook asked its ticket to do, oldest first. */
interface FlipLog {
  readonly events: string[];
}

/** Ticket actions that only log what they are asked for and quote the entries they were built with. */
function stagingQuoting(log: FlipLog, entries: TicketEntries): FlipStaging {
  return {
    resetOrderDraft: () => {
      log.events.push('reset');
    },
    stageOrderDraft: (side, fresh) => {
      log.events.push(`stage ${side} ${String(fresh)}`);
    },
    quoteEntryFor: (side) => (side === 'buy' ? entries.buy : entries.sell),
  };
}

/** What the market and quote stores hold when the user clicks the other side. */
interface TicketSetup {
  /** The draft the ticket carries into the flip. */
  draft?: Partial<OrderTicketDraftStore>;
  /** The symbol info the market store carries; null for the moments before it arrives. */
  instrument?: BrokerSymbol | null;
  /** The live tick the quote store carries; null before the first one. */
  quote?: QuoteSnapshot | null;
  /** The digits the ticket remembers for when neither symbol info nor a quote arrived. */
  instrumentDigits?: number;
}

interface TicketRig {
  readonly stores: OrderTicketStores;
  readonly log: FlipLog;
  /** Clicks a side the way the ticket's quote buttons do. */
  flip(side: RiskSide): void;
  /** The flip callback of the render that committed last, so a case can watch its identity. */
  callback(): (side: RiskSide) => void;
  /** Rerenders with freshly built ticket actions quoting the given entries. */
  restage(entries: TicketEntries): void;
}

/** Mounts the hook on real ticket and bridge stores, with only the ticket that owns it scripted. */
function mountTicket(setup: TicketSetup = {}): TicketRig {
  const stores = createOrderTicketStores();
  const bridgeStores = createBridgeSessionStores(createSharedBridgeStores());
  stores.draft.setState({ ...stores.draft.getState(), ...setup.draft });
  bridgeStores.market.setState({
    ...bridgeStores.market.getState(),
    instrument: setup.instrument === undefined ? EURUSD : (setup.instrument ?? undefined),
  });
  bridgeStores.quote.setState({ quote: setup.quote === undefined ? LIVE_QUOTE : (setup.quote ?? undefined) });
  const log: FlipLog = { events: [] };
  const inputs = { instrumentDigitsRef: { current: setup.instrumentDigits }, bridgeStores };
  const hook = renderHook(({ staging }: { staging: FlipStaging }) => useOrderTicketSideFlip(inputs, stores, staging), {
    initialProps: { staging: stagingQuoting(log, QUOTED_ENTRIES) },
  });
  return {
    stores,
    log,
    flip: (side) => {
      act(() => {
        hook.result.current(side);
      });
    },
    callback: () => hook.result.current,
    restage: (entries) => {
      hook.rerender({ staging: stagingQuoting(log, entries) });
    },
  };
}

/** The draft fields a side flip owns: the side, its entry, the kind of order and the two exits. */
type FlippedDraft = Pick<
  OrderTicketDraftStore,
  'riskSide' | 'orderKind' | 'entry' | 'stopLoss' | 'takeProfit' | 'slOn' | 'tpOn' | 'priceReference'
>;

/** The draft the flip left, on the fields a flip touches. */
function flippedDraft(rig: TicketRig): FlippedDraft {
  const draft = rig.stores.draft.getState();
  return {
    riskSide: draft.riskSide,
    orderKind: draft.orderKind,
    entry: draft.entry,
    stopLoss: draft.stopLoss,
    takeProfit: draft.takeProfit,
    slOn: draft.slOn,
    tpOn: draft.tpOn,
    priceReference: draft.priceReference,
  };
}

type NoExits = Pick<FlippedDraft, 'priceReference' | 'stopLoss' | 'takeProfit' | 'slOn' | 'tpOn'>;

/** The exits of a draft with no enabled level and no text, priced against the flipped side's reference. */
function noExits(priceReference: 'ask' | 'bid'): NoExits {
  return { priceReference, stopLoss: '', takeProfit: '', slOn: false, tpOn: false };
}

/** One click of the other side, with the ticket it starts from and the draft and calls it must leave. */
interface FlipCase extends TicketSetup {
  /** What the case shows, as its test name reads. */
  readonly name: string;
  /** The side the user clicks. */
  readonly side: RiskSide;
  /** The draft the flip must leave. */
  readonly expected: FlippedDraft;
  /** What the flip must ask its ticket to do, oldest first. */
  readonly events: readonly string[];
}

const FLIP_CASES: readonly FlipCase[] = [
  {
    name: 'a pending stop-limit keeps its kind and level when the side flips',
    draft: { riskSide: 'buy', orderKind: 'stop_limit', entry: '1.08500' },
    side: 'sell',
    expected: { riskSide: 'sell', orderKind: 'stop_limit', entry: '1.08500', ...noExits('bid') },
    events: ['stage sell false'],
  },
  {
    name: 'a pending limit below the new spread becomes a stop at the level it kept',
    draft: { riskSide: 'buy', orderKind: 'limit', entry: '1.08000' },
    side: 'sell',
    expected: { riskSide: 'sell', orderKind: 'stop', entry: '1.08000', ...noExits('bid') },
    events: ['stage sell false'],
  },
  {
    name: 'a pending limit with no quote and no close keeps the kind it had',
    draft: { riskSide: 'buy', orderKind: 'limit', entry: '1.08000' },
    quote: null,
    side: 'sell',
    expected: { riskSide: 'sell', orderKind: 'limit', entry: '1.08000', ...noExits('bid') },
    events: ['stage sell false'],
  },
  {
    name: 'a pending limit inside the new spread becomes a market order at the side quote',
    draft: { riskSide: 'buy', orderKind: 'limit', entry: '1.08455' },
    side: 'sell',
    expected: { riskSide: 'sell', orderKind: 'market', entry: '1.0845', ...noExits('bid') },
    events: ['stage sell false'],
  },
  {
    name: 'a pending limit before symbol info still prices that market order from the quote',
    draft: { riskSide: 'buy', orderKind: 'limit', entry: '1.08458' },
    instrument: null,
    side: 'sell',
    expected: { riskSide: 'sell', orderKind: 'market', entry: '1.0845', ...noExits('bid') },
    events: ['stage sell false'],
  },
  {
    name: 'a pending limit keeps its level and mirrors its enabled stop across it',
    draft: { riskSide: 'buy', orderKind: 'limit', entry: '1.08000', slOn: true, stopLoss: '1.07600' },
    side: 'sell',
    expected: {
      riskSide: 'sell',
      orderKind: 'stop',
      entry: '1.08000',
      stopLoss: '1.084',
      takeProfit: '',
      slOn: true,
      tpOn: false,
      priceReference: 'bid',
    },
    events: ['stage sell false'],
  },
  {
    name: 'an unusable exit level drops both exits of the pending entry it flips',
    draft: {
      riskSide: 'buy',
      orderKind: 'limit',
      entry: '1.08000',
      slOn: true,
      stopLoss: 'n/a',
      tpOn: true,
      takeProfit: '1.09500',
    },
    side: 'sell',
    expected: { riskSide: 'sell', orderKind: 'stop', entry: '1.08000', ...noExits('bid') },
    events: ['stage sell false'],
  },
  {
    name: 'a disabled exit keeps its stale level when a pending entry flips',
    draft: { riskSide: 'buy', orderKind: 'limit', entry: '1.08000', slOn: false, stopLoss: '1.07000' },
    side: 'sell',
    expected: {
      riskSide: 'sell',
      orderKind: 'stop',
      entry: '1.08000',
      stopLoss: '1.07000',
      takeProfit: '',
      slOn: false,
      tpOn: false,
      priceReference: 'bid',
    },
    events: ['stage sell false'],
  },
  {
    name: 'a market ticket flips to the quote entry with its stop mirrored, before symbol info arrives',
    draft: { riskSide: 'buy', orderKind: 'market', entry: '1.08500', slOn: true, stopLoss: '1.08000' },
    instrument: null,
    side: 'sell',
    expected: {
      riskSide: 'sell',
      orderKind: 'market',
      entry: '1.0845',
      stopLoss: '1.0895',
      takeProfit: '',
      slOn: true,
      tpOn: false,
      priceReference: 'bid',
    },
    events: ['stage sell false'],
  },
  {
    name: 'a market ticket with neither symbol info nor a quote takes the digits the ticket remembers',
    draft: { riskSide: 'buy', orderKind: 'market', entry: '1.08500', slOn: true, stopLoss: '1.08000' },
    instrument: null,
    quote: null,
    instrumentDigits: 2,
    side: 'sell',
    expected: {
      riskSide: 'sell',
      orderKind: 'market',
      entry: '1.08',
      stopLoss: '1.09',
      takeProfit: '',
      slOn: true,
      tpOn: false,
      priceReference: 'bid',
    },
    events: ['stage sell false'],
  },
  {
    name: 'a ticket with no side yet resets its draft and stages a fresh one',
    draft: { riskSide: '', orderKind: 'limit', entry: '1.08500', slOn: true, stopLoss: '1.08000' },
    side: 'buy',
    expected: {
      riskSide: 'buy',
      orderKind: 'limit',
      entry: '1.08500',
      stopLoss: '1.08000',
      takeProfit: '',
      slOn: true,
      tpOn: false,
      priceReference: 'ask',
    },
    events: ['reset', 'stage buy true'],
  },
];

for (const flipCase of FLIP_CASES) {
  test(flipCase.name, () => {
    const rig = mountTicket(flipCase);

    rig.flip(flipCase.side);

    expect(flippedDraft(rig)).toStrictEqual(flipCase.expected);
    expect(rig.log.events).toStrictEqual(flipCase.events);
  });
}

test('the flip callback is rebuilt with the ticket actions the next render hands it', () => {
  const rig = mountTicket({
    draft: { riskSide: 'buy', orderKind: 'market', entry: '1.08500', slOn: true, stopLoss: '1.08000' },
  });
  const firstFlip = rig.callback();

  rig.restage({ buy: 1.0875, sell: 1.089 });

  expect(rig.callback()).not.toBe(firstFlip);
  rig.flip('sell');
  expect(flippedDraft(rig)).toStrictEqual({
    riskSide: 'sell',
    orderKind: 'market',
    entry: '1.089',
    stopLoss: '1.094',
    takeProfit: '',
    slOn: true,
    tpOn: false,
    priceReference: 'bid',
  });
  expect(rig.log.events).toStrictEqual(['stage sell false']);
});
