// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { createBridgeSessionStores, createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import {
  createOrderTicketStores,
  type OrderTicketDraftStore,
} from '../src/features/order-ticket/draft/orderTicketStores';
import { useOrderTicketPricingActions } from '../src/features/order-ticket/pricing/useOrderTicketPricingActions';
import type { BrokerSymbol } from '../src/shared/bridge/types';

afterEach(cleanup);

/** A five-decimal market: its tick is the last of the digits it reports. */
const GOLD_INSTRUMENT: BrokerSymbol = {
  symbol: 'XAUUSD',
  description: 'Gold vs US dollar',
  digits: 5,
  tickSize: '0.00001',
  pointSize: '0.00001',
  contractSize: '100',
  volumeMin: '0.01',
  volumeMax: '50',
  volumeStep: '0.01',
  stopsLevel: 3,
  freezeLevel: 4,
  fillingMode: 2,
  orderMode: 2,
  expirationMode: 2,
  tradeExecution: 2,
  tradeMode: 2,
};

/** A quarter-tick market reporting no decimals at all. */
const NO_DECIMAL_INSTRUMENT: BrokerSymbol = { ...GOLD_INSTRUMENT, digits: 0, tickSize: '0.25' };

/** A market whose tick size is zero, so its ticks cannot move a price. */
const ZERO_TICK_INSTRUMENT: BrokerSymbol = { ...GOLD_INSTRUMENT, tickSize: '0' };

/** A buy limit ticket entered at 1.085, so the exit price is that entry moved by the ticks submitted. */
const BUY_LIMIT_AT_1085: Partial<OrderTicketDraftStore> = {
  orderKind: 'limit',
  riskSide: 'buy',
  entry: '1.085',
  limitPrice: '',
};

interface ExitPriceCase {
  readonly name: string;
  readonly instrument: BrokerSymbol | undefined;
  readonly text: string;
  readonly kind: 'sl' | 'tp';
  readonly price: string | null;
}

/** The exit price each market gives for the tick text submitted on the buy limit ticket at 1.085. */
const EXIT_PRICE_CASES: readonly ExitPriceCase[] = [
  { name: 'five digits', instrument: GOLD_INSTRUMENT, text: '3', kind: 'sl', price: '1.08497' },
  { name: 'no decimals', instrument: NO_DECIMAL_INSTRUMENT, text: '1', kind: 'tp', price: '1' },
  { name: 'no instrument loaded', instrument: undefined, text: '3', kind: 'sl', price: null },
  { name: 'a zero tick size', instrument: ZERO_TICK_INSTRUMENT, text: '3', kind: 'sl', price: null },
];

for (const exit of EXIT_PRICE_CASES) {
  test(`ticksToPrice gives ${exit.price} for ${exit.text} ticks on ${exit.name}`, () => {
    const bridgeStores = createBridgeSessionStores(createSharedBridgeStores());
    bridgeStores.market.setState({ instrument: exit.instrument });
    const ticket = createOrderTicketStores();
    ticket.draft.setState(BUY_LIMIT_AT_1085);
    const hook = renderHook(() => useOrderTicketPricingActions(bridgeStores, ticket));

    expect(hook.result.current.ticksToPrice(exit.text, exit.kind)).toBe(exit.price);
  });
}
