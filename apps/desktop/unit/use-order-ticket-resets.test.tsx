// @vitest-environment jsdom
// Every module states its own imports, so this block is a deliberately independent copy.
// jscpd:ignore-start
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import type { BridgeSessionStores } from '../src/features/bridge/bridgeSessionStores';
import { createBridgeSessionFixture, createOrderTicketFixture } from './helpers/stagingFixtures';
import type { OrderTicketDraftStore, OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import { useOrderTicketResets } from '../src/features/order-ticket/draft/useOrderTicketResets';
import type { BrokerSymbol } from '../src/shared/bridge/types';
import { brokerSymbolOf, filledDraftOf } from './helpers/tradingData';
// jscpd:ignore-end

/** A symbol whose minimum lot differs from every volume the staged draft holds. */
const INSTRUMENT: BrokerSymbol = brokerSymbolOf({
  volumeMin: '0.05',
  volumeMax: '100',
  orderMode: 1,
  tradeExecution: 1,
  tickValueProfit: undefined,
  tickValueLoss: undefined,
  tickValueCurrency: undefined,
});

/** Another symbol, so a new bridge session defaults the volume to a different minimum. */
const OTHER_INSTRUMENT: BrokerSymbol = { ...INSTRUMENT, symbol: 'GBPUSD', volumeMin: '0.25' };

/** A draft away from every default: every field a reset writes starts at another legal value, the staged ticket's values. */
const STAGED_DRAFT: OrderTicketDraftStore = filledDraftOf({ draftVersion: 7 });

/** What clearing the order levels leaves: the five level fields alone return to empty/off. */
const DRAFT_LEVEL_DEFAULTS: Pick<OrderTicketDraftStore, 'slOn' | 'tpOn' | 'stopLoss' | 'takeProfit' | 'entry'> = {
  slOn: false,
  tpOn: false,
  stopLoss: '',
  takeProfit: '',
  entry: '',
};

/** The draft a full reset leaves, with the order volume its symbol's minimum picked. */
function defaultsAfterTicketReset(orderVolume: string): OrderTicketDraftStore {
  return {
    ...STAGED_DRAFT,
    ...DRAFT_LEVEL_DEFAULTS,
    riskSide: '',
    riskAmount: '',
    orderKind: 'market',
    limitPrice: '',
    timeInForce: 'gtc',
    unitsMode: 'units',
    orderVolume,
    volumeManual: false,
    slUnit: 'ticks',
    tpUnit: 'ticks',
    priceMode: 'absolute',
    priceReference: 'ask',
    priceOffset: '0',
    ticketStage: 'edit',
  };
}

interface ResetsProps {
  bridgeStores: BridgeSessionStores;
  stores: OrderTicketStores;
}

/** A bridge session holding one instrument, or none before symbol metadata arrives. */
function bridgeStoresWith(instrument: BrokerSymbol | undefined): BridgeSessionStores {
  const bridgeStores = createBridgeSessionFixture();
  bridgeStores.market.setState({ instrument });
  return bridgeStores;
}

/** A ticket draft where every field a reset writes starts away from its default. */
function stagedStores(): OrderTicketStores {
  const stores = createOrderTicketFixture();
  stores.draft.setState(STAGED_DRAFT);
  return stores;
}

function renderResets(initialProps: ResetsProps) {
  return renderHook(({ bridgeStores, stores }: ResetsProps) => useOrderTicketResets(bridgeStores, stores), {
    initialProps,
  });
}

/** Calls one reset the way the ticket's button does, inside React's act. */
function invokeReset(reset: () => void): void {
  act(() => {
    reset();
  });
}

afterEach(cleanup);

test('the hook returns both reset callbacks and nothing else', () => {
  const { result } = renderResets({
    bridgeStores: bridgeStoresWith(INSTRUMENT),
    stores: stagedStores(),
  });

  expect(Object.keys(result.current).sort()).toEqual(['resetOrderDraft', 'resetTicketToDefaults']);
  expect(typeof result.current.resetOrderDraft).toBe('function');
  expect(typeof result.current.resetTicketToDefaults).toBe('function');
});

test('resetOrderDraft clears only the order levels and leaves every other field alone', () => {
  const stores = stagedStores();
  const { result } = renderResets({ bridgeStores: bridgeStoresWith(INSTRUMENT), stores });

  invokeReset(result.current.resetOrderDraft);

  expect(stores.draft.getState()).toStrictEqual({ ...STAGED_DRAFT, ...DRAFT_LEVEL_DEFAULTS });
});

interface TicketResetCase {
  name: string;
  instrument: BrokerSymbol | undefined;
  expectedVolume: string;
}

/** Both sides of the default volume: a listed symbol's minimum, and no symbol metadata at all. */
const TICKET_RESET_CASES: readonly TicketResetCase[] = [
  { name: 'the symbol minimum', instrument: INSTRUMENT, expectedVolume: '0.05' },
  { name: 'no symbol metadata', instrument: undefined, expectedVolume: '1' },
];

for (const resetCase of TICKET_RESET_CASES) {
  test(`resetTicketToDefaults restores every ticket field to its default with ${resetCase.name}`, () => {
    const stores = stagedStores();
    const { result } = renderResets({
      bridgeStores: bridgeStoresWith(resetCase.instrument),
      stores,
    });

    invokeReset(result.current.resetTicketToDefaults);

    expect(stores.draft.getState()).toStrictEqual(defaultsAfterTicketReset(resetCase.expectedVolume));
  });
}

interface StoresChangeCase {
  reset: 'resetOrderDraft' | 'resetTicketToDefaults';
  expectedDraft: OrderTicketDraftStore;
}

/** Both callbacks must follow new ticket stores and write to those stores, not the ones they first saw. */
const STORES_CHANGE_CASES: readonly StoresChangeCase[] = [
  {
    reset: 'resetOrderDraft',
    expectedDraft: { ...STAGED_DRAFT, ...DRAFT_LEVEL_DEFAULTS },
  },
  {
    reset: 'resetTicketToDefaults',
    expectedDraft: defaultsAfterTicketReset('0.05'),
  },
];

for (const changeCase of STORES_CHANGE_CASES) {
  test(`${changeCase.reset} is rebuilt for new stores and resets the draft it was given`, () => {
    const bridgeStores = bridgeStoresWith(INSTRUMENT);
    const firstStores = stagedStores();
    const secondStores = stagedStores();
    const { result, rerender } = renderResets({ bridgeStores, stores: firstStores });
    const firstReset = result.current[changeCase.reset];

    rerender({ bridgeStores, stores: secondStores });

    expect(result.current[changeCase.reset]).not.toBe(firstReset);
    invokeReset(result.current[changeCase.reset]);
    expect(secondStores.draft.getState()).toStrictEqual(changeCase.expectedDraft);
    expect(firstStores.draft.getState()).toStrictEqual(STAGED_DRAFT);
  });
}

test('resetTicketToDefaults is rebuilt for a new bridge session and uses its instrument', () => {
  const stores = stagedStores();
  const { result, rerender } = renderResets({
    bridgeStores: bridgeStoresWith(INSTRUMENT),
    stores,
  });
  const firstReset = result.current.resetTicketToDefaults;

  rerender({ bridgeStores: bridgeStoresWith(OTHER_INSTRUMENT), stores });

  expect(result.current.resetTicketToDefaults).not.toBe(firstReset);
  invokeReset(result.current.resetTicketToDefaults);
  expect(stores.draft.getState()).toStrictEqual(defaultsAfterTicketReset('0.25'));
});
