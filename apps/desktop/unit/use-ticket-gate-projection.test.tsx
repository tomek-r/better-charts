// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, expect, test } from 'vitest';
import type { BridgeSessionStores } from '../src/features/bridge/bridgeSessionStores';
import type { TicketDerivation } from '../src/features/order-ticket/derivation/deriveOrderTicket';
import type {
  TicketDerivationBroker,
  TicketDerivationDraft,
} from '../src/features/order-ticket/derivation/ticketDerivation';
import type { OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import type { StopDistanceGuard } from '../src/features/order-ticket/exits/stopDistance';
import {
  deriveTicketGateProjection,
  useTicketGateProjection,
  type TicketGateSources,
} from '../src/features/order-ticket/submit/useTicketGateProjection';
import type { AccountSnapshot, BridgeStatus, MarketSessionStatus, MarketSnapshot } from '../src/shared/bridge/types';
import { createTicketTree } from './helpers/ticketTree';
import {
  accountOf,
  brokerSymbolOf,
  connectedStatusOf,
  marketSnapshotOf,
  orderCheckOf,
  quoteOf,
} from './helpers/tradingData';

afterEach(cleanup);

const SYMBOL = 'EURUSD';

/** The instrument the bridge reports: its 20-tick minimum stop distance is 0.20. */
const INSTRUMENT = brokerSymbolOf({
  description: 'Euro / US Dollar',
  tickSize: '0.01',
  pointSize: '0.01',
  volumeMax: '100',
  tradeMode: 0,
  fillingMode: 0,
  orderMode: 0,
  tradeExecution: 0,
  tickValueProfit: undefined,
  tickValueLoss: undefined,
  tickValueCurrency: undefined,
});

/** A live quote whose bid sits 0.23 above the stopped draft's stop loss, clear of the 0.20 minimum. */
const QUOTE = quoteOf(SYMBOL, '1.30000', '1.30020', { last: '1.30010', volume: 10, volumeReal: '10' });

/** The account the ticket needs, login and server both, before it may check or submit. */
const ACCOUNT: AccountSnapshot = accountOf({ accountLogin: '50123456', brokerServer: 'Broker-Demo' });

const OPEN_SESSION: MarketSessionStatus = {
  symbol: SYMBOL,
  isOpen: true,
  tradeMode: 4,
  serverTimeMs: 1_700_000_000_000,
};

const CONNECTED_OPEN: BridgeStatus = connectedStatusOf({ marketSession: OPEN_SESSION });

const CONNECTED_CLOSED: BridgeStatus = connectedStatusOf({ marketSession: { ...OPEN_SESSION, isOpen: false } });

/** A connected bridge whose heartbeat has not reported a session for the symbol yet. */
const CONNECTED_WITHOUT_SESSION: BridgeStatus = connectedStatusOf({ marketSession: undefined });

/** The draft of an eligible market buy staged on the chart, sized by hand in units. */
const ELIGIBLE_DRAFT: TicketDerivationDraft = {
  stagedOnChart: true,
  riskSide: 'buy',
  entry: '1.10000',
  stopLoss: '1.07000',
  takeProfit: '',
  slOn: false,
  tpOn: false,
  orderKind: 'market',
  limitPrice: '',
  timeInForce: 'gtc',
  unitsMode: 'units',
  equityAllocationPercent: '100',
  orderVolume: '0.10',
  draftVersion: 3,
};

/** The same staged buy with its stop loss switched on, so the stop-distance guard measures it. */
const STOPPED_DRAFT: TicketDerivationDraft = { ...ELIGIBLE_DRAFT, slOn: true };

/** The OrderCheck the EA accepted for the eligible draft. */
const ACCEPTED_CHECK = orderCheckOf({
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  checkPrice: '1.10000',
  draftId: 'draft-3',
  draftVersion: 3,
  freeMargin: '10000.00',
  limitPrice: null,
  margin: '0.00',
  marginLevel: '0.00',
  orderKind: 'market',
  requestedEntry: '1.10000',
  stopLoss: null,
  takeProfit: null,
  timeInForce: 'gtc',
  volume: '0.10',
});

const ELIGIBLE_BROKER: TicketDerivationBroker = {
  orderCheck: ACCEPTED_CHECK,
  riskPreview: undefined,
  riskLoading: false,
};

/** A stop-distance guard with neither side too close to its reference. */
const CLEAR_STOP: StopDistanceGuard = { slTooClose: false, tpTooClose: false, reason: undefined };

/** A stop-distance guard whose stop loss sits within the broker's minimum distance. */
const TOO_CLOSE_STOP: StopDistanceGuard = { slTooClose: true, tpTooClose: false, reason: undefined };

const ELIGIBLE_DERIVATION: TicketDerivation = {
  orderCheckEntry: '1.10000',
  orderCheckStopLoss: null,
  orderCheckTakeProfit: null,
  normalizedLimitPrice: null,
  limitPriceValid: true,
  sizingAllowed: true,
  previewRequired: false,
  orderKindDisplay: 'market',
  effectiveVolume: '0.10',
  volumeIssue: undefined,
  orderVolumeValid: true,
  stopGuard: CLEAR_STOP,
  canCheckOrder: true,
  canSubmitOrder: true,
  ticketBlockedReason: undefined,
};

/** What the stores derive before the bridge published anything or the ticket was touched. */
const UNCONNECTED_DERIVATION: TicketDerivation = {
  orderCheckEntry: null,
  orderCheckStopLoss: null,
  orderCheckTakeProfit: null,
  normalizedLimitPrice: null,
  limitPriceValid: true,
  sizingAllowed: true,
  previewRequired: false,
  orderKindDisplay: 'market',
  effectiveVolume: '1',
  volumeIssue: undefined,
  orderVolumeValid: true,
  stopGuard: undefined,
  canCheckOrder: false,
  canSubmitOrder: false,
  ticketBlockedReason: 'Bridge not connected.',
};

const ELIGIBLE_SOURCE: TicketGateSources = {
  symbol: SYMBOL,
  instrument: INSTRUMENT,
  bridgeState: 'connected',
  marketOpen: true,
  accountLogin: ACCOUNT.accountLogin,
  brokerServer: ACCOUNT.brokerServer,
  draft: ELIGIBLE_DRAFT,
  broker: ELIGIBLE_BROKER,
  quote: undefined,
};

interface GateSourceCase {
  /** What the source holds, named by the field or relation the case changes. */
  readonly name: string;
  readonly patch: Partial<TicketGateSources>;
  /** The fields the changed source moves away from the eligible derivation. */
  readonly expected: Partial<TicketDerivation>;
}

const ACCOUNT_UNAVAILABLE: Partial<TicketDerivation> = {
  canCheckOrder: false,
  canSubmitOrder: false,
  ticketBlockedReason: 'Account snapshot unavailable.',
};

const GATE_SOURCE_CASES: readonly GateSourceCase[] = [
  { name: 'no account login', patch: { accountLogin: undefined }, expected: ACCOUNT_UNAVAILABLE },
  { name: 'no broker server', patch: { brokerServer: undefined }, expected: ACCOUNT_UNAVAILABLE },
  { name: 'an empty account login', patch: { accountLogin: '' }, expected: ACCOUNT_UNAVAILABLE },
  { name: 'no instrument', patch: { instrument: undefined }, expected: { stopGuard: undefined } },
  {
    name: 'no symbol',
    patch: { symbol: undefined },
    expected: { canCheckOrder: false, canSubmitOrder: false, ticketBlockedReason: 'Order panel is not ready.' },
  },
  {
    name: 'a disconnected bridge',
    patch: { bridgeState: 'disconnected' },
    expected: { canCheckOrder: false, canSubmitOrder: false, ticketBlockedReason: 'Bridge not connected.' },
  },
  {
    name: 'a closed market session',
    patch: { marketOpen: false },
    expected: {
      canSubmitOrder: false,
      ticketBlockedReason: 'Market is closed for this symbol — trading resumes when the session opens.',
    },
  },
  {
    name: 'an unknown market session',
    patch: { marketOpen: undefined },
    expected: {
      canSubmitOrder: false,
      ticketBlockedReason: 'Market session is unavailable — waiting for the bridge heartbeat.',
    },
  },
];

test('an eligible source derives the whole gate projection', () => {
  expect(deriveTicketGateProjection(ELIGIBLE_SOURCE)).toStrictEqual(ELIGIBLE_DERIVATION);
});

for (const sourceCase of GATE_SOURCE_CASES) {
  test(`the gate projection with ${sourceCase.name} moves exactly the fields that source decides`, () => {
    const projection = deriveTicketGateProjection({ ...ELIGIBLE_SOURCE, ...sourceCase.patch });

    expect(projection).toStrictEqual({ ...ELIGIBLE_DERIVATION, ...sourceCase.expected });
  });
}

/** The store writes a case may make: the ticket's own stores and the bridge session's. */
interface ProjectionStores {
  readonly ticket: OrderTicketStores;
  readonly bridge: BridgeSessionStores;
}

interface ProjectionRig extends ProjectionStores {
  /** One count per commit of the component the hook renders in, so a tick that redraws it shows up. */
  readonly renders: { count: number };
  /** The projection the render that committed last returned. */
  projection(): TicketDerivation;
  /** Runs one batch of store writes inside act. */
  change(write: (stores: ProjectionStores) => void): void;
}

/** Mounts the projection hook inside the ticket and bridge the app mounts it in, on a chart of its own. */
function renderProjectionRig(): ProjectionRig {
  const tree = createTicketTree();
  const renders = { count: 0 };
  const hook = renderHook(
    () => {
      const projection = useTicketGateProjection();
      useEffect(() => {
        renders.count += 1;
      });
      return projection;
    },
    { wrapper: tree.Providers },
  );
  const stores: ProjectionStores = { ticket: tree.stores, bridge: tree.session.stores };
  return {
    ...stores,
    renders,
    projection: () => hook.result.current,
    change: (write) => {
      tree.write(() => {
        write(stores);
      });
    },
  };
}

function snapshotOf(symbol: string): MarketSnapshot {
  return marketSnapshotOf({ complete: false, symbol, timeframe: undefined });
}

/** A mounted hook over an eligible market ticket the bridge and the account published. */
function readyRig(): ProjectionRig {
  const rig = renderProjectionRig();
  rig.change(({ ticket, bridge }) => {
    ticket.draft.setState(ELIGIBLE_DRAFT);
    ticket.broker.setState(ELIGIBLE_BROKER);
    bridge.market.setters.setSnapshot(snapshotOf(SYMBOL));
    bridge.market.setters.setInstrument(INSTRUMENT);
    bridge.connection.setters.setStatus(CONNECTED_OPEN);
    bridge.account.setters.setAccount(ACCOUNT);
    bridge.quote.setters.setQuote(QUOTE);
  });
  return rig;
}

test('the hook derives the eligible projection from the stores it reads', () => {
  const rig = readyRig();

  expect(rig.projection()).toStrictEqual(ELIGIBLE_DERIVATION);
});

test('the hook reports the bridge as not connected before the stores hold anything', () => {
  const rig = renderProjectionRig();

  expect(rig.projection()).toStrictEqual(UNCONNECTED_DERIVATION);
});

interface MarketSessionCase {
  /** What the connected status reports about the session of the symbol. */
  readonly name: string;
  readonly status: BridgeStatus;
  readonly canSubmitOrder: boolean;
  readonly blockedReason: string | undefined;
}

const MARKET_SESSION_CASES: readonly MarketSessionCase[] = [
  { name: 'an open session', status: CONNECTED_OPEN, canSubmitOrder: true, blockedReason: undefined },
  {
    name: 'a closed session',
    status: CONNECTED_CLOSED,
    canSubmitOrder: false,
    blockedReason: 'Market is closed for this symbol — trading resumes when the session opens.',
  },
  {
    name: 'no reported session',
    status: CONNECTED_WITHOUT_SESSION,
    canSubmitOrder: false,
    blockedReason: 'Market session is unavailable — waiting for the bridge heartbeat.',
  },
];

for (const sessionCase of MARKET_SESSION_CASES) {
  const verdict = sessionCase.canSubmitOrder ? 'submits' : 'blocks';
  test(`a connected bridge with ${sessionCase.name} ${verdict} the ticket`, () => {
    const rig = readyRig();
    rig.change(({ bridge }) => {
      bridge.connection.setters.setStatus(sessionCase.status);
    });
    const projection = rig.projection();

    expect(projection.canCheckOrder).toBe(true);
    expect(projection.canSubmitOrder).toBe(sessionCase.canSubmitOrder);
    expect(projection.ticketBlockedReason).toBe(sessionCase.blockedReason);
  });
}

interface AccountCase {
  /** What the account store holds, named by the part of the accepted check's account it breaks. */
  readonly name: string;
  readonly account: AccountSnapshot | undefined;
  readonly canCheckOrder: boolean;
  readonly blockedReason: string;
}

const ACCOUNT_CASES: readonly AccountCase[] = [
  {
    name: 'no account snapshot',
    account: undefined,
    canCheckOrder: false,
    blockedReason: 'Account snapshot unavailable.',
  },
  {
    name: 'another account login',
    account: { ...ACCOUNT, accountLogin: '60543210' },
    canCheckOrder: true,
    blockedReason: 'Order panel is not ready.',
  },
  {
    name: 'another broker server',
    account: { ...ACCOUNT, brokerServer: 'Broker-Live' },
    canCheckOrder: true,
    blockedReason: 'Order panel is not ready.',
  },
];

for (const accountCase of ACCOUNT_CASES) {
  test(`with ${accountCase.name} the ticket cannot submit and names the account step`, () => {
    const rig = readyRig();
    rig.change(({ bridge }) => {
      bridge.account.setters.setAccount(accountCase.account);
    });
    const projection = rig.projection();

    expect(projection.canCheckOrder).toBe(accountCase.canCheckOrder);
    expect(projection.canSubmitOrder).toBe(false);
    expect(projection.ticketBlockedReason).toBe(accountCase.blockedReason);
  });
}

interface AccountPublishCase {
  /** What the newly published account changes about the one the ticket already read. */
  readonly name: string;
  readonly next: AccountSnapshot;
  /** Whether that publish re-renders the component that calls the hook. */
  readonly reRenders: boolean;
}

const ACCOUNT_PUBLISH_CASES: readonly AccountPublishCase[] = [
  { name: 'the same login and server', next: { ...ACCOUNT }, reRenders: false },
  { name: 'another account login', next: { ...ACCOUNT, accountLogin: '60543210' }, reRenders: true },
  { name: 'another broker server', next: { ...ACCOUNT, brokerServer: 'Broker-Live' }, reRenders: true },
];

for (const publishCase of ACCOUNT_PUBLISH_CASES) {
  const verdict = publishCase.reRenders ? 're-renders' : 'does not re-render';
  test(`an account publish of ${publishCase.name} ${verdict} the component`, () => {
    const rig = readyRig();
    const commitsBeforePublish = rig.renders.count;

    rig.change(({ bridge }) => {
      bridge.account.setters.setAccount(publishCase.next);
    });

    expect(rig.renders.count - commitsBeforePublish).toBe(publishCase.reRenders ? 1 : 0);
  });
}

interface QuoteCase {
  /** The draft the quote is published over, named by what it asks the ticket to follow. */
  readonly name: string;
  readonly draft: Partial<TicketDerivationDraft>;
  /** What the stop guard reports while the quote is published. */
  readonly stopGuard: StopDistanceGuard;
  /** How many commits a later quote tick costs the component that calls the hook. */
  readonly tickCommits: number;
}

const QUOTE_CASES: readonly QuoteCase[] = [
  {
    name: 'a market ticket staged on the chart',
    draft: { stagedOnChart: true, orderKind: 'market' },
    stopGuard: CLEAR_STOP,
    tickCommits: 1,
  },
  {
    name: 'a limit ticket staged on the chart',
    draft: { stagedOnChart: true, orderKind: 'limit' },
    stopGuard: TOO_CLOSE_STOP,
    tickCommits: 0,
  },
  {
    name: 'a market ticket not staged on the chart',
    draft: { stagedOnChart: false, orderKind: 'market' },
    stopGuard: TOO_CLOSE_STOP,
    tickCommits: 0,
  },
];

/** Publishes the stopped draft, its symbol and a live quote, as the bridge does before a tick. */
function publishStoppedTicket(rig: ProjectionRig, draft: Partial<TicketDerivationDraft>): void {
  rig.change(({ ticket, bridge }) => {
    ticket.draft.setState({ ...STOPPED_DRAFT, ...draft });
    bridge.market.setters.setSnapshot(snapshotOf(SYMBOL));
    bridge.market.setters.setInstrument(INSTRUMENT);
    bridge.quote.setters.setQuote(QUOTE);
  });
}

for (const quoteCase of QUOTE_CASES) {
  test(`the stop guard of ${quoteCase.name} reads the live quote only when the draft follows it`, () => {
    const rig = renderProjectionRig();
    publishStoppedTicket(rig, quoteCase.draft);

    expect(rig.projection().stopGuard).toStrictEqual(quoteCase.stopGuard);
  });

  const commitVerdict = quoteCase.tickCommits === 1 ? 're-renders' : 'does not re-render';
  test(`a quote tick ${commitVerdict} the component of ${quoteCase.name}`, () => {
    const rig = renderProjectionRig();
    publishStoppedTicket(rig, quoteCase.draft);
    const commitsBeforeTick = rig.renders.count;

    rig.change(({ bridge }) => {
      bridge.quote.setters.setQuote({ ...QUOTE, bid: '1.30010' });
    });

    expect(rig.renders.count - commitsBeforeTick).toBe(quoteCase.tickCommits);
  });
}

test('a quote tick that moves the bid within the minimum distance turns the guard too close', () => {
  const rig = renderProjectionRig();
  publishStoppedTicket(rig, {});
  expect(rig.projection().stopGuard).toStrictEqual(CLEAR_STOP);

  rig.change(({ bridge }) => {
    bridge.quote.setters.setQuote({ ...QUOTE, bid: '1.08000', ask: '1.08020' });
  });
  expect(rig.projection().stopGuard).toStrictEqual(TOO_CLOSE_STOP);
});
