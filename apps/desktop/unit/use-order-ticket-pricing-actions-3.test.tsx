// @vitest-environment jsdom
import { Profiler } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { BridgeSessionScope } from '../src/features/bridge/BridgeSessionProvider';
import { createBridgeSession } from '../src/features/bridge/bridgeSession';
import {
  createBridgeSessionStores,
  createSharedBridgeStores,
  type BridgeSessionStores,
} from '../src/features/bridge/bridgeSessionStores';
import { createBridgeStartup } from '../src/features/bridge/bridgeStartup';
import { createChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import {
  createOrderTicketStores,
  type OrderTicketDraftStore,
  type OrderTicketStores,
} from '../src/features/order-ticket/draft/orderTicketStores';
import {
  useOrderTicketOffsetPriceSync,
  useOrderTicketPricingActions,
} from '../src/features/order-ticket/pricing/useOrderTicketPricingActions';
import type { BrokerSymbol, QuoteSnapshot } from '../src/shared/bridge/types';
import { quoteOf, testSymbolOf } from './helpers/tradingData';

afterEach(cleanup);

/** The one instrument the offset sync reads: two digits, one tick of a cent. */
const INSTRUMENT: BrokerSymbol = testSymbolOf({
  fillingMode: 1,
  orderMode: 1,
  expirationMode: 1,
  tradeExecution: 1,
  tradeMode: 1,
});

/** The live quote of every case: an ask of 100.10, four ticks above the entry the offset names. */
const LIVE_QUOTE: QuoteSnapshot = quoteOf('TEST', '100.00', '100.10', {
  timeMs: 1,
  last: '100.05',
  volume: 1,
  volumeReal: '1',
});

/** A quote whose ask is no reference price at all, so no entry can be built out of it. */
const ZERO_QUOTE: QuoteSnapshot = { ...LIVE_QUOTE, ask: '0' };

/** The draft each case starts from: an entry the effect must replace, on a limit order offset from the ask. */
const OFFSET_DRAFT: Partial<OrderTicketDraftStore> = {
  orderKind: 'limit',
  ticketStage: 'edit',
  priceMode: 'offset',
  priceReference: 'ask',
  priceOffset: '4',
  entry: 'stale',
};

interface BridgeRig {
  /** The session stores the sync reads: the case's instrument and its quote. */
  readonly stores: BridgeSessionStores;
  /** The scope that puts a hook under this session. */
  readonly Scope: ({ children }: { children: ReactNode }) => ReactElement;
}

/** One bridge session under its scope, seeded with the instrument and the quote of one case. */
function bridgeRig(instrument: BrokerSymbol, quote: QuoteSnapshot): BridgeRig {
  const session = createBridgeSession({
    shared: { stores: createSharedBridgeStores(), startup: createBridgeStartup() },
    workspace: createChartWorkspace(),
  });
  session.stores.market.setState({ instrument });
  session.stores.quote.setState({ quote });
  return {
    stores: session.stores,
    Scope: ({ children }) => <BridgeSessionScope session={session}>{children}</BridgeSessionScope>,
  };
}

/** Mounts the offset sync over a fresh ticket draft seeded with one case's fields. */
function mountOffsetSync(bridge: BridgeRig, patch: Partial<OrderTicketDraftStore>): OrderTicketStores {
  const stores = createOrderTicketStores();
  stores.draft.setState({ ...OFFSET_DRAFT, ...patch });
  renderHook(() => useOrderTicketOffsetPriceSync(stores), { wrapper: bridge.Scope });
  return stores;
}

interface OffsetSyncCase {
  readonly name: string;
  readonly patch: Partial<OrderTicketDraftStore>;
  readonly quote: QuoteSnapshot;
  readonly entry: string;
}

/** The entry each draft and quote earns: rewritten to 100.10 + 4 ticks, left alone, or cleared. */
const OFFSET_SYNC_CASES: readonly OffsetSyncCase[] = [
  { name: 'an offset limit order at edit', patch: {}, quote: LIVE_QUOTE, entry: '100.14' },
  { name: 'a market order at edit', patch: { orderKind: 'market' }, quote: LIVE_QUOTE, entry: 'stale' },
  { name: 'an absolute limit order at edit', patch: { priceMode: 'absolute' }, quote: LIVE_QUOTE, entry: 'stale' },
  { name: 'an offset limit order at review', patch: { ticketStage: 'review' }, quote: LIVE_QUOTE, entry: 'stale' },
  { name: 'an offset of nothing but spaces', patch: { priceOffset: '   ' }, quote: LIVE_QUOTE, entry: '' },
  { name: 'a quote with no reference price', patch: {}, quote: ZERO_QUOTE, entry: '' },
];

for (const syncCase of OFFSET_SYNC_CASES) {
  test(`the offset sync leaves the entry of ${syncCase.name} at "${syncCase.entry}"`, () => {
    const stores = mountOffsetSync(bridgeRig(INSTRUMENT, syncCase.quote), syncCase.patch);

    expect(stores.draft.getState().entry).toBe(syncCase.entry);
  });
}

test('the offset sync rewrites the entry when the offset or the quote moves', () => {
  const bridge = bridgeRig(INSTRUMENT, LIVE_QUOTE);
  const stores = mountOffsetSync(bridge, {});

  act(() => {
    stores.setters.draft.setPriceOffset('6');
  });
  expect(stores.draft.getState().entry).toBe('100.16');

  act(() => {
    bridge.stores.quote.setState({ quote: { ...LIVE_QUOTE, timeMs: 2, ask: '100.20' } });
  });
  expect(stores.draft.getState().entry).toBe('100.26');
});

interface QuoteTickCase {
  readonly name: string;
  readonly patch: Partial<OrderTicketDraftStore>;
  readonly commits: number;
}

/** A quote tick reaches the ticket only while the draft edits an offset of a non-market order. */
const QUOTE_TICK_CASES: readonly QuoteTickCase[] = [
  { name: 'an offset limit order at edit', patch: {}, commits: 1 },
  { name: 'a market order at edit', patch: { orderKind: 'market' }, commits: 0 },
  { name: 'an absolute limit order at edit', patch: { priceMode: 'absolute' }, commits: 0 },
  { name: 'an offset limit order at review', patch: { ticketStage: 'review' }, commits: 0 },
];

function OffsetSyncProbe({ stores }: { stores: OrderTicketStores }) {
  useOrderTicketOffsetPriceSync(stores);
  return null;
}

for (const tickCase of QUOTE_TICK_CASES) {
  test(`a quote tick commits ${tickCase.commits} time(s) for ${tickCase.name}`, () => {
    const bridge = bridgeRig(INSTRUMENT, LIVE_QUOTE);
    const Scope = bridge.Scope;
    const stores = createOrderTicketStores();
    stores.draft.setState({ ...OFFSET_DRAFT, ...tickCase.patch });
    let commits = 0;
    render(
      <Profiler
        id="offset-sync"
        onRender={() => {
          commits += 1;
        }}
      >
        <Scope>
          <OffsetSyncProbe stores={stores} />
        </Scope>
      </Profiler>,
    );
    commits = 0;

    act(() => {
      bridge.stores.quote.setState({ quote: { ...LIVE_QUOTE, timeMs: 2, ask: '100.20' } });
    });

    expect(commits).toBe(tickCase.commits);
  });
}

interface PricingActionsRig {
  readonly stores: OrderTicketStores;
  /** The pricing actions of the render that committed last. */
  readonly actions: () => ReturnType<typeof useOrderTicketPricingActions>;
}

/** Mounts the pricing actions of one fresh ticket over a bridge session with no instrument and no quote. */
function mountPricingActions(): PricingActionsRig {
  const bridgeStores = createBridgeSessionStores(createSharedBridgeStores());
  const stores = createOrderTicketStores();
  const hook = renderHook(() => useOrderTicketPricingActions(bridgeStores, stores));
  return { stores, actions: () => hook.result.current };
}

interface ExitSwitchCase {
  readonly kind: 'sl' | 'tp';
  readonly slOn: boolean;
  readonly tpOn: boolean;
}

/** Each exit the ticket can switch on, and the pair of switches it leaves behind. */
const EXIT_SWITCH_CASES: readonly ExitSwitchCase[] = [
  { kind: 'sl', slOn: true, tpOn: false },
  { kind: 'tp', slOn: false, tpOn: true },
];

for (const exitSwitch of EXIT_SWITCH_CASES) {
  test(`toggleExit turns the ${exitSwitch.kind} exit on and leaves the other exit alone`, () => {
    const rig = mountPricingActions();

    act(() => {
      rig.actions().toggleExit(exitSwitch.kind, true);
    });

    expect(rig.stores.draft.getState().slOn).toBe(exitSwitch.slOn);
    expect(rig.stores.draft.getState().tpOn).toBe(exitSwitch.tpOn);
  });
}

test('toggleExit writes the draft store of the render that committed last', () => {
  const bridgeStores = createBridgeSessionStores(createSharedBridgeStores());
  const first = createOrderTicketStores();
  const second = createOrderTicketStores();
  const hook = renderHook(
    ({ stores }: { stores: OrderTicketStores }) => useOrderTicketPricingActions(bridgeStores, stores),
    { initialProps: { stores: first } },
  );
  const firstToggle = hook.result.current.toggleExit;

  hook.rerender({ stores: second });
  expect(hook.result.current.toggleExit).not.toBe(firstToggle);

  act(() => {
    hook.result.current.toggleExit('sl', true);
  });
  expect(second.draft.getState().slOn).toBe(true);
  expect(first.draft.getState().slOn).toBe(false);
});
