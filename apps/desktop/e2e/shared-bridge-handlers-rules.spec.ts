import { expect, test } from '@playwright/test';

import {
  createSharedBridgeHandlers,
  sameAccountSnapshot,
  type SharedBridgeRun,
} from '../src/features/bridge/sharedBridgeHandlers';
import type { AccountRefs } from '../src/features/bridge/bridgeEventTypes';
import type { SharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import type { AccountSnapshot, BridgeStatus, PortfolioSnapshot } from '../src/shared/bridge/types';

function accountSnapshot(overrides: Partial<AccountSnapshot> = {}): AccountSnapshot {
  return {
    accountLogin: '5001',
    brokerServer: 'Broker-Demo',
    currency: 'USD',
    balance: '10000',
    equity: '10000',
    margin: '0',
    freeMargin: '10000',
    marginLevel: '0',
    leverage: 100,
    marginMode: 0,
    tradeAllowed: true,
    expertAllowed: true,
    ...overrides,
  };
}

function normalizedAccountSnapshot(overrides: Partial<AccountSnapshot> = {}): AccountSnapshot {
  return {
    ...accountSnapshot(overrides),
    currencyDigits: 2,
    accountTradeMode: undefined,
    accountTradeModeName: undefined,
    marginCallLevel: null,
    stopOutLevel: null,
    marginLevelsMode: null,
    marginLevelsUnit: 'unknown',
    accountCompany: null,
    accountName: null,
  };
}

function portfolioSnapshot(overrides: Partial<PortfolioSnapshot> = {}): PortfolioSnapshot {
  return {
    accountLogin: '5001',
    capturedAtMs: 1_700_000_000_000,
    positions: [],
    orders: [],
    ...overrides,
  };
}

function bridgeStatus(state: BridgeStatus['state'], overrides: Partial<BridgeStatus> = {}): BridgeStatus {
  return { state, ...overrides };
}

type HandlerSetup = {
  disposed?: boolean;
  bridgeState?: BridgeStatus['state'];
  accountLogin?: string | undefined;
  brokerServer?: string | undefined;
  account?: AccountSnapshot;
  portfolio?: PortfolioSnapshot;
};

function createHandlers(setup: HandlerSetup = {}) {
  const state = {
    status: bridgeStatus('disconnected', { message: 'Waiting for the local bridge to start.' }),
    account: setup.account,
    portfolio: setup.portfolio,
  };
  const calls = { setStatus: 0, setAccount: 0, setPortfolio: 0 };
  // The handlers read only the stored fields and call its setters; the rest of the zustand store is unused.
  const stores = {
    connection: {
      getState: () => ({ status: state.status, tauriAvailable: true }),
      setters: {
        setStatus: (status: BridgeStatus) => {
          calls.setStatus += 1;
          state.status = status;
        },
      },
    },
    account: {
      getState: () => ({ account: state.account }),
      setters: {
        setAccount: (account: AccountSnapshot | undefined) => {
          calls.setAccount += 1;
          state.account = account;
        },
      },
    },
    portfolio: {
      getState: () => ({ portfolio: state.portfolio }),
      setters: {
        setPortfolio: (portfolio: PortfolioSnapshot | undefined) => {
          calls.setPortfolio += 1;
          state.portfolio = portfolio;
        },
      },
    },
  } as unknown as SharedBridgeStores;
  const run: SharedBridgeRun = {
    disposed: setup.disposed ?? false,
    bridgeState: setup.bridgeState ?? 'disconnected',
  };
  const accountRefs: AccountRefs = {
    accountLoginRef: { current: setup.accountLogin },
    brokerServerRef: { current: setup.brokerServer },
  };
  const handlers = createSharedBridgeHandlers({ run, stores, accountRefs });
  return { handlers, run, accountRefs, state, calls };
}

type SnapshotCase = {
  name: string;
  current: AccountSnapshot | undefined;
  next: AccountSnapshot;
  expected: boolean;
};

test('sameAccountSnapshot compares a present account and rejects a missing one', () => {
  const account = accountSnapshot();
  const changedServer = accountSnapshot({ brokerServer: 'Other-Demo' });
  const snapshotCases: SnapshotCase[] = [
    { name: 'missing current account', current: undefined, next: account, expected: false },
    { name: 'identical snapshot', current: account, next: account, expected: true },
    { name: 'changed login', current: account, next: accountSnapshot({ accountLogin: '5002' }), expected: false },
    { name: 'changed server', current: account, next: changedServer, expected: false },
  ];
  for (const snapshotCase of snapshotCases) {
    expect(sameAccountSnapshot(snapshotCase.current, snapshotCase.next), snapshotCase.name).toBe(snapshotCase.expected);
  }
});

test('createSharedBridgeHandlers exposes every handler and the identity rememberer', () => {
  const { handlers } = createHandlers();
  const handlerNames = [
    'rememberBridgeIdentity',
    'onBridgeStatus',
    'onAccountSnapshot',
    'onPortfolioSnapshot',
  ] as const;
  for (const handlerName of handlerNames) {
    expect(typeof handlers[handlerName], handlerName).toBe('function');
  }
});

test('onBridgeStatus ignores a status while the run is disposed', () => {
  const portfolio = portfolioSnapshot();
  const { handlers, run, accountRefs, state, calls } = createHandlers({
    disposed: true,
    accountLogin: '5001',
    brokerServer: 'Broker-Demo',
    portfolio,
  });
  handlers.onBridgeStatus({ payload: bridgeStatus('connected') });
  expect(calls.setStatus).toBe(0);
  expect(state.status.state).toBe('disconnected');
  expect(state.portfolio).toBe(portfolio);
  expect(accountRefs.accountLoginRef.current).toBe('5001');
  expect(accountRefs.brokerServerRef.current).toBe('Broker-Demo');
  expect(run.bridgeState).toBe('disconnected');
});

test('onBridgeStatus stores the latest bridge status', () => {
  const { handlers, state, calls } = createHandlers({ bridgeState: 'connected' });
  const next = bridgeStatus('connected', { message: 'Bridge connected' });
  handlers.onBridgeStatus({ payload: next });
  expect(calls.setStatus).toBe(1);
  expect(state.status).toBe(next);
});

test('onBridgeStatus clears the previous session data when a new session starts', () => {
  const portfolio = portfolioSnapshot();
  const { handlers, run, accountRefs, state, calls } = createHandlers({
    bridgeState: 'disconnected',
    accountLogin: '5001',
    brokerServer: 'Broker-Demo',
    portfolio,
  });
  const next = bridgeStatus('connecting');
  handlers.onBridgeStatus({ payload: next });
  expect(calls.setPortfolio).toBe(1);
  expect(state.portfolio).toBeUndefined();
  expect(accountRefs.accountLoginRef.current).toBeUndefined();
  expect(accountRefs.brokerServerRef.current).toBeUndefined();
  expect(run.bridgeState).toBe('connecting');
  expect(state.status).toBe(next);
});

test('onAccountSnapshot ignores a snapshot while the run is disposed', () => {
  const account = accountSnapshot();
  const { handlers, accountRefs, state, calls } = createHandlers({
    disposed: true,
    accountLogin: '5001',
    brokerServer: 'Broker-Demo',
    account,
  });
  handlers.onAccountSnapshot({ payload: accountSnapshot({ accountLogin: '5002', brokerServer: 'Other-Demo' }) });
  expect(calls.setAccount).toBe(0);
  expect(state.account).toBe(account);
  expect(accountRefs.accountLoginRef.current).toBe('5001');
  expect(accountRefs.brokerServerRef.current).toBe('Broker-Demo');
});

test('onAccountSnapshot normalizes and stores a changed account and its refs', () => {
  const { handlers, accountRefs, state, calls } = createHandlers();
  handlers.onAccountSnapshot({ payload: accountSnapshot({ accountLogin: '5002', brokerServer: 'Other-Demo' }) });
  expect(accountRefs.accountLoginRef.current).toBe('5002');
  expect(accountRefs.brokerServerRef.current).toBe('Other-Demo');
  expect(calls.setAccount).toBe(1);
  expect(state.account).toEqual(normalizedAccountSnapshot({ accountLogin: '5002', brokerServer: 'Other-Demo' }));
});

test('onAccountSnapshot skips storing a republished unchanged account', () => {
  const { handlers, state, calls } = createHandlers();
  const event = { payload: accountSnapshot() };
  handlers.onAccountSnapshot(event);
  const stored = state.account;
  handlers.onAccountSnapshot(event);
  expect(calls.setAccount).toBe(1);
  expect(state.account).toBe(stored);
});

test('onPortfolioSnapshot ignores a snapshot while the run is disposed', () => {
  const { handlers, state, calls } = createHandlers({
    disposed: true,
    accountLogin: '5001',
    brokerServer: 'Broker-Demo',
  });
  handlers.onPortfolioSnapshot({ payload: portfolioSnapshot({ accountLogin: '5001', brokerServer: 'Broker-Demo' }) });
  expect(calls.setPortfolio).toBe(0);
  expect(state.portfolio).toBeUndefined();
});

type PortfolioCase = {
  name: string;
  rememberedAccountLogin: string | undefined;
  rememberedBrokerServer: string | undefined;
  payload: PortfolioSnapshot;
  expected: PortfolioSnapshot | undefined;
};

const portfolioCases: PortfolioCase[] = [
  {
    name: 'matching login and broker server',
    rememberedAccountLogin: '5001',
    rememberedBrokerServer: 'Broker-Demo',
    payload: portfolioSnapshot({ accountLogin: '5001', brokerServer: 'Broker-Demo' }),
    expected: portfolioSnapshot({ accountLogin: '5001', brokerServer: 'Broker-Demo' }),
  },
  {
    name: 'omitted broker server next to a remembered server',
    rememberedAccountLogin: '5001',
    rememberedBrokerServer: 'Broker-Demo',
    payload: portfolioSnapshot({ accountLogin: '5001' }),
    expected: portfolioSnapshot({ accountLogin: '5001' }),
  },
  {
    name: 'empty broker server next to a remembered server',
    rememberedAccountLogin: '5001',
    rememberedBrokerServer: 'Broker-Demo',
    payload: portfolioSnapshot({ accountLogin: '5001', brokerServer: '' }),
    expected: portfolioSnapshot({ accountLogin: '5001' }),
  },
  {
    name: 'another account login',
    rememberedAccountLogin: '5001',
    rememberedBrokerServer: 'Broker-Demo',
    payload: portfolioSnapshot({ accountLogin: '5002', brokerServer: 'Broker-Demo' }),
    expected: undefined,
  },
  {
    name: 'another broker server',
    rememberedAccountLogin: '5001',
    rememberedBrokerServer: 'Broker-Demo',
    payload: portfolioSnapshot({ accountLogin: '5001', brokerServer: 'Broker-Live' }),
    expected: undefined,
  },
  {
    name: 'different login with omitted server',
    rememberedAccountLogin: '5001',
    rememberedBrokerServer: 'Broker-Demo',
    payload: portfolioSnapshot({ accountLogin: '5002' }),
    expected: undefined,
  },
  {
    name: 'server present without a remembered server',
    rememberedAccountLogin: '5001',
    rememberedBrokerServer: undefined,
    payload: portfolioSnapshot({ accountLogin: '5001', brokerServer: 'Broker-Demo' }),
    expected: undefined,
  },
  {
    name: 'matching login and omitted server without remembered server',
    rememberedAccountLogin: '5001',
    rememberedBrokerServer: undefined,
    payload: portfolioSnapshot({ accountLogin: '5001' }),
    expected: portfolioSnapshot({ accountLogin: '5001' }),
  },
];

test('onPortfolioSnapshot stores only portfolios of the remembered account and server', () => {
  for (const portfolioCase of portfolioCases) {
    const { handlers, state, calls } = createHandlers({
      accountLogin: portfolioCase.rememberedAccountLogin,
      brokerServer: portfolioCase.rememberedBrokerServer,
    });
    handlers.onPortfolioSnapshot({ payload: portfolioCase.payload });
    if (portfolioCase.expected === undefined) {
      expect(calls.setPortfolio, portfolioCase.name).toBe(0);
      expect(state.portfolio, portfolioCase.name).toBeUndefined();
    } else {
      expect(calls.setPortfolio, portfolioCase.name).toBe(1);
      expect(state.portfolio, portfolioCase.name).toEqual(portfolioCase.expected);
    }
  }
});
