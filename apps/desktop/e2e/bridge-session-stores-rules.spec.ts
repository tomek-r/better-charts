import { expect, test } from '@playwright/test';

import { createBridgeSessionStores, createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';

test('createSharedBridgeStores builds the connection, account and portfolio stores', () => {
  const shared = createSharedBridgeStores();
  expect(Object.keys(shared)).toEqual(['connection', 'account', 'portfolio']);
});

test('the shared connection store starts disconnected and waiting for the local bridge', () => {
  const connection = createSharedBridgeStores().connection;
  expect(connection.getState(), 'connection state').toStrictEqual({
    status: { state: 'disconnected', message: 'Waiting for the local bridge to start.' },
    tauriAvailable: true,
  });
  expect(Object.keys(connection.getState()), 'connection keys').toEqual(['status', 'tauriAvailable']);
});

test('the account, portfolio and quote stores start with their single key set to undefined', () => {
  const session = createBridgeSessionStores(createSharedBridgeStores());
  const unsetFieldCases = [
    { name: 'account', setter: 'setAccount', state: session.account.getState(), setters: session.account.setters },
    {
      name: 'portfolio',
      setter: 'setPortfolio',
      state: session.portfolio.getState(),
      setters: session.portfolio.setters,
    },
    { name: 'quote', setter: 'setQuote', state: session.quote.getState(), setters: session.quote.setters },
  ];
  for (const unsetField of unsetFieldCases) {
    expect(Object.keys(unsetField.state), unsetField.name).toEqual([unsetField.name]);
    expect(Object.keys(unsetField.setters), unsetField.name).toEqual([unsetField.setter]);
    expect(unsetField.state, unsetField.name).toStrictEqual({ [unsetField.name]: undefined });
  }
});

test('createBridgeSessionStores keeps the shared stores unchanged beside its own market and quote stores', () => {
  const shared = createSharedBridgeStores();
  const session = createBridgeSessionStores(shared);
  expect(Object.keys(session)).toEqual(['connection', 'account', 'portfolio', 'market', 'quote']);
  expect(session.connection, 'connection').toBe(shared.connection);
  expect(session.account, 'account').toBe(shared.account);
  expect(session.portfolio, 'portfolio').toBe(shared.portfolio);
});

test('the market store starts with an empty snapshot and every wait and fill flag off', () => {
  const marketStore = createBridgeSessionStores(createSharedBridgeStores()).market;
  // The starting values are stated here on purpose so a changed store default fails this test.
  // jscpd:ignore-start
  expect(marketStore.getState(), 'market state').toStrictEqual({
    snapshot: { complete: false, candles: [] },
    latestCandle: undefined,
    instrument: undefined,
    lastSymbolSelection: undefined,
    loadingTimeframe: undefined,
    symbolLoading: false,
    tickPickPending: false,
    olderBarsProgress: undefined,
    chartError: undefined,
    historyWaitStartedAtMs: undefined,
    historyWaitSymbol: undefined,
    historyUnavailable: undefined,
    retriedSavedSymbol: undefined,
    unservedSavedChart: undefined,
    savedBarsShown: false,
  });
  // jscpd:ignore-end
});
