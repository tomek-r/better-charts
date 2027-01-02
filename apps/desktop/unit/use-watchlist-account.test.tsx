// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { useWatchlistAccount, type WatchlistAccount } from '../src/features/watchlist/useWatchlistAccount';
import type { AccountSnapshot } from '../src/shared/bridge/types';
import { bridgeSessionWrapperOf, createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';
import { TRADED_ACCOUNT } from './helpers/tradedAccount';

/** The storage key the account the watchlist showed last is kept under. */
const REMEMBERED_ACCOUNT_KEY = 'better-charts.watchlist-account';

/** A second account on another login, which a switch lands on. */
const OTHER_ACCOUNT: AccountSnapshot = { ...TRADED_ACCOUNT, accountLogin: '50999999' };

/** The demo account as the hook answers it, keyed the way its watchlists are scoped. */
const DEMO: WatchlistAccount = { accountKey: '50123456@Broker-Demo', login: '50123456', server: 'Broker-Demo' };

/** The second account as the hook answers it. */
const OTHER: WatchlistAccount = { accountKey: '50999999@Broker-Demo', login: '50999999', server: 'Broker-Demo' };

/** The demo account as the hook answers it while its snapshot reports the holder's name. */
const NAMED_DEMO: WatchlistAccount = { ...DEMO, name: 'Jane Trader' };

/** The demo account's snapshot as the bridge reports it with the holder's name. */
const NAMED_ACCOUNT: AccountSnapshot = { ...TRADED_ACCOUNT, accountName: 'Jane Trader' };

/** Stored text that names no account, every one of which the hook reads as none. */
const UNREADABLE_STORED_ACCOUNTS = [
  '{"login":"50123456"}',
  '["50123456","Broker-Demo"]',
  '50123456@Broker-Demo',
  '{"login":"","server":"Broker-Demo"}',
];

/** The account the hook remembered, read back from the store. */
function rememberedAccount(): unknown {
  return JSON.parse(localStorage.getItem(REMEMBERED_ACCOUNT_KEY) ?? 'null');
}

/** Renders the hook over a fresh session whose account snapshot is `account`. */
function renderAccount(account: AccountSnapshot) {
  const session = createIsolatedBridgeSession();
  session.stores.account.setField('account', account);
  return { session, ...renderHook(useWatchlistAccount, { wrapper: bridgeSessionWrapperOf(session) }) };
}

/** Renders the hook over a fresh session holding the traded account, so a test can switch it later. */
function renderTradedAccount() {
  return renderAccount(TRADED_ACCOUNT);
}

afterEach(() => {
  cleanup();
  localStorage.removeItem(REMEMBERED_ACCOUNT_KEY);
});

test('the connected account is the watchlist account and is remembered', () => {
  const { result } = renderTradedAccount();

  expect(result.current).toEqual(DEMO);
  expect(rememberedAccount()).toEqual({ login: '50123456', server: 'Broker-Demo' });
});

test('the account whose login and server carry spaces answers and is remembered trimmed', () => {
  const padded: AccountSnapshot = { ...TRADED_ACCOUNT, accountLogin: ' 50123456 ', brokerServer: ' Broker-Demo ' };

  const { result } = renderAccount(padded);

  expect(result.current).toEqual(DEMO);
  expect(rememberedAccount()).toEqual({ login: '50123456', server: 'Broker-Demo' });
});

/** One session whose account snapshot names only half of the identity a watchlist account needs. */
interface HalfIdentityCase {
  readonly name: string;
  readonly account: AccountSnapshot;
}

/** A blank half falls back to the connection status, which a fresh session leaves without an account. */
const HALF_IDENTITY_CASES: readonly HalfIdentityCase[] = [
  { name: 'a session naming only a login', account: { ...TRADED_ACCOUNT, brokerServer: '' } },
  { name: 'a session naming only a server', account: { ...TRADED_ACCOUNT, accountLogin: '' } },
];

for (const halfCase of HALF_IDENTITY_CASES) {
  test(`${halfCase.name} names no watchlist account and remembers none`, () => {
    const { result } = renderAccount(halfCase.account);

    expect(result.current).toBeUndefined();
    expect(rememberedAccount()).toBeNull();
  });
}

test('a session with no account snapshot yet answers the account its connection status names', () => {
  const session = createIsolatedBridgeSession();
  session.stores.connection.setters.setStatus({
    state: 'connected',
    account: '50123456',
    server: 'Broker-Demo',
  });

  const { result } = renderHook(useWatchlistAccount, { wrapper: bridgeSessionWrapperOf(session) });

  expect(result.current).toEqual(DEMO);
});

test('the account remembered earlier answers while no account is connected', () => {
  const { unmount } = renderTradedAccount();
  unmount();

  const later = createIsolatedBridgeSession();
  const { result } = renderHook(useWatchlistAccount, { wrapper: bridgeSessionWrapperOf(later) });

  expect(result.current).toEqual(DEMO);
});

test('the connected account answers the holder name its snapshot reports beside its login and server', () => {
  const { result } = renderAccount(NAMED_ACCOUNT);

  expect(result.current).toEqual(NAMED_DEMO);
});

test('a connected account with a holder name remembers only its login and server', () => {
  renderAccount(NAMED_ACCOUNT);

  expect(rememberedAccount()).toEqual({ login: '50123456', server: 'Broker-Demo' });
});

test('the account remembered from a session with a holder name answers no name later', () => {
  const { unmount } = renderAccount(NAMED_ACCOUNT);
  unmount();

  const { result } = renderHook(useWatchlistAccount, {
    wrapper: bridgeSessionWrapperOf(createIsolatedBridgeSession()),
  });

  expect(result.current).toEqual(DEMO);
  expect(result.current?.name).toBeUndefined();
});

test('a snapshot that reports no holder name answers no name', () => {
  const { result } = renderAccount({ ...TRADED_ACCOUNT, accountName: null });

  expect(result.current).toEqual(DEMO);
});

test('no connected account and nothing remembered answers none', () => {
  const session = createIsolatedBridgeSession();

  const { result } = renderHook(useWatchlistAccount, { wrapper: bridgeSessionWrapperOf(session) });

  expect(result.current).toBeUndefined();
});

for (const stored of UNREADABLE_STORED_ACCOUNTS) {
  test(`a remembered account stored as ${stored} answers none`, () => {
    localStorage.setItem(REMEMBERED_ACCOUNT_KEY, stored);

    const { result } = renderHook(useWatchlistAccount, {
      wrapper: bridgeSessionWrapperOf(createIsolatedBridgeSession()),
    });

    expect(result.current).toBeUndefined();
  });
}

test('switching the account answers the new one and remembers it for the session after', () => {
  const { session, result } = renderTradedAccount();
  expect(result.current).toEqual(DEMO);

  act(() => {
    session.stores.account.setField('account', OTHER_ACCOUNT);
  });

  expect(result.current).toEqual(OTHER);
  expect(rememberedAccount()).toEqual({ login: '50999999', server: 'Broker-Demo' });

  act(() => {
    session.stores.account.setField('account', undefined);
  });

  expect(result.current).toEqual(OTHER);
});
