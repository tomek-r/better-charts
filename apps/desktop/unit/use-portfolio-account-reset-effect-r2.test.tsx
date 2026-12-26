// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import type { AccountSnapshot, PortfolioSnapshot } from '../src/shared/bridge/types';
import { mountPortfolioResetRig, relayOf, type PortfolioResetRig } from './helpers/portfolioResetRig';
import { accountOf, portfolioOf } from './helpers/tradingData';

/** The account the bridge reports once the terminal signs in. */
const SIGNED_IN: AccountSnapshot = accountOf({
  accountLogin: '70010001',
  brokerServer: 'Trading-Pro',
  currency: 'EUR',
  balance: '2500.00',
  equity: '2510.50',
  margin: '120.00',
  freeMargin: '2390.50',
  marginLevel: '2092.08',
  leverage: 200,
  expertAllowed: false,
  currencyDigits: undefined,
});

const SAME_LOGIN_OTHER_BROKER: AccountSnapshot = { ...SIGNED_IN, brokerServer: 'Trading-Backup' };
const OTHER_LOGIN_SAME_BROKER: AccountSnapshot = { ...SIGNED_IN, accountLogin: '70010002' };
const OTHER_LOGIN_OTHER_BROKER: AccountSnapshot = {
  ...SIGNED_IN,
  accountLogin: '70010002',
  brokerServer: 'Trading-Backup',
};
const OTHER_CURRENCY: AccountSnapshot = { ...SIGNED_IN, currency: 'JPY' };
const UNNAMED: AccountSnapshot = { ...SIGNED_IN, accountLogin: '', brokerServer: '' };

/** An account as the bridge can report one while a field of it is still missing. */
function accountLacking(field: 'accountLogin' | 'brokerServer' | 'currency'): AccountSnapshot {
  const incomplete: AccountSnapshot = { ...SIGNED_IN };
  Reflect.deleteProperty(incomplete, field);
  return incomplete;
}

const LACKING_LOGIN = accountLacking('accountLogin');
const LACKING_SERVER = accountLacking('brokerServer');
const UNREPORTED_CURRENCY = accountLacking('currency');

const CAPTURED_AT_MS = 1_700_000_123_456;

function portfolioLabelled(accountLogin: string, brokerServer = SIGNED_IN.brokerServer): PortfolioSnapshot {
  return portfolioOf({ accountLogin, brokerServer, capturedAtMs: CAPTURED_AT_MS });
}

/** Seeds a portfolio labelled with the signed-in login, then reruns the effect for the signed-in account. */
function seedThenRerenderSignedIn(rig: PortfolioResetRig): PortfolioSnapshot {
  const held = portfolioLabelled(SIGNED_IN.accountLogin);
  rig.seed(held);
  rig.rerender(SIGNED_IN);
  return held;
}

afterEach(cleanup);

test('a first account keeps a portfolio labelled with its own login', () => {
  const held = portfolioLabelled(SIGNED_IN.accountLogin);
  const rig = mountPortfolioResetRig(SIGNED_IN, held);

  expect(rig.portfolio()).toBe(held);
});

test('a first account keeps a portfolio whose own server differs, the login alone binding it', () => {
  const held = portfolioLabelled(SIGNED_IN.accountLogin, SAME_LOGIN_OTHER_BROKER.brokerServer);
  const rig = mountPortfolioResetRig(SIGNED_IN, held);

  expect(rig.portfolio()).toBe(held);
});

test('a first account drops a portfolio labelled with another login', () => {
  const stale = portfolioLabelled(OTHER_LOGIN_SAME_BROKER.accountLogin);
  const rig = mountPortfolioResetRig(SIGNED_IN, stale);

  expect(rig.portfolio()).toBeUndefined();
});

test('an account with no portfolio leaves it undefined', () => {
  const rig = mountPortfolioResetRig(SIGNED_IN);

  expect(rig.portfolio()).toBeUndefined();
});

test('no account at all drops the portfolio the store already holds', () => {
  const held = portfolioLabelled(SIGNED_IN.accountLogin);
  const rig = mountPortfolioResetRig(undefined, held);

  expect(rig.portfolio()).toBeUndefined();
});

interface SwitchCase {
  readonly name: string;
  readonly nextAccount: AccountSnapshot;
}

/** Account changes that leave the login alone or not; a portfolio labelled with the new login is the bait. */
const SWITCH_CASES: readonly SwitchCase[] = [
  { name: 'the same login on another broker', nextAccount: SAME_LOGIN_OTHER_BROKER },
  { name: 'another login on the same broker', nextAccount: OTHER_LOGIN_SAME_BROKER },
  { name: 'another login on another broker', nextAccount: OTHER_LOGIN_OTHER_BROKER },
];

for (const change of SWITCH_CASES) {
  test(`switching to ${change.name} drops a portfolio labelled with the new login`, () => {
    const rig = mountPortfolioResetRig(SIGNED_IN);
    rig.seed(portfolioLabelled(change.nextAccount.accountLogin));
    rig.rerender(change.nextAccount);

    expect(rig.portfolio()).toBeUndefined();
  });
}

const IDENTITY_LOSSES: readonly { readonly name: string; readonly account: AccountSnapshot | undefined }[] = [
  { name: 'an account without a login', account: LACKING_LOGIN },
  { name: 'an account without a broker server', account: LACKING_SERVER },
  { name: 'no account at all', account: undefined },
];

for (const loss of IDENTITY_LOSSES) {
  test(`the account turning into ${loss.name} drops the matching portfolio`, () => {
    const held = portfolioLabelled(SIGNED_IN.accountLogin);
    const rig = mountPortfolioResetRig(SIGNED_IN, held);
    rig.rerender(loss.account);

    expect(rig.portfolio()).toBeUndefined();
  });
}

test('an incomplete first account drops a portfolio the login alone would match', () => {
  const stale = portfolioLabelled(SIGNED_IN.accountLogin);
  const rig = mountPortfolioResetRig(LACKING_SERVER, stale);

  expect(rig.portfolio()).toBeUndefined();
});

/** A portfolio the store holds without a login; no bridge payload has one, yet none may bind it to an account. */
function portfolioWithoutLogin(): PortfolioSnapshot {
  const unlabelled: PortfolioSnapshot = portfolioLabelled(SIGNED_IN.accountLogin);
  Reflect.deleteProperty(unlabelled, 'accountLogin');
  return unlabelled;
}

test('the account losing its identity drops a portfolio that carries no login either', () => {
  const rig = mountPortfolioResetRig(SIGNED_IN);
  const unlabelled = portfolioWithoutLogin();
  rig.seed(unlabelled);
  rig.rerender(LACKING_LOGIN);

  expect(rig.portfolio()).toBeUndefined();
});

test('a first account with no identity keeps a portfolio that carries no login either', () => {
  const unlabelled = portfolioWithoutLogin();
  const rig = mountPortfolioResetRig(LACKING_SERVER, unlabelled);

  expect(rig.portfolio()).toBe(unlabelled);
});

test('a partial account is not remembered, so the account after it is no switch', () => {
  const rig = mountPortfolioResetRig(LACKING_LOGIN);
  const held = seedThenRerenderSignedIn(rig);

  expect(rig.portfolio()).toBe(held);
});

test('the account returning after a partial report is no switch either', () => {
  const rig = mountPortfolioResetRig(SIGNED_IN);
  rig.rerender(LACKING_SERVER);
  const held = seedThenRerenderSignedIn(rig);

  expect(rig.portfolio()).toBe(held);
});

test('re-reporting the same account does not rerun the effect', () => {
  const rig = mountPortfolioResetRig(SIGNED_IN);
  const stale = portfolioLabelled(OTHER_LOGIN_SAME_BROKER.accountLogin);
  rig.seed(stale);
  rig.rerender({ ...SIGNED_IN });

  expect(rig.portfolio()).toBe(stale);
});

const CURRENCY_REPORTS: readonly { readonly name: string; readonly account: AccountSnapshot }[] = [
  { name: 'a changed currency', account: OTHER_CURRENCY },
  { name: 'a currency the bridge stops reporting', account: UNREPORTED_CURRENCY },
];

for (const report of CURRENCY_REPORTS) {
  test(`${report.name} reruns the effect and drops a stale portfolio`, () => {
    const rig = mountPortfolioResetRig(SIGNED_IN);
    rig.seed(portfolioLabelled(OTHER_LOGIN_SAME_BROKER.accountLogin));
    rig.rerender(report.account);

    expect(rig.portfolio()).toBeUndefined();
  });

  test(`${report.name} reruns the effect and keeps the matching portfolio`, () => {
    const held = portfolioLabelled(SIGNED_IN.accountLogin);
    const rig = mountPortfolioResetRig(SIGNED_IN, held);
    rig.rerender(report.account);

    expect(rig.portfolio()).toBe(held);
  });
}

test('a replaced portfolio setter reruns the effect and drops a stale portfolio', () => {
  const rig = mountPortfolioResetRig(SIGNED_IN);
  rig.seed(portfolioLabelled(OTHER_LOGIN_SAME_BROKER.accountLogin));
  rig.rerender(SIGNED_IN, relayOf(rig.setter));

  expect(rig.portfolio()).toBeUndefined();
});

test('a replaced portfolio setter reruns the effect and keeps the matching portfolio', () => {
  const held = portfolioLabelled(SIGNED_IN.accountLogin);
  const rig = mountPortfolioResetRig(SIGNED_IN, held);
  rig.rerender(SIGNED_IN, relayOf(rig.setter));

  expect(rig.portfolio()).toBe(held);
});

test('an account whose login and server are empty strings still names an identity', () => {
  const held = portfolioLabelled('');
  const rig = mountPortfolioResetRig(UNNAMED, held);

  expect(rig.portfolio()).toBe(held);
});

test('leaving the account of empty strings for a named one drops its portfolio', () => {
  const rig = mountPortfolioResetRig(UNNAMED, portfolioLabelled(''));
  rig.rerender(SIGNED_IN);

  expect(rig.portfolio()).toBeUndefined();
});

test('unmounting leaves a matching portfolio alone', () => {
  const held = portfolioLabelled(SIGNED_IN.accountLogin);
  const rig = mountPortfolioResetRig(SIGNED_IN, held);
  rig.unmount();

  expect(rig.portfolio()).toBe(held);
});

test('unmounting after the account was dropped leaves the portfolio cleared', () => {
  const held = portfolioLabelled(SIGNED_IN.accountLogin);
  const rig = mountPortfolioResetRig(SIGNED_IN, held);
  rig.rerender(undefined);
  rig.unmount();

  expect(rig.portfolio()).toBeUndefined();
});
