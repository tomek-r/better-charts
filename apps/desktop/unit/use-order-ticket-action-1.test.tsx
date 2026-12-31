// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { BridgeSessionStores } from '../src/features/bridge/bridgeSessionStores';
import { useOrderTicketStores } from '../src/features/order-ticket/draft/orderTicketContext';
import type { OrderTicketDraftStore, OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import { useOrderTicketAction } from '../src/features/order-ticket/submit/useOrderTicketAction';
import type { TicketGateSources } from '../src/features/order-ticket/submit/useTicketGateProjection';
import type { AccountSnapshot, BridgeStatus, MarketSnapshot, QuoteSnapshot } from '../src/shared/bridge/types';
import { createTicketTree } from './helpers/ticketTree';
import { accountOf, connectedStatusOf, marketSnapshotOf, quoteOf } from './helpers/tradingData';

const SYMBOL = 'EURUSD';

/** The status the bridge reports once it reached the local terminal. */
const CONNECTED: BridgeStatus = connectedStatusOf({
  marketSession: undefined,
  message: 'Connected to the local bridge.',
});

/** The account the ticket needs, login and server both, before it may check an order. */
const ACCOUNT: AccountSnapshot = accountOf({
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  marginMode: 0,
  currencyDigits: undefined,
});

/** A live quote of the symbol; a buy's stop loss is measured from its bid. */
const QUOTE: QuoteSnapshot = quoteOf(SYMBOL, '1.08420', '1.08430', { last: '1.08425', volume: 12, volumeReal: '12' });

/** The draft of a market buy staged on the chart, sized by hand in units, with no exit yet. */
const STAGED_MARKET_DRAFT: Partial<OrderTicketDraftStore> = {
  stagedOnChart: true,
  riskSide: 'buy',
  orderKind: 'market',
  entry: '1.10000',
  orderVolume: '0.20',
  unitsMode: 'units',
  slOn: false,
  tpOn: false,
  draftVersion: 1,
};

/** The market snapshot of a chart following the symbol, or following none. */
function snapshotOf(symbol: string | undefined): MarketSnapshot {
  return marketSnapshotOf({ complete: false, symbol, timeframe: undefined });
}

type GateProjectionModule = typeof import('../src/features/order-ticket/submit/useTicketGateProjection');

/**
 * How many times the action hook's selector asked the gate projection to derive. The snapshot the hook reads
 * keeps its identity across a write that moves no gate output, so a source the gate must ignore, and a source
 * it must read, only show themselves in the count of derivations that write asked for.
 */
const gateDerivations = vi.hoisted(() => ({ count: 0 }));

vi.mock('../src/features/order-ticket/submit/useTicketGateProjection', async () => {
  const actual = await vi.importActual<GateProjectionModule>(
    '../src/features/order-ticket/submit/useTicketGateProjection',
  );
  return {
    ...actual,
    deriveTicketGateProjection: (source: TicketGateSources) => {
      gateDerivations.count += 1;
      return actual.deriveTicketGateProjection(source);
    },
  };
});

/** The store writes a case may make: the ticket's own stores and the bridge session's. */
interface StoreHandles {
  readonly ticket: OrderTicketStores;
  readonly bridge: BridgeSessionStores;
}

interface ActionRig extends StoreHandles {
  /** What the hook returned in the render that committed last. */
  action(): ReturnType<typeof useOrderTicketAction>;
  /** Runs one store write inside act. */
  change(write: (stores: StoreHandles) => void): void;
  /** Runs one store write inside act and reports how many gate derivations it asked for. */
  derivationsFrom(write: (stores: StoreHandles) => void): number;
}

/** Mounts the hook inside the ticket and bridge the app mounts it in, on a chart workspace of its own. */
function renderActionRig(): ActionRig {
  const tree = createTicketTree();
  const hook = renderHook(() => ({ action: useOrderTicketAction(), ticket: useOrderTicketStores() }), {
    wrapper: tree.Providers,
  });
  const handles: StoreHandles = { ticket: hook.result.current.ticket, bridge: tree.session.stores };
  const run = (write: (stores: StoreHandles) => void): void => {
    tree.write(() => {
      write(handles);
    });
  };
  return {
    ...handles,
    action: () => hook.result.current.action,
    change: run,
    derivationsFrom: (write) => {
      const before = gateDerivations.count;
      run(write);
      return gateDerivations.count - before;
    },
  };
}

/** A mounted hook over a market ticket staged on the chart, with the symbol, account and bridge it reads. */
function readyRig(): ActionRig {
  const rig = renderActionRig();
  rig.change(({ ticket, bridge }) => {
    ticket.draft.setState(STAGED_MARKET_DRAFT);
    bridge.market.setters.setSnapshot(snapshotOf(SYMBOL));
    bridge.account.setters.setAccount(ACCOUNT);
    bridge.connection.setters.setStatus(CONNECTED);
  });
  return rig;
}

interface BridgeWriteOnReadyRig {
  readonly rig: ActionRig;
  /** How many gate derivations the write asked for. */
  readonly derived: number;
}

/**
 * Mounts a rig ready to check an order, makes one bridge write on it, and reports how many gate
 * derivations the write asked for.
 */
function bridgeWriteOnReadyRig(write: (stores: StoreHandles) => void): BridgeWriteOnReadyRig {
  const rig = readyRig();
  expect(rig.action().canCheckOrder).toBe(true);
  const derived = rig.derivationsFrom(write);
  return { rig, derived };
}

beforeEach(() => {
  gateDerivations.count = 0;
});

afterEach(cleanup);

interface QuoteSourceCase {
  readonly name: string;
  readonly draft: Partial<OrderTicketDraftStore>;
  /** How many gate derivations a quote tick of this ticket asks for. */
  readonly derivations: number;
}

/** Both sides of each half of the rule: only a market ticket staged on the chart reads the live quote. */
const QUOTE_SOURCE_CASES: readonly QuoteSourceCase[] = [
  {
    name: 'a market ticket staged on the chart',
    draft: { stagedOnChart: true, orderKind: 'market' },
    derivations: 1,
  },
  {
    name: 'a limit ticket staged on the chart',
    draft: { stagedOnChart: true, orderKind: 'limit' },
    derivations: 0,
  },
  {
    name: 'a market ticket not staged on the chart',
    draft: { stagedOnChart: false, orderKind: 'market' },
    derivations: 0,
  },
  {
    name: 'a limit ticket not staged on the chart',
    draft: { stagedOnChart: false, orderKind: 'limit' },
    derivations: 0,
  },
];

for (const quoteCase of QUOTE_SOURCE_CASES) {
  const verdict = quoteCase.derivations === 0 ? 'ignores' : 'derives on';
  test(`the gate of ${quoteCase.name} ${verdict} a quote tick`, () => {
    const rig = renderActionRig();
    rig.change(({ ticket }) => {
      ticket.draft.setState({ ...STAGED_MARKET_DRAFT, ...quoteCase.draft });
    });

    const derived = rig.derivationsFrom(({ bridge }) => {
      bridge.quote.setters.setQuote(QUOTE);
    });

    expect(derived).toBe(quoteCase.derivations);
  });
}

interface SymbolCase {
  readonly name: string;
  /** The symbol the bridge published before the case publishes the next one. */
  readonly before: string | undefined;
  readonly checkableBefore: boolean;
  readonly after: string | undefined;
  readonly checkableAfter: boolean;
}

/** Both sides of the symbol change the check gate reads, in the direction the symbol moves. */
const SYMBOL_CASES: readonly SymbolCase[] = [
  {
    name: 'opens when the bridge publishes a symbol',
    before: undefined,
    checkableBefore: false,
    after: SYMBOL,
    checkableAfter: true,
  },
  {
    name: 'closes when the bridge clears the symbol',
    before: SYMBOL,
    checkableBefore: true,
    after: undefined,
    checkableAfter: false,
  },
];

for (const symbolCase of SYMBOL_CASES) {
  test(`the check gate ${symbolCase.name}`, () => {
    const rig = renderActionRig();
    rig.change(({ ticket, bridge }) => {
      ticket.draft.setState(STAGED_MARKET_DRAFT);
      bridge.market.setters.setSnapshot(snapshotOf(symbolCase.before));
      bridge.account.setters.setAccount(ACCOUNT);
      bridge.connection.setters.setStatus(CONNECTED);
    });
    expect(rig.action().canCheckOrder).toBe(symbolCase.checkableBefore);

    const derived = rig.derivationsFrom(({ bridge }) => {
      bridge.market.setters.setSnapshot(snapshotOf(symbolCase.after));
    });

    expect(rig.action().canCheckOrder).toBe(symbolCase.checkableAfter);
    expect(derived).toBe(1);
  });
}

test('a bridge write that moves no source the gate reads derives nothing', () => {
  const { rig, derived } = bridgeWriteOnReadyRig(({ bridge }) => {
    bridge.connection.setters.setTauriAvailable(false);
  });

  expect(derived).toBe(0);
  expect(rig.action().canCheckOrder).toBe(true);
});

test('a market session the hook shows nothing of still derives the gate once', () => {
  const { rig, derived } = bridgeWriteOnReadyRig(({ bridge }) => {
    bridge.connection.setters.setStatus({
      ...CONNECTED,
      marketSession: { symbol: SYMBOL, isOpen: true, tradeMode: 4, serverTimeMs: 1_700_000_000_000 },
    });
  });

  expect(derived).toBe(1);
  expect(rig.action().canCheckOrder).toBe(true);
});
