// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { AccountSwitchDialog } from '../src/features/account-switch/AccountSwitchDialog';
import type { AccountSnapshot } from '../src/shared/bridge/types';

/** The account the switch landed on: a hedging USD account whose equity differs from its balance. */
const SWITCHED_ACCOUNT: AccountSnapshot = {
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  currency: 'USD',
  currencyDigits: 2,
  balance: '10000',
  equity: '10050.50',
  margin: '0.00',
  freeMargin: '10050.50',
  marginLevel: '1250.00',
  leverage: 100,
  marginMode: 2,
  tradeAllowed: true,
  expertAllowed: true,
  marginCallLevel: '50',
  stopOutLevel: '20',
  marginLevelsMode: 0,
  marginLevelsUnit: 'percent',
};

/** One label/value row of the account list, as the user reads it. */
type AccountRow = readonly [label: string, value: string];

/**
 * The rows the switched account fills, in the order the dialog lists them. The margin call and stop out
 * thresholds sit either side of the separator icon, so their row reads them apart by a single space.
 */
const SWITCHED_ROWS: readonly AccountRow[] = [
  ['Server', 'Broker-Demo'],
  ['Balance', '10,000.00 USD'],
  ['Equity', '10,050.50 USD'],
  ['Leverage', '1:100'],
  ['Account', 'Hedging'],
  ['Margin call / Stop out', '50% 20%'],
];

/** One account whose single missing value leaves its row out, with the label that row carries otherwise. */
interface OmittedRowCase {
  readonly name: string;
  readonly account: AccountSnapshot;
  readonly label: string;
}

const OMITTED_ROW_CASES: readonly OmittedRowCase[] = [
  {
    name: 'an equity equal to the balance',
    account: { ...SWITCHED_ACCOUNT, equity: '10000' },
    label: 'Equity',
  },
  {
    name: 'an account without leverage',
    account: { ...SWITCHED_ACCOUNT, leverage: 0 },
    label: 'Leverage',
  },
  {
    name: 'an account of an unknown margin mode',
    account: { ...SWITCHED_ACCOUNT, marginMode: 7 },
    label: 'Account',
  },
  {
    name: 'an account without a stop-out level',
    account: { ...SWITCHED_ACCOUNT, stopOutLevel: null },
    label: 'Margin call / Stop out',
  },
  {
    name: 'an account without a margin call level',
    account: { ...SWITCHED_ACCOUNT, marginCallLevel: null },
    label: 'Margin call / Stop out',
  },
];

/** One algo-trading permission of the EA, with the status line the dialog shows for it. */
interface AlgoTradingCase {
  readonly name: string;
  readonly tradingEnabled: boolean;
  readonly className: string;
  readonly dataState: string;
  readonly text: string;
}

const ALGO_TRADING_CASES: readonly AlgoTradingCase[] = [
  {
    name: 'enabled',
    tradingEnabled: true,
    className: 'account-switch-algo',
    dataState: 'enabled',
    text: 'Algo trading is enabled',
  },
  {
    name: 'disabled',
    tradingEnabled: false,
    className: 'account-switch-algo warn',
    dataState: 'disabled',
    text: 'Turn on Algo Trading in MT5 in order to send orders',
  },
];

afterEach(cleanup);

/** Mounts the dialog the way the app shows it after a switch, on the account and permission given. */
function mountDialog(account: AccountSnapshot | undefined, tradingEnabled: boolean): HTMLElement {
  const { container } = render(
    <AccountSwitchDialog
      message="MT5 account changed"
      account={account}
      tradingEnabled={tradingEnabled}
      onDismiss={() => undefined}
    />,
  );
  return container;
}

/** The account rows the dialog rendered, in order, with runs of white space read as one space. */
function renderedRows(container: HTMLElement): AccountRow[] {
  return Array.from(container.querySelectorAll('dt')).map((term): AccountRow => [
    term.textContent ?? '',
    (term.nextElementSibling?.textContent ?? '').replace(/\s+/g, ' ').trim(),
  ]);
}

test('the dialog lists every field of the new account under its own label', () => {
  const container = mountDialog(SWITCHED_ACCOUNT, true);

  expect(renderedRows(container)).toEqual(SWITCHED_ROWS);
});

for (const rowCase of OMITTED_ROW_CASES) {
  test(`the dialog leaves out the row of ${rowCase.name}`, () => {
    const container = mountDialog(rowCase.account, true);
    const expected = SWITCHED_ROWS.filter(([label]) => label !== rowCase.label);

    expect(renderedRows(container)).toEqual(expected);
  });
}

test('an account that is not known yet leaves the info list empty', () => {
  const container = mountDialog(undefined, true);

  expect(renderedRows(container)).toEqual([]);
});

for (const algoCase of ALGO_TRADING_CASES) {
  test(`the status line spells out that algo trading is ${algoCase.name}`, () => {
    mountDialog(SWITCHED_ACCOUNT, algoCase.tradingEnabled);
    const status = screen.getByRole('status');

    expect(status.className).toBe(algoCase.className);
    expect(status.getAttribute('data-algo-trading')).toBe(algoCase.dataState);
    expect(status.textContent).toBe(algoCase.text);
  });
}
