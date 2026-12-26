// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, expect, test } from 'vitest';
import { OrderCheckResult, type LocalOrderFigures } from '../src/features/order-ticket/review/OrderCheckResult';
import type { MarginRisk, OrderCheckResult as OrderCheckModel } from '../src/shared/bridge/types';
import { ErrorNotifications, ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';

type ReviewAccount = NonNullable<ComponentProps<typeof OrderCheckResult>['account']>;

/** The account the review quotes in: dollars at two decimals, thresholds the broker states in percent. */
const ACCOUNT: ReviewAccount = {
  currency: 'USD',
  currencyDigits: 2,
  marginCallLevel: '50',
  stopOutLevel: '20',
  marginLevelsUnit: 'percent',
};

/** What the ticket itself holds: shown until, or instead of, the broker's echo. */
const TICKET_FIGURES: LocalOrderFigures = {
  entry: '1.27200',
  stopLoss: '1.27600',
  takeProfit: '1.26400',
  volume: '0.30',
};

/** The broker echo of the ticket: accepted, above both thresholds, every order figure known. */
const ACCEPTED_CHECK: OrderCheckModel = {
  draftVersion: 7,
  draftId: 'draft-7',
  accountLogin: '77700123',
  brokerServer: 'Broker-Live',
  symbol: 'GBPUSD',
  side: 'sell',
  orderKind: 'stop',
  volume: '0.80',
  requestedEntry: '1.27050',
  checkPrice: '1.26940',
  stopLoss: '1.27500',
  takeProfit: '1.26500',
  checkPassed: true,
  retcode: 0,
  lastError: 0,
  balance: '25000.00',
  equity: '24800.00',
  profit: '-200.00',
  margin: '750.00',
  freeMargin: '24250.00',
  marginLevel: '3300.00',
  comment: 'ok',
  checkedAtMs: 1_710_000_000_000,
  marginAtFill: '750.00',
  freeMarginAfterFill: '425.00',
  marginLevelAfterFill: '640.5',
  marginRisk: 'ok',
};

function checkWith(overrides: Partial<OrderCheckModel>): OrderCheckModel {
  return { ...ACCEPTED_CHECK, ...overrides };
}

/** The props one case renders the block with; the account stays explicit so a missing account is a case. */
interface ReviewState {
  readonly orderCheck: OrderCheckModel | undefined;
  readonly account: ReviewAccount | undefined;
  readonly local?: LocalOrderFigures;
}

/** Mounts the block the way the review stage does, with the app's notification layer beside it. */
function renderOrderCheck({ orderCheck, account, local = TICKET_FIGURES }: ReviewState): void {
  render(
    <ErrorNotificationsProvider>
      <OrderCheckResult orderCheck={orderCheck} local={local} account={account} />
      <ErrorNotifications />
    </ErrorNotificationsProvider>,
  );
}

/** The text a reader sees, with the runs of spaces the inline separator leaves collapsed. */
function textOf(element: Element): string {
  return (element.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** One labelled row of the grid and the exact text its value shows. */
type RowExpectation = readonly [label: string, value: string];

/** Every row shows its label, and every row that reads more than a dash shows that figure. */
function expectRows(rows: readonly RowExpectation[]): void {
  for (const [label, value] of rows) {
    expect(screen.getByText(label), label).toBeDefined();
    if (value !== '—') {
      expect(screen.getByText(value), value).toBeDefined();
    }
  }
}

afterEach(cleanup);

const ACCEPTED_ROWS: readonly RowExpectation[] = [
  ['Used price', '1.26940'],
  ['Requested entry', '1.27050'],
  ['Stop loss', '1.27500'],
  ['Take profit', '1.26500'],
  ['Margin at fill', '750.00 USD'],
  ['Free margin after fill', '425.00 USD'],
  ['Units', '0.80'],
  ['Margin level after fill', '640.50%'],
];

test('an accepted check fills every row with the broker echo and leaves the risk unmarked', () => {
  renderOrderCheck({ orderCheck: ACCEPTED_CHECK, account: ACCOUNT });

  expectRows(ACCEPTED_ROWS);
  expect(screen.queryAllByText('—')).toHaveLength(0);
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('640.50%').getAttribute('class')).toBeNull();
  expect(screen.getByText('425.00 USD').getAttribute('class')).toBeNull();
});

interface RiskWarningCase {
  readonly name: string;
  readonly risk: MarginRisk;
  readonly text: string;
  readonly className: string;
}

const RISK_WARNINGS: readonly RiskWarningCase[] = [
  {
    name: 'a check below the margin call warns under the note in its own class',
    risk: 'below_margin_call',
    text: 'Below margin call',
    className: 'margin-risk-below-margin-call',
  },
  {
    name: 'a check below the stop out warns under the note in its own class',
    risk: 'below_stop_out',
    text: 'Below stop out',
    className: 'margin-risk-below-stop-out',
  },
];

for (const warning of RISK_WARNINGS) {
  test(warning.name, () => {
    renderOrderCheck({ orderCheck: checkWith({ marginRisk: warning.risk }), account: ACCOUNT });

    const banner = screen.getByRole('status');
    expect(textOf(banner)).toBe(warning.text);
    expect(banner.getAttribute('class')).toBe(`order-check-margin-warning ${warning.className}`);
    expect(screen.getByText('425.00 USD').getAttribute('class')).toBe(warning.className);
    expect(screen.getByText('640.50%').getAttribute('class')).toBe(warning.className);
  });
}

interface CalmRiskCase {
  readonly name: string;
  readonly risk: MarginRisk | undefined;
}

const CALM_RISKS: readonly CalmRiskCase[] = [
  { name: 'a check above both thresholds shows no warning', risk: 'ok' },
  { name: 'a check the broker did not judge shows no warning', risk: 'unknown' },
  { name: 'a check without a risk field shows no warning', risk: undefined },
];

for (const calm of CALM_RISKS) {
  test(calm.name, () => {
    renderOrderCheck({ orderCheck: checkWith({ marginRisk: calm.risk }), account: ACCOUNT });

    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByText('425.00 USD').getAttribute('class')).toBeNull();
    expect(screen.getByText('640.50%').getAttribute('class')).toBeNull();
  });
}

interface ThresholdCase {
  readonly name: string;
  readonly account: ReviewAccount | undefined;
  readonly note: string;
}

const THRESHOLD_CASES: readonly ThresholdCase[] = [
  {
    name: 'the margin note spells out percent thresholds',
    account: ACCOUNT,
    note: 'Margin call 50% Stop out 20%',
  },
  {
    name: 'the margin note spells out thresholds in account money',
    account: { ...ACCOUNT, marginCallLevel: '300', stopOutLevel: '150', marginLevelsUnit: 'money' },
    note: 'Margin call 300.00 USD Stop out 150.00 USD',
  },
  {
    name: 'the margin note dashes thresholds the broker does not report',
    account: { ...ACCOUNT, marginCallLevel: null, stopOutLevel: null },
    note: 'Margin call — Stop out —',
  },
  {
    name: 'the margin note dashes both thresholds without an account',
    account: undefined,
    note: 'Margin call — Stop out —',
  },
];

for (const thresholdCase of THRESHOLD_CASES) {
  test(thresholdCase.name, () => {
    renderOrderCheck({ orderCheck: ACCEPTED_CHECK, account: thresholdCase.account });

    expect(textOf(screen.getByText(thresholdCase.note))).toBe(thresholdCase.note);
  });
}

interface ErrorCodeCase {
  readonly name: string;
  readonly checkPassed: boolean;
  readonly lastError: number;
  readonly alertText: string | null;
}

const ERROR_CODE_CASES: readonly ErrorCodeCase[] = [
  {
    name: 'a passed check without an error code shows no notification',
    checkPassed: true,
    lastError: 0,
    alertText: null,
  },
  {
    name: 'a passed check with an error code shows it in a notification',
    checkPassed: true,
    lastError: 5,
    alertText: 'Last error code 5',
  },
  {
    name: 'a failed check without an error code shows no notification',
    checkPassed: false,
    lastError: 0,
    alertText: null,
  },
  {
    name: 'a failed check with an error code still shows no notification',
    checkPassed: false,
    lastError: 5,
    alertText: null,
  },
];

for (const errorCase of ERROR_CODE_CASES) {
  test(errorCase.name, () => {
    const orderCheck = checkWith({ checkPassed: errorCase.checkPassed, lastError: errorCase.lastError });
    renderOrderCheck({ orderCheck, account: ACCOUNT });

    const alert = screen.queryByRole('alert');
    expect(alert === null ? null : textOf(alert)).toBe(errorCase.alertText);
  });
}

interface LevelCase {
  readonly name: string;
  readonly level: string | null | undefined;
  readonly text: string;
}

const LEVEL_CASES: readonly LevelCase[] = [
  { name: 'a whole percent', level: '150', text: '150.00%' },
  { name: 'a fractional percent', level: '1234.567', text: '1234.57%' },
  { name: 'a zero percent', level: '0', text: '0.00%' },
  { name: 'a blank level', level: ' ', text: '—' },
  { name: 'a null level', level: null, text: '—' },
  { name: 'an absent level', level: undefined, text: '—' },
];

for (const levelCase of LEVEL_CASES) {
  test(`the margin level after fill of ${levelCase.name} reads ${levelCase.text}`, () => {
    renderOrderCheck({ orderCheck: checkWith({ marginLevelAfterFill: levelCase.level }), account: ACCOUNT });

    expect(textOf(screen.getByText(levelCase.text))).toBe(levelCase.text);
  });
}

interface ExitAbsenceCase {
  readonly name: string;
  readonly state: ReviewState;
  readonly units: string;
}

const EXIT_ABSENCE_CASES: readonly ExitAbsenceCase[] = [
  {
    name: 'a check that reports no exit levels leaves both exit rows out',
    state: { orderCheck: checkWith({ stopLoss: null, takeProfit: null }), account: ACCOUNT },
    units: '0.80',
  },
  {
    name: 'blank ticket exit levels leave both exit rows out',
    state: {
      orderCheck: undefined,
      account: ACCOUNT,
      local: { ...TICKET_FIGURES, stopLoss: '', takeProfit: '' },
    },
    units: '0.30',
  },
];

for (const absentCase of EXIT_ABSENCE_CASES) {
  test(absentCase.name, () => {
    renderOrderCheck(absentCase.state);

    expect(screen.queryByText('Stop loss')).toBeNull();
    expect(screen.queryByText('Take profit')).toBeNull();
    expect(screen.getByText(absentCase.units)).toBeDefined();
  });
}

const TICKET_ROWS: readonly RowExpectation[] = [
  ['Used price', '—'],
  ['Requested entry', '1.27200'],
  ['Stop loss', '1.27600'],
  ['Take profit', '1.26400'],
  ['Margin at fill', '—'],
  ['Free margin after fill', '—'],
  ['Units', '0.30'],
  ['Margin level after fill', '—'],
];

test('without a check the grid shows the ticket figures and dashes where only MT5 can answer', () => {
  renderOrderCheck({ orderCheck: undefined, account: ACCOUNT });

  expectRows(TICKET_ROWS);
  // Four dashes: the used price only MT5 knows, both money figures and the level after fill.
  expect(screen.getAllByText('—')).toHaveLength(4);
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('1.27600').getAttribute('class')).toBeNull();
});

test('without an account the check money reads as dashes while the percent level still shows', () => {
  renderOrderCheck({ orderCheck: ACCEPTED_CHECK, account: undefined });

  expect(screen.getByText('Margin at fill')).toBeDefined();
  expect(screen.getAllByText('—')).toHaveLength(2);
  expect(textOf(screen.getByText('640.50%'))).toBe('640.50%');
});
