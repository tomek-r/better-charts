// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { createBridgeSessionStores, createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import {
  createOrderTicketStores,
  type OrderTicketDraftStore,
  type OrderTicketStores,
} from '../src/features/order-ticket/draft/orderTicketStores';
import { useOrderTicketPricingActions } from '../src/features/order-ticket/pricing/useOrderTicketPricingActions';
import type { BrokerSymbol, QuoteSnapshot } from '../src/shared/bridge/types';
import { brokerSymbolOf, quoteOf } from './helpers/tradingData';

afterEach(cleanup);

/** A symbol of three decimals whose tick is a power of two, so every exit price below lands exactly on it. */
function brokerSymbol(changes: Partial<BrokerSymbol> = {}): BrokerSymbol {
  return brokerSymbolOf({
    description: 'Euro vs US dollar',
    digits: 3,
    tickSize: '0.125',
    pointSize: '0.125',
    volumeMax: '50',
    stopsLevel: 2,
    freezeLevel: 4,
    fillingMode: 2,
    orderMode: 3,
    expirationMode: 1,
    tickValueProfit: undefined,
    tickValueLoss: undefined,
    tickValueCurrency: undefined,
    ...changes,
  });
}

/** The symbol every case reads unless it names its own. */
const SYMBOL = brokerSymbol();

/** The same symbol with a single decimal, so a price has to round to a tenth. */
const ONE_DIGIT = brokerSymbol({ digits: 1 });

/** The same symbol with two decimals: the four-decimal live quote must not override them. */
const TWO_DIGIT = brokerSymbol({ digits: 2 });

/** The same symbol with a tick size of zero, which turns no count of ticks into a price. */
const ZERO_TICK = brokerSymbol({ tickSize: '0' });

/** The same symbol with a negative tick size, which turns no count of ticks into a price either. */
const NEGATIVE_TICK = brokerSymbol({ tickSize: '-0.25' });

/** A live quote of four-decimal prices: the precision a ticket could only take from the quote. */
const FOUR_DIGIT_QUOTE: QuoteSnapshot = quoteOf('EURUSD', '1.1000', '1.1001', {
  timeMs: 7,
  volume: 3,
  volumeReal: '3',
  flags: 1,
});

/** The draft every case starts from: a limit buy at 100, its two exits already stored above and below it. */
const EXIT_DRAFT: Partial<OrderTicketDraftStore> = {
  orderKind: 'limit',
  riskSide: 'buy',
  entry: '100',
  limitPrice: '',
  stopLoss: '98.5',
  takeProfit: '101.5',
};

interface ExitSession {
  /** The market's instrument; undefined while the symbol info has not arrived. */
  readonly instrument: BrokerSymbol | undefined;
  readonly quote?: QuoteSnapshot;
  readonly draft: Partial<OrderTicketDraftStore>;
}

interface ExitRig {
  /** The ticket stores the pricing actions write. */
  readonly stores: OrderTicketStores;
  /** The pricing actions of the render that committed last. */
  readonly actions: () => ReturnType<typeof useOrderTicketPricingActions>;
}

/** Mounts the pricing actions over one bridge session, one ticket draft and its exit callbacks. */
function mountExitPricing(session: ExitSession): ExitRig {
  const bridgeStores = createBridgeSessionStores(createSharedBridgeStores());
  bridgeStores.market.setState({ instrument: session.instrument });
  if (session.quote !== undefined) {
    bridgeStores.quote.setState({ quote: session.quote });
  }
  const stores = createOrderTicketStores();
  stores.draft.setState({ ...EXIT_DRAFT, ...session.draft });
  const hook = renderHook(() => useOrderTicketPricingActions(bridgeStores, stores));
  return { stores, actions: () => hook.result.current };
}

interface ExitCase extends ExitSession {
  readonly name: string;
  readonly kind: 'sl' | 'tp';
  readonly text: string;
  /** The price the tick count earns, or null when no price can be built at all. */
  readonly price: string | null;
}

/** The price a tick count earns on the entry of its draft: entry ± ticks × tick size, at the symbol's digits. */
const EXIT_CASES: readonly ExitCase[] = [
  { name: 'a buy stop loss', instrument: SYMBOL, draft: {}, kind: 'sl', text: '5', price: '99.375' },
  { name: 'a buy take profit', instrument: SYMBOL, draft: {}, kind: 'tp', text: '5', price: '100.625' },
  {
    name: 'a sell stop loss',
    instrument: SYMBOL,
    draft: { riskSide: 'sell' },
    kind: 'sl',
    text: '5',
    price: '100.625',
  },
  {
    name: 'a sell take profit',
    instrument: SYMBOL,
    draft: { riskSide: 'sell' },
    kind: 'tp',
    text: '5',
    price: '99.375',
  },
  {
    name: 'a resting limit entry',
    instrument: SYMBOL,
    draft: { orderKind: 'stop_limit', limitPrice: '200' },
    kind: 'sl',
    text: '5',
    price: '199.375',
  },
  { name: 'no ticks at all', instrument: SYMBOL, draft: {}, kind: 'sl', text: '0', price: '100' },
  { name: 'the last tick above zero', instrument: SYMBOL, draft: {}, kind: 'sl', text: '799', price: '0.125' },
  { name: 'a tick beyond zero', instrument: SYMBOL, draft: {}, kind: 'sl', text: '800', price: null },
  { name: 'a tick size of zero', instrument: ZERO_TICK, draft: {}, kind: 'sl', text: '5', price: null },
  { name: 'a negative tick size', instrument: NEGATIVE_TICK, draft: {}, kind: 'sl', text: '5', price: null },
  {
    name: 'no symbol info yet',
    instrument: undefined,
    quote: FOUR_DIGIT_QUOTE,
    draft: {},
    kind: 'sl',
    text: '5',
    price: null,
  },
  { name: 'a one-decimal symbol', instrument: ONE_DIGIT, draft: {}, kind: 'sl', text: '5', price: '99.4' },
  {
    name: 'a two-decimal symbol under a four-decimal quote',
    instrument: TWO_DIGIT,
    quote: FOUR_DIGIT_QUOTE,
    draft: {},
    kind: 'sl',
    text: '5',
    price: '99.38',
  },
  { name: 'a non-numeric entry', instrument: SYMBOL, draft: { entry: 'n/a' }, kind: 'sl', text: '5', price: null },
  { name: 'an entry of zero', instrument: SYMBOL, draft: { entry: '0' }, kind: 'sl', text: '5', price: null },
  {
    name: 'a zero entry on a sell',
    instrument: SYMBOL,
    draft: { entry: '0', riskSide: 'sell' },
    kind: 'sl',
    text: '5',
    price: null,
  },
  { name: 'a negative tick count', instrument: SYMBOL, draft: {}, kind: 'sl', text: '-1', price: null },
  { name: 'a tick count that is no number', instrument: SYMBOL, draft: {}, kind: 'sl', text: 'five', price: null },
];

for (const exitCase of EXIT_CASES) {
  test(`ticksToPrice for ${exitCase.name} is ${exitCase.price}`, () => {
    const rig = mountExitPricing(exitCase);

    expect(rig.actions().ticksToPrice(exitCase.text, exitCase.kind)).toBe(exitCase.price);
  });
}

interface ExitWriteCase {
  readonly name: string;
  readonly kind: 'sl' | 'tp';
  readonly text: string;
  readonly stopLoss: string;
  readonly takeProfit: string;
}

/** Each exit write: the field it fills or clears, and the other exit it has to leave as it was. */
const EXIT_WRITE_CASES: readonly ExitWriteCase[] = [
  { name: 'a stop loss price', kind: 'sl', text: '5', stopLoss: '99.375', takeProfit: '101.5' },
  { name: 'a take profit price', kind: 'tp', text: '5', stopLoss: '98.5', takeProfit: '100.625' },
  { name: 'an emptied stop loss', kind: 'sl', text: '   ', stopLoss: '', takeProfit: '101.5' },
  { name: 'an emptied take profit', kind: 'tp', text: '', stopLoss: '98.5', takeProfit: '' },
  { name: 'a stop loss beyond zero', kind: 'sl', text: '800', stopLoss: '98.5', takeProfit: '101.5' },
];

for (const writeCase of EXIT_WRITE_CASES) {
  test(`applyExitTicks writes ${writeCase.name} into the draft`, () => {
    const rig = mountExitPricing({ instrument: SYMBOL, draft: {} });

    act(() => {
      rig.actions().applyExitTicks(writeCase.kind, writeCase.text);
    });

    expect(rig.stores.draft.getState().stopLoss).toBe(writeCase.stopLoss);
    expect(rig.stores.draft.getState().takeProfit).toBe(writeCase.takeProfit);
  });
}

test('an exit on a session with no symbol info leaves both stored exits as they were', () => {
  const rig = mountExitPricing({ instrument: undefined, draft: {} });

  act(() => {
    rig.actions().applyExitTicks('sl', '5');
    rig.actions().applyExitTicks('tp', '5');
  });

  expect(rig.stores.draft.getState().stopLoss).toBe('98.5');
  expect(rig.stores.draft.getState().takeProfit).toBe('101.5');
});
