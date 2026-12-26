// @vitest-environment jsdom
import { act, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createSharedBridgeStores, type SharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import {
  expectRiskPreviewAnswered,
  mountSharedBridgeEffects,
  trackStartupSettlement,
  type SharedEffectRig,
} from './helpers/sharedBridgeEffectsRig';
import type {
  AccountSnapshot,
  BridgeStatus,
  OrderCheckError,
  RiskPreview,
  RiskPreviewError,
} from '../src/shared/bridge/types';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { accountOf, connectedStatusOf, portfolioOf, riskPreviewOf } from './helpers/tradingData';

/** The account the host sends over the wire at startup; the stores hold it normalized. */
const ACCOUNT_ON_WIRE = accountOf({
  accountLogin: '88012345',
  brokerServer: 'Broker-Demo',
  currency: 'EUR',
  balance: '2500.00',
  equity: '2490.00',
  margin: '120.00',
  freeMargin: '2370.00',
  marginLevel: '2075.00',
  leverage: 30,
  currencyDigits: undefined,
});

/** The symbol the chart on screen shows, so the ticket's answers belong to it. */
const SHOWN_SYMBOL = 'GBPUSD';

/** The status the host reports at startup: one connected session on the account above. */
const STARTUP_SESSION = connectedStatusOf({
  marketSession: undefined,
  terminal: 'MetaTrader 5',
  account: ACCOUNT_ON_WIRE.accountLogin,
  server: ACCOUNT_ON_WIRE.brokerServer,
});

/** The portfolio the host holds for that session at startup. */
const SESSION_PORTFOLIO = portfolioOf({
  accountLogin: ACCOUNT_ON_WIRE.accountLogin,
  brokerServer: ACCOUNT_ON_WIRE.brokerServer,
  capturedAtMs: 1_700_222_000_000,
});

/** The account the bridge publishes while the app runs, on the session's server. */
const LATER_ACCOUNT: AccountSnapshot = { ...ACCOUNT_ON_WIRE, accountLogin: '88055555', balance: '3100.00' };

/** A second published account, so the order the two held snapshots land in is visible. */
const LAST_ACCOUNT: AccountSnapshot = { ...ACCOUNT_ON_WIRE, accountLogin: '88077777', equity: '2700.00' };

/** One status the bridge publishes after startup, and whether it starts a new session. */
interface SessionCase {
  readonly name: string;
  readonly status: BridgeStatus;
  readonly restartsSession: boolean;
}

const SESSION_CASES: readonly SessionCase[] = [
  {
    name: 'a connected heartbeat of the same session',
    status: { ...STARTUP_SESSION, protocolVersion: '1.4' },
    restartsSession: false,
  },
  {
    name: 'a connecting status of the same session',
    status: { ...STARTUP_SESSION, state: 'connecting', message: 'Waiting for the EA.' },
    restartsSession: true,
  },
  {
    name: 'a connected status naming another account',
    status: { ...STARTUP_SESSION, account: '88099999', message: 'Account switched.' },
    restartsSession: true,
  },
];

/** The draft version the ticket on screen is editing. */
const DRAFT_VERSION = 9;

/** The check generation the ticket is waiting on. */
const PENDING_GENERATION = 3;

/** The check the ticket still awaits: its generation, its draft and the session's account. */
const PENDING_CHECK = {
  generation: PENDING_GENERATION,
  draftVersion: DRAFT_VERSION,
  symbol: SHOWN_SYMBOL,
  accountLogin: ACCOUNT_ON_WIRE.accountLogin,
  brokerServer: ACCOUNT_ON_WIRE.brokerServer,
};

/** The sizing preview the bridge answers that draft with. */
const RISK_PREVIEW = riskPreviewOf({
  symbol: SHOWN_SYMBOL,
  side: 'sell',
  draftVersion: DRAFT_VERSION,
  entry: '1.26250',
  stopLoss: '1.26600',
  takeProfit: '1.25600',
  riskBudget: '75.00',
  volume: '0.30',
  estimatedRisk: '75.00',
  estimatedReward: '150.00',
  estimatedMargin: '40.00',
  currency: 'EUR',
  quotedAtMs: 1_700_222_100_000,
});

/** The preview of a symbol the chart does not show. */
const OTHER_SYMBOL_PREVIEW: RiskPreview = { ...RISK_PREVIEW, symbol: 'USDJPY' };

/** The failure the bridge answers that draft with. */
const RISK_PREVIEW_ERROR: RiskPreviewError = { draftVersion: DRAFT_VERSION, message: 'Not in Market Watch.' };

/** The failure the bridge answers a pending check with. */
const ORDER_CHECK_ERROR: OrderCheckError = {
  draftVersion: DRAFT_VERSION,
  draftId: 'check-9',
  code: 'TRADE_DISABLED',
  message: 'Algo trading is disabled.',
};

/** One check answer the ticket no longer awaits: stale by draft, or by generation. */
interface StaleCheckCase {
  readonly name: string;
  readonly generation: number;
  readonly draftVersion: number;
}

const STALE_CHECKS: readonly StaleCheckCase[] = [
  { name: 'an older draft', generation: PENDING_GENERATION, draftVersion: DRAFT_VERSION - 1 },
  { name: 'an older generation', generation: PENDING_GENERATION + 1, draftVersion: DRAFT_VERSION },
];

/** The host each case talks to; every answer is scripted by the case itself. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost();
});

afterEach(() => {
  cleanup();
  host.restore();
  vi.restoreAllMocks();
});

/** Mounts the shared effect over real stores, for the account and symbol the case shows. */
function mountSharedEffects(stores?: SharedBridgeStores): SharedEffectRig {
  return mountSharedBridgeEffects({
    accountLogin: ACCOUNT_ON_WIRE.accountLogin,
    brokerServer: ACCOUNT_ON_WIRE.brokerServer,
    currentSymbol: SHOWN_SYMBOL,
    stores,
  });
}

/** Scripts the three reads the shared startup sends with the state the host holds. */
function answerStartup(): void {
  host.replies.get_bridge_status = () => STARTUP_SESSION;
  host.replies.get_account_snapshot = () => ACCOUNT_ON_WIRE;
  host.replies.get_portfolio_snapshot = () => SESSION_PORTFOLIO;
}

/** Lets the mounted effect reach its next await and every answer the host already gave. */
async function flushHost(): Promise<void> {
  for (let turn = 0; turn < 2; turn += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

/** A bridge status the host still owes, so a startup read can outlive the mounted effect. */
function owedStatus(): { reply: () => Promise<BridgeStatus>; answer: (status: BridgeStatus) => void } {
  let answer: (status: BridgeStatus) => void = () => undefined;
  const promise = new Promise<BridgeStatus>((resolve) => {
    answer = resolve;
  });
  return { reply: () => promise, answer: (status) => answer(status) };
}

/** Scripts a startup whose bridge status the host still owes, with the account and portfolio already answered. */
function holdBridgeStatusAtStartup(): ReturnType<typeof owedStatus> {
  const owed = owedStatus();
  host.replies.get_bridge_status = owed.reply;
  host.replies.get_account_snapshot = () => ACCOUNT_ON_WIRE;
  host.replies.get_portfolio_snapshot = () => SESSION_PORTFOLIO;
  return owed;
}

/** Mounts the effect with the startup answered, and the ticket on screen waiting on a risk preview of its draft. */
async function mountTicketAwaitingRisk(): Promise<SharedEffectRig> {
  answerStartup();
  const rig = mountSharedEffects();
  await flushHost();
  rig.ticket.coordination.riskVersion.current = DRAFT_VERSION;
  rig.ticket.setters.broker.setRiskLoading(true);
  return rig;
}

test('the run starts on the connection status the stores hold, before the host is asked', async () => {
  const stores = createSharedBridgeStores();
  const seededStatus: BridgeStatus = { state: 'connecting', message: 'Waiting for the local bridge to start.' };
  stores.connection.setters.setStatus(seededStatus);
  const readConnection = stores.connection.getState.bind(stores.connection);
  const steps: string[] = [];
  const statusesRead: BridgeStatus[] = [];
  vi.spyOn(stores.connection, 'getState').mockImplementation(() => {
    steps.push('connection-read');
    const connection = readConnection();
    statusesRead.push(connection.status);
    return connection;
  });
  answerStartup();
  host.replies.get_bridge_status = () => {
    steps.push('host-read');
    return STARTUP_SESSION;
  };

  const rig = mountSharedEffects(stores);
  await flushHost();

  expect(steps.slice(0, 2)).toStrictEqual(['connection-read', 'host-read']);
  expect(statusesRead[0]).toStrictEqual(seededStatus);
  expect(rig.stores.connection.getState().status).toStrictEqual(STARTUP_SESSION);
});

test('unmounting before the startup read answers drops the listeners and leaves the stores untouched', async () => {
  answerStartup();
  host.replies.get_bridge_status = () => new Promise<BridgeStatus>(() => undefined);
  const rig = mountSharedEffects();
  const settlement = trackStartupSettlement(rig.startup);
  await flushHost();

  rig.unmount();
  await host.emit('account-snapshot', LATER_ACCOUNT);
  await host.emit('bridge-status', STARTUP_SESSION);
  await host.emit('portfolio-snapshot', SESSION_PORTFOLIO);

  expect(rig.stores.connection.getState()).toStrictEqual({
    status: { state: 'disconnected', message: 'Waiting for the local bridge to start.' },
    tauriAvailable: true,
  });
  expect(rig.stores.account.getState().account).toBeUndefined();
  expect(rig.stores.portfolio.getState().portfolio).toBeUndefined();
  expect(rig.accountLoginRef.current).toBe(ACCOUNT_ON_WIRE.accountLogin);
  expect(rig.brokerServerRef.current).toBe(ACCOUNT_ON_WIRE.brokerServer);
  expect(settlement.settledAs).toBeUndefined();
});

test('a startup answer that lands after unmount writes nothing and settles nothing', async () => {
  const owed = holdBridgeStatusAtStartup();
  const rig = mountSharedEffects();
  const settlement = trackStartupSettlement(rig.startup);
  await flushHost();
  expect(host.calls.map((call) => call.command)).toStrictEqual([
    'get_bridge_status',
    'get_account_snapshot',
    'get_portfolio_snapshot',
  ]);

  rig.unmount();
  await act(async () => {
    owed.answer(STARTUP_SESSION);
  });
  await flushHost();

  expect(rig.stores.connection.getState().status.state).toBe('disconnected');
  expect(rig.stores.account.getState().account).toBeUndefined();
  expect(settlement.settledAs).toBeUndefined();
});

test('a host that holds no account or portfolio leaves both shared stores empty', async () => {
  host.replies.get_bridge_status = () => STARTUP_SESSION;
  host.replies.get_account_snapshot = () => null;
  host.replies.get_portfolio_snapshot = () => null;
  const rig = mountSharedEffects();
  const settlement = trackStartupSettlement(rig.startup);
  await flushHost();

  expect(rig.stores.connection.getState().status).toStrictEqual(STARTUP_SESSION);
  expect(rig.stores.account.getState().account).toBeUndefined();
  expect(rig.stores.portfolio.getState().portfolio).toBeUndefined();
  expect(settlement.settledAs).toBe(true);
});

for (const sessionCase of SESSION_CASES) {
  const outcome = sessionCase.restartsSession ? 'clears' : 'keeps';
  test(`${sessionCase.name} ${outcome} the portfolio and the account refs`, async () => {
    answerStartup();
    const rig = mountSharedEffects();
    await flushHost();
    await host.emit('account-snapshot', ACCOUNT_ON_WIRE);
    await host.emit('portfolio-snapshot', SESSION_PORTFOLIO);

    await host.emit('bridge-status', sessionCase.status);

    expect(rig.stores.connection.getState().status).toStrictEqual(sessionCase.status);
    if (sessionCase.restartsSession) {
      expect(rig.stores.portfolio.getState().portfolio).toBeUndefined();
      expect(rig.accountLoginRef.current).toBeUndefined();
      expect(rig.brokerServerRef.current).toBeUndefined();
    } else {
      expect(rig.stores.portfolio.getState().portfolio).toStrictEqual(SESSION_PORTFOLIO);
      expect(rig.accountLoginRef.current).toBe(ACCOUNT_ON_WIRE.accountLogin);
      expect(rig.brokerServerRef.current).toBe(ACCOUNT_ON_WIRE.brokerServer);
    }
    // A session that starts over keeps the account snapshot until the new session publishes its own.
    expect(rig.stores.account.getState().account?.accountLogin).toBe(ACCOUNT_ON_WIRE.accountLogin);
  });
}

test('account snapshots held at startup land after the startup state, in arrival order', async () => {
  const owed = holdBridgeStatusAtStartup();
  const rig = mountSharedEffects();
  await flushHost();

  await host.emit('account-snapshot', LATER_ACCOUNT);
  await host.emit('account-snapshot', LAST_ACCOUNT);
  expect(rig.stores.account.getState().account).toBeUndefined();

  owed.answer(STARTUP_SESSION);
  await flushHost();

  expect(rig.stores.connection.getState().status).toStrictEqual(STARTUP_SESSION);
  expect(rig.stores.portfolio.getState().portfolio).toStrictEqual(SESSION_PORTFOLIO);
  expect(rig.stores.account.getState().account?.accountLogin).toBe(LAST_ACCOUNT.accountLogin);
  expect(rig.accountLoginRef.current).toBe(LAST_ACCOUNT.accountLogin);
});

test('a preview of the draft on screen answers the ticket and clears its loading', async () => {
  const rig = await mountTicketAwaitingRisk();
  rig.ticket.setters.broker.setRiskError('Stale failure.');

  await host.emit('risk-preview', RISK_PREVIEW);

  expectRiskPreviewAnswered(rig.ticket, RISK_PREVIEW, DRAFT_VERSION);
});

test('a risk preview of a symbol the chart does not show leaves the ticket untouched', async () => {
  const rig = await mountTicketAwaitingRisk();

  await host.emit('risk-preview', OTHER_SYMBOL_PREVIEW);

  expect(rig.ticket.broker.getState().riskPreview).toBeUndefined();
  expect(rig.ticket.broker.getState().riskLoading).toBe(true);
  expect(rig.ticket.coordination.riskBrokerVersion.current).toBeUndefined();
  expect(rig.ticket.coordination.riskPreviewDisplayRef.current).toBeUndefined();
});

test('a risk preview failure for another draft leaves the failure on screen', async () => {
  const rig = await mountTicketAwaitingRisk();
  rig.ticket.setters.broker.setRiskError('Earlier failure.');

  await host.emit('risk-preview-error', { ...RISK_PREVIEW_ERROR, draftVersion: DRAFT_VERSION + 1 });

  expect(rig.ticket.broker.getState().riskError).toBe('Earlier failure.');
  expect(rig.ticket.broker.getState().riskLoading).toBe(true);
});

for (const staleCheck of STALE_CHECKS) {
  test(`a check error of ${staleCheck.name} leaves the pending check awaiting`, async () => {
    answerStartup();
    const rig = mountSharedEffects();
    await flushHost();
    const { coordination } = rig.ticket;
    coordination.riskVersion.current = DRAFT_VERSION;
    coordination.orderCheckGeneration.current = staleCheck.generation;
    coordination.orderCheckPending.current = PENDING_CHECK;
    rig.ticket.setters.broker.setOrderCheckLoading(true);

    await host.emit('order-check-error', { ...ORDER_CHECK_ERROR, draftVersion: staleCheck.draftVersion });

    expect(rig.ticket.broker.getState().orderCheckError).toBeUndefined();
    expect(rig.ticket.broker.getState().orderCheckLoading).toBe(true);
    expect(coordination.orderCheckPending.current).toStrictEqual(PENDING_CHECK);
  });
}

test('unmounting stops the listeners answering the ticket', async () => {
  const rig = await mountTicketAwaitingRisk();

  rig.unmount();
  await host.emit('risk-preview', RISK_PREVIEW);
  await host.emit('risk-preview-error', RISK_PREVIEW_ERROR);
  await host.emit('order-check-error', ORDER_CHECK_ERROR);

  expect(rig.ticket.broker.getState().riskPreview).toBeUndefined();
  expect(rig.ticket.broker.getState().riskError).toBeUndefined();
  expect(rig.ticket.broker.getState().orderCheckError).toBeUndefined();
  expect(rig.ticket.broker.getState().riskLoading).toBe(true);
});
