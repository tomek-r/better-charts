// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import {
  createBridgeSessionStores,
  createSharedBridgeStores,
  type BridgeSessionStores,
} from '../src/features/bridge/bridgeSessionStores';
import {
  createOrderTicketStores,
  type OrderTicketDraftStore,
  type OrderTicketStores,
} from '../src/features/order-ticket/draft/orderTicketStores';
import { useOrderTicketPricingActions } from '../src/features/order-ticket/pricing/useOrderTicketPricingActions';
import type { BrokerSymbol } from '../src/shared/bridge/types';
import { brokerSymbolOf } from './helpers/tradingData';

type ExitKind = 'sl' | 'tp';
type ExitUnit = 'ticks' | 'price';
type PricingActions = ReturnType<typeof useOrderTicketPricingActions>;

/** The instrument the ticket prices against: quarter ticks keep every tick count and the zero boundary exact. */
const QUARTER_TICK: BrokerSymbol = brokerSymbolOf({
  description: 'Euro vs US dollar',
  digits: 2,
  tickSize: '0.25',
  pointSize: '0.01',
  volumeMax: '100',
  fillingMode: 0,
  orderMode: 0,
  expirationMode: 0,
  tradeExecution: 0,
  tradeMode: 0,
  tickValueProfit: undefined,
  tickValueLoss: undefined,
  tickValueCurrency: undefined,
});

/** A buy limit ticket entered at 1 with both exits already filled in. */
const DRAFT_AT_ONE: Partial<OrderTicketDraftStore> = {
  orderKind: 'limit',
  riskSide: 'buy',
  entry: '1',
  limitPrice: '',
  stopLoss: '1.5',
  takeProfit: '1.6',
};

interface PricingProps {
  bridgeStores: BridgeSessionStores;
  stores: OrderTicketStores;
}

interface PricingRig {
  readonly stores: OrderTicketStores;
  /** Re-renders the hook on a bridge session of `instrument`, as a symbol switch hands it a new one. */
  reconnect(instrument: BrokerSymbol | undefined): void;
  /** The actions of the render that committed last. */
  actions(): PricingActions;
}

/** A bridge session whose market reports `instrument`; none leaves the tick size unknown. */
function bridgeOf(instrument: BrokerSymbol | undefined): BridgeSessionStores {
  const bridge = createBridgeSessionStores(createSharedBridgeStores());
  bridge.market.setState({ instrument });
  return bridge;
}

/** The hook under test: its render props are the bridge session and the ticket stores it reads. */
function usePricingActions({ bridgeStores, stores }: PricingProps): PricingActions {
  return useOrderTicketPricingActions(bridgeStores, stores);
}

function renderPricing(instrument: BrokerSymbol | undefined, draft: Partial<OrderTicketDraftStore>): PricingRig {
  const stores = createOrderTicketStores();
  stores.draft.setState(draft);
  const hook = renderHook(usePricingActions, { initialProps: { bridgeStores: bridgeOf(instrument), stores } });
  return {
    stores,
    reconnect: (next) => hook.rerender({ bridgeStores: bridgeOf(next), stores }),
    actions: () => hook.result.current,
  };
}

afterEach(cleanup);

interface TickPriceCase {
  readonly name: string;
  readonly text: string;
  readonly kind: ExitKind;
  readonly price: string | null;
}

/** The exit price each tick count earns on the quarter-tick buy ticket entered at 1. */
const TICK_PRICES: readonly TickPriceCase[] = [
  { name: 'three ticks below entry', text: '3', kind: 'sl', price: '0.25' },
  { name: 'four ticks below entry, the price at zero', text: '4', kind: 'sl', price: null },
  { name: 'five ticks below entry, the price below zero', text: '5', kind: 'sl', price: null },
  { name: 'four ticks above entry', text: '4', kind: 'tp', price: '2' },
];

for (const tickPrice of TICK_PRICES) {
  test(`ticksToPrice gives the exit price for ${tickPrice.name}`, () => {
    const rig = renderPricing(QUARTER_TICK, DRAFT_AT_ONE);

    expect(rig.actions().ticksToPrice(tickPrice.text, tickPrice.kind)).toBe(tickPrice.price);
  });
}

test('applyExitTicks leaves both exits as they were when the ticks price at zero', () => {
  const rig = renderPricing(QUARTER_TICK, DRAFT_AT_ONE);

  rig.actions().applyExitTicks('sl', '4');

  const draft = rig.stores.draft.getState();
  expect(draft.stopLoss).toBe('1.5');
  expect(draft.takeProfit).toBe('1.6');
});

interface DigitCase {
  readonly name: string;
  readonly digits: number;
  readonly price: string;
}

/** The same 1.375 conversion at each digit count, including an instrument reporting no decimals at all. */
const DIGIT_CASES: readonly DigitCase[] = [
  { name: 'five digits', digits: 5, price: '1.375' },
  { name: 'no decimals', digits: 0, price: '1' },
];

for (const rounding of DIGIT_CASES) {
  test(`ticksToPrice rounds the exit price at the instrument's ${rounding.name}`, () => {
    const rig = renderPricing({ ...QUARTER_TICK, digits: rounding.digits }, { ...DRAFT_AT_ONE, entry: '1.125' });

    expect(rig.actions().ticksToPrice('1', 'tp')).toBe(rounding.price);
  });
}

interface ClearCase {
  readonly name: string;
  readonly kind: ExitKind;
  readonly text: string;
}

/** Every blank text an exit input can submit, for each of the two exits. */
const CLEAR_CASES: readonly ClearCase[] = [
  { name: 'an empty stop loss', kind: 'sl', text: '' },
  { name: 'a blank stop loss', kind: 'sl', text: '   ' },
  { name: 'an empty take profit', kind: 'tp', text: '' },
  { name: 'a tabbed take profit', kind: 'tp', text: '\t' },
];

for (const blank of CLEAR_CASES) {
  test(`applyExitTicks clears the exit it was handed for ${blank.name} and leaves the other alone`, () => {
    const rig = renderPricing(QUARTER_TICK, DRAFT_AT_ONE);

    rig.actions().applyExitTicks(blank.kind, blank.text);

    const draft = rig.stores.draft.getState();
    expect(draft.stopLoss).toBe(blank.kind === 'sl' ? '' : '1.5');
    expect(draft.takeProfit).toBe(blank.kind === 'tp' ? '' : '1.6');
  });
}

interface SwapCase {
  readonly name: string;
  readonly hasTick: boolean;
  readonly kind: ExitKind;
  readonly unit: ExitUnit;
  readonly after: readonly [ExitUnit, ExitUnit];
}

/** One exit-unit swap: both exits start on `unit`, and `after` is what the stop loss and take profit end on. */
const SWAP_CASES: readonly SwapCase[] = [
  { name: 'a tick stop loss', hasTick: true, kind: 'sl', unit: 'ticks', after: ['price', 'ticks'] },
  { name: 'a price stop loss', hasTick: true, kind: 'sl', unit: 'price', after: ['ticks', 'price'] },
  { name: 'a tick take profit', hasTick: true, kind: 'tp', unit: 'ticks', after: ['ticks', 'price'] },
  { name: 'a price take profit', hasTick: true, kind: 'tp', unit: 'price', after: ['price', 'ticks'] },
  { name: 'a stop loss with no tick size', hasTick: false, kind: 'sl', unit: 'ticks', after: ['ticks', 'ticks'] },
  { name: 'a take profit with no tick size', hasTick: false, kind: 'tp', unit: 'ticks', after: ['ticks', 'ticks'] },
];

for (const exitSwap of SWAP_CASES) {
  test(`swapExitUnit flips ${exitSwap.name} and leaves the other exit's unit alone`, () => {
    const rig = renderPricing(exitSwap.hasTick ? QUARTER_TICK : undefined, {
      ...DRAFT_AT_ONE,
      slUnit: exitSwap.unit,
      tpUnit: exitSwap.unit,
    });

    rig.actions().swapExitUnit(exitSwap.kind);

    const draft = rig.stores.draft.getState();
    expect([draft.slUnit, draft.tpUnit]).toEqual(exitSwap.after);
  });
}

test('ticksToPrice converts against the bridge session the last render was handed', () => {
  const rig = renderPricing(QUARTER_TICK, DRAFT_AT_ONE);
  expect(rig.actions().ticksToPrice('4', 'tp')).toBe('2');

  rig.reconnect(undefined);

  expect(rig.actions().ticksToPrice('4', 'tp')).toBeNull();
});

test('swapExitUnit swaps against the bridge session the last render was handed', () => {
  const rig = renderPricing(QUARTER_TICK, DRAFT_AT_ONE);

  rig.reconnect(undefined);
  rig.actions().swapExitUnit('sl');

  expect(rig.stores.draft.getState().slUnit).toBe('ticks');
});
