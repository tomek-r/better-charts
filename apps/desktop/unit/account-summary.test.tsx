// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import { AccountSummary } from '../src/features/portfolio/AccountSummary';
import type { AccountSnapshot } from '../src/shared/bridge/types';
import { bridgeSessionWrapperOf, createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';
import { accountOf } from './helpers/tradingData';

/** The account the bridge published: four amounts in US dollars and a margin level in percent. */
const PUBLISHED_ACCOUNT: AccountSnapshot = accountOf({
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  balance: '1234.5',
  equity: '1250',
  margin: '200',
  freeMargin: '1050.75',
  marginLevel: '625.5',
  currencyDigits: undefined,
});

/** One row of the card: the label the user reads and the value the card shows beside it. */
interface SummaryRow {
  readonly label: string;
  readonly value: string;
}

/** The four amount rows, which the margin level never changes. */
const AMOUNT_ROWS: readonly SummaryRow[] = [
  { label: 'Balance', value: '1,234.50 USD' },
  { label: 'Equity', value: '1,250.00 USD' },
  { label: 'Margin', value: '200.00 USD' },
  { label: 'Free margin', value: '1,050.75 USD' },
];

const MARGIN_LEVEL_LABEL = 'Margin level';

/** The five rows of the published account, in the order the card shows them. */
const PUBLISHED_ROWS: readonly SummaryRow[] = [...AMOUNT_ROWS, { label: MARGIN_LEVEL_LABEL, value: '625.50 %' }];

/** What the card shows where the account carries no value. */
const EMPTY_TEXT = '—';

/** The five rows of an account the bridge has not published: every label, each with the empty value. */
const UNPUBLISHED_ROWS: readonly SummaryRow[] = PUBLISHED_ROWS.map(({ label }) => ({
  label,
  value: EMPTY_TEXT,
}));

/** One margin level case: the level the broker reported and the text the row shows for it. */
interface MarginLevelCase {
  readonly name: string;
  readonly marginLevel: string;
  readonly shown: string;
}

/** The margin level row for each level the broker may report: numeric, blank, and text that is not a number. */
const MARGIN_LEVEL_CASES: readonly MarginLevelCase[] = [
  { name: 'a numeric level', marginLevel: '625.5', shown: '625.50 %' },
  { name: 'a blank level', marginLevel: '', shown: EMPTY_TEXT },
  { name: 'a level that is not a number', marginLevel: 'n/a', shown: 'n/a %' },
];

interface SummaryRig {
  /** The element the card rendered into. */
  readonly container: HTMLElement;
  /** The session whose account store the card subscribes to. */
  readonly session: BridgeSession;
}

afterEach(cleanup);

/** Renders the card inside a bridge session holding the given account, or none at all. */
function renderSummary(account: AccountSnapshot | undefined): SummaryRig {
  const session = createIsolatedBridgeSession();
  session.setAccount(account);
  const wrapper = bridgeSessionWrapperOf(session);
  const { container } = render(<AccountSummary />, { wrapper });
  return { container, session };
}

/** Every row the card drew, read from its terms and the definitions beside them. */
function readRows(container: HTMLElement): SummaryRow[] {
  return [...container.querySelectorAll('dt')].map((term) => ({
    label: term.textContent ?? '',
    value: term.nextElementSibling?.textContent ?? '',
  }));
}

test('the card names itself and lists the five account metrics of the published account', () => {
  const { container } = renderSummary(PUBLISHED_ACCOUNT);
  const card = container.querySelector('dl');

  expect(container.querySelectorAll('dl')).toHaveLength(1);
  expect(card?.getAttribute('class')).toBe('portfolio-account');
  expect(card?.getAttribute('aria-label')).toBe('Account state');
  expect(container.querySelectorAll('.portfolio-account-row')).toHaveLength(PUBLISHED_ROWS.length);
  expect(readRows(container)).toEqual(PUBLISHED_ROWS);
});

test('an account the bridge has not published shows the empty value for every metric', () => {
  const { container } = renderSummary(undefined);

  expect(readRows(container)).toEqual(UNPUBLISHED_ROWS);
});

test('the card follows the account store when the bridge publishes the account after mounting', () => {
  const { container, session } = renderSummary(undefined);

  act(() => {
    session.setAccount(PUBLISHED_ACCOUNT);
  });

  expect(readRows(container)).toEqual(PUBLISHED_ROWS);
});

for (const level of MARGIN_LEVEL_CASES) {
  test(`the margin level row shows ${level.name} as ${level.shown}`, () => {
    const account: AccountSnapshot = { ...PUBLISHED_ACCOUNT, marginLevel: level.marginLevel };
    const { container } = renderSummary(account);

    expect(readRows(container)).toEqual([...AMOUNT_ROWS, { label: MARGIN_LEVEL_LABEL, value: level.shown }]);
  });
}
