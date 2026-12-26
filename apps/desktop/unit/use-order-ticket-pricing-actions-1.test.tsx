// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { createBridgeSessionStores, createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import type { BridgeSessionStores } from '../src/features/bridge/bridgeSessionStores';
import { createOrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import type { OrderTicketDraftStore, OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import { useOrderTicketPricingActions } from '../src/features/order-ticket/pricing/useOrderTicketPricingActions';
import type { BrokerSymbol, QuoteSnapshot } from '../src/shared/bridge/types';
import { quoteOf, testSymbolOf } from './helpers/tradingData';

afterEach(cleanup);

/** The instrument a case trades: its price digits and the tick size the bridge published for it. */
function instrumentOf(tickSize: string, digits: number): BrokerSymbol {
  return testSymbolOf({ tickSize, pointSize: tickSize, digits });
}

/** The live quote every absolute ticket converts to an offset: a bid and an ask of 1.0900. */
const QUOTE: QuoteSnapshot = quoteOf('TEST', '1.0900', '1.0900');

/** A symbol with a 0.0001 tick: a hundred ticks between the 1.0900 quote and the 1.1000 entry. */
const TICKED = instrumentOf('0.0001', 4);

/** The draft every case starts from: a resting limit buy ticket at 1.1000, priced off the ask. */
const BASE_DRAFT: Partial<OrderTicketDraftStore> = {
  orderKind: 'limit',
  riskSide: 'buy',
  entry: '1.1000',
  limitPrice: '',
  priceMode: 'absolute',
  priceReference: 'ask',
  priceOffset: '0',
};

interface TicketSeed {
  readonly draft?: Partial<OrderTicketDraftStore>;
  readonly instrument?: BrokerSymbol;
  readonly quote?: QuoteSnapshot;
}

type PricingActions = ReturnType<typeof useOrderTicketPricingActions>;

interface PricingRig {
  readonly stores: OrderTicketStores;
  /** The actions of the render that committed last. */
  actions(): PricingActions;
  /** Mounts the hook again on the bridge session a symbol or account switch brings. */
  rerenderWith(bridge: BridgeSessionStores): void;
}

/** Seeds one ticket's draft, symbol and quote, then mounts the pricing actions over it. */
function seedRig(seed: TicketSeed): PricingRig {
  const bridge = createBridgeSessionStores(createSharedBridgeStores());
  const stores = createOrderTicketStores();
  stores.draft.setState({ ...BASE_DRAFT, ...seed.draft });
  bridge.market.setters.setInstrument(seed.instrument ?? TICKED);
  bridge.quote.setters.setQuote(seed.quote);
  const initialProps = { session: bridge };
  const hook = renderHook(
    ({ session }: { session: BridgeSessionStores }) => useOrderTicketPricingActions(session, stores),
    { initialProps },
  );
  return {
    stores,
    actions: () => hook.result.current,
    rerenderWith: (session) => hook.rerender({ session }),
  };
}

interface ToggleCase extends TicketSeed {
  readonly name: string;
  readonly priceMode: 'offset' | 'absolute';
  readonly priceOffset: string;
}

/** What a price-mode swap leaves behind: only a quoted absolute ticket becomes an offset ticket. */
const TOGGLE_CASES: readonly ToggleCase[] = [
  {
    name: 'a quoted absolute ticket of a ticking symbol moves to the hundred ticks below its ask',
    quote: QUOTE,
    priceMode: 'offset',
    priceOffset: '100',
  },
  {
    name: 'a quoted offset ticket of a ticking symbol returns to absolute and keeps its offset',
    draft: { priceMode: 'offset', priceOffset: '7' },
    quote: QUOTE,
    priceMode: 'absolute',
    priceOffset: '7',
  },
  {
    name: 'an absolute ticket with no quote yet stays absolute and keeps its offset',
    priceMode: 'absolute',
    priceOffset: '0',
  },
  {
    name: 'an absolute ticket of a symbol with no positive tick size stays absolute as well',
    instrument: instrumentOf('0', 4),
    quote: QUOTE,
    priceMode: 'absolute',
    priceOffset: '0',
  },
  {
    name: 'a market ticket stays absolute and keeps its offset',
    draft: { orderKind: 'market' },
    quote: QUOTE,
    priceMode: 'absolute',
    priceOffset: '0',
  },
];

for (const toggleCase of TOGGLE_CASES) {
  test(`togglePriceMode: ${toggleCase.name}`, () => {
    const rig = seedRig(toggleCase);

    rig.actions().togglePriceMode();

    const { priceMode, priceOffset } = rig.stores.draft.getState();
    expect({ priceMode, priceOffset }).toStrictEqual({
      priceMode: toggleCase.priceMode,
      priceOffset: toggleCase.priceOffset,
    });
  });
}

interface ExitCase extends TicketSeed {
  readonly name: string;
  readonly kind: 'sl' | 'tp';
  readonly text: string;
  readonly expected: string | null;
}

/** What a tick count becomes: five ticks of a sell stop loss land above the entry, of a take profit below. */
const EXIT_CASES: readonly ExitCase[] = [
  {
    name: 'five ticks of a sell stop loss land above the entry',
    kind: 'sl',
    text: '5',
    draft: { riskSide: 'sell' },
    expected: '1.1005',
  },
  {
    name: 'five ticks of a sell take profit land below the entry',
    kind: 'tp',
    text: '5',
    draft: { riskSide: 'sell' },
    expected: '1.0995',
  },
  { name: 'no ticks at all leave the entry as it stands', kind: 'sl', text: '0', expected: '1.1' },
  { name: 'a negative tick count names no price', kind: 'sl', text: '-5', expected: null },
  {
    name: 'ticks over an entry of zero name no price',
    kind: 'sl',
    text: '5',
    draft: { riskSide: 'sell', entry: '0' },
    expected: null,
  },
  {
    name: 'ticks of a symbol with no positive tick size name no price',
    kind: 'sl',
    text: '5',
    instrument: instrumentOf('0', 4),
    expected: null,
  },
];

for (const exitCase of EXIT_CASES) {
  test(`ticksToPrice: ${exitCase.name}`, () => {
    const rig = seedRig(exitCase);

    expect(rig.actions().ticksToPrice(exitCase.text, exitCase.kind)).toBe(exitCase.expected);
  });
}

test('priceToTicks counts the ticks between the entry and a price', () => {
  const rig = seedRig({});

  expect(rig.actions().priceToTicks('1.1005')).toBe('5');
});

test('priceToTicks reads the tick size of the session the render was handed', () => {
  const rig = seedRig({});
  expect(rig.actions().priceToTicks('1.1005')).toBe('5');

  const nextSession = createBridgeSessionStores(createSharedBridgeStores());
  nextSession.market.setters.setInstrument(instrumentOf('0.01', 2));
  rig.rerenderWith(nextSession);

  // The same 0.0005 move is a twentieth of the new session's tick, so it rounds to no ticks at all.
  expect(rig.actions().priceToTicks('1.1005')).toBe('0');
});
