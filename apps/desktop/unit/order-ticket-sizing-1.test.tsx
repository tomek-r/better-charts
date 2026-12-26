// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { BridgeSessionStores } from '../src/features/bridge/bridgeSessionStores';
import type { OrderTicketDraftStore, OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import { OrderTicketSizing } from '../src/features/order-ticket/sizing/OrderTicketSizing';
import type { UnitsMode } from '../src/features/order-ticket/sizing/unitsMode';
import type { AccountSnapshot, BrokerSymbol } from '../src/shared/bridge/types';
import { ErrorNotifications } from '../src/shared/ui/notification/ErrorNotifications';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { createTicketTree } from './helpers/ticketTree';
import { accountOf, brokerSymbolOf } from './helpers/tradingData';

/** The account the ticket sizes against, so each hint can name its currency and its decimals. */
const ACCOUNT: AccountSnapshot = accountOf({
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  margin: '500.00',
  freeMargin: '9500.00',
  marginLevel: '2000.00',
  marginMode: 0,
});

/** The symbol metadata the volume rules read: a 0.01 lot minimum and step, and a 10.00 lot ceiling. */
const EURUSD: BrokerSymbol = brokerSymbolOf({
  tickValueProfit: undefined,
  tickValueLoss: undefined,
  tickValueCurrency: undefined,
});

/** The text the Equity use field reports for an allocation it cannot size with. */
const ALLOCATION_ISSUE = 'Equity allocation must be greater than 0 and at most 100%.';

/** The hint the ticket shows while a staged Risk order still lacks its stop distance. */
const STOP_DISTANCE_HINT = 'Risk sizing needs the stop distance — set the Stop loss price.';

/** The notice a staged Risk order with a typed risk raises while Stop loss is off. */
const STAGED_RISK_NOTICE = 'Money/% sizing needs a stop distance — enable Stop loss or switch to Units mode.';

/** The range notice the volume rules report for a volume above the symbol's ceiling. */
const VOLUME_RANGE_NOTICE = 'Volume must be between 0.01 and 10.';

/** What the mounted providers and the commit trail hand one test. */
interface SizingRig {
  /** The ticket stores the provider created for this mount. */
  readonly orders: OrderTicketStores;
  /** The bridge stores the session holds, so a test can publish an account or an instrument. */
  readonly bridge: BridgeSessionStores;
  /** How many commits the Profiler around the sizing subtree has reported so far. */
  readonly commits: { count: number };
  /** Mounts or unmounts the sizing subtree inside the same providers. */
  setSizingMounted(mounted: boolean): void;
}

/** The host each case runs against; the ticket renders without talking to it. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost();
});

afterEach(() => {
  cleanup();
  host.restore();
});

/** Mounts the sizing component in the real ticket, chart and bridge providers with the notices on screen. */
function renderSizing(): SizingRig {
  const tree = createTicketTree();
  const commits = { count: 0 };
  const countCommit = () => {
    commits.count += 1;
  };
  const sizingTree = (sizingMounted: boolean) => (
    <>
      <Profiler id="ticket-sizing" onRender={countCommit}>
        {sizingMounted ? <OrderTicketSizing /> : null}
      </Profiler>
      <ErrorNotifications />
    </>
  );
  const view = render(sizingTree(true), { wrapper: tree.Providers });
  return {
    orders: tree.stores,
    bridge: tree.session.stores,
    commits,
    setSizingMounted: (mounted) => {
      view.rerender(sizingTree(mounted));
    },
  };
}

/** Writes draft fields the way the ticket's own edits would, so the component re-reads them. */
function setDraft(rig: SizingRig, fields: Partial<OrderTicketDraftStore>): void {
  act(() => {
    rig.orders.draft.setState(fields);
  });
}

/** Publishes the account the bridge reports; undefined is the state before any account arrives. */
function publishAccount(rig: SizingRig, account: AccountSnapshot | undefined): void {
  act(() => {
    rig.bridge.account.setState({ account });
  });
}

/** Publishes the symbol metadata the market store reports. */
function publishInstrument(rig: SizingRig, instrument: BrokerSymbol | undefined): void {
  act(() => {
    rig.bridge.market.setState({ instrument });
  });
}

/** The Equity use field: the one number input the sizing component owns itself. */
function allocationField(): HTMLInputElement {
  return screen.getByLabelText('Equity allocation percent') as HTMLInputElement;
}

/** The messages of the alerts on screen, in the order the notice store shows them. */
function shownAlerts(): string[] {
  return screen.queryAllByRole('alert').map((alert) => alert.textContent ?? '');
}

interface AllocationModeCase {
  readonly mode: UnitsMode;
  readonly hint: string;
  readonly fieldDisabled: boolean;
}

/** The three sizing modes: each carries its own copy, and only manual Units locks the field. */
const ALLOCATION_MODE_CASES: readonly AllocationModeCase[] = [
  { mode: 'units', hint: 'Equity allocation applies to automatic sizing.', fieldDisabled: true },
  { mode: 'money', hint: 'Maximum margin per order. The money risk budget stays fixed.', fieldDisabled: false },
  {
    mode: 'equity',
    hint: 'Risk % uses this share of equity. Margin is capped by free margin.',
    fieldDisabled: false,
  },
];

for (const allocationMode of ALLOCATION_MODE_CASES) {
  test(`the Equity use row reads the ${allocationMode.mode} copy`, () => {
    const rig = renderSizing();
    setDraft(rig, { unitsMode: allocationMode.mode });
    const field = allocationField();
    expect(field.disabled).toBe(allocationMode.fieldDisabled);
    expect(field.className).toBe('ticket-value');
    expect(field.getAttribute('aria-invalid')).toBe('false');
    expect(screen.getByText(allocationMode.hint).id).toBe('equity-allocation-hint');
    expect(shownAlerts()).toEqual([]);
  });
}

interface AllocationBoundaryCase {
  readonly allocation: string;
  readonly issue: string | undefined;
}

/** Both sides of each end of the allocation rule: above 0 and at most 100%. */
const ALLOCATION_BOUNDARY_CASES: readonly AllocationBoundaryCase[] = [
  { allocation: '100', issue: undefined },
  { allocation: '100.01', issue: ALLOCATION_ISSUE },
  { allocation: '0.01', issue: undefined },
  { allocation: '0', issue: ALLOCATION_ISSUE },
  { allocation: '', issue: ALLOCATION_ISSUE },
];

for (const allocationCase of ALLOCATION_BOUNDARY_CASES) {
  const verdict = allocationCase.issue === undefined ? 'leaves the field valid' : 'marks the field invalid';
  test(`an Equity allocation of "${allocationCase.allocation}" ${verdict}`, () => {
    const rig = renderSizing();
    setDraft(rig, { unitsMode: 'money', equityAllocationPercent: allocationCase.allocation });
    const field = allocationField();
    const invalid = allocationCase.issue !== undefined;
    expect(field.className).toBe(invalid ? 'ticket-value invalid' : 'ticket-value');
    expect(field.getAttribute('aria-invalid')).toBe(String(invalid));
    expect(shownAlerts()).toEqual(invalid ? [ALLOCATION_ISSUE] : []);
  });
}

test('Units mode ignores the Equity allocation, which only automatic sizing reads', () => {
  const rig = renderSizing();
  setDraft(rig, { unitsMode: 'units', equityAllocationPercent: '0' });
  expect(allocationField().className).toBe('ticket-value');
  expect(allocationField().getAttribute('aria-invalid')).toBe('false');
  expect(shownAlerts()).toEqual([]);
});

test('typing into the Equity use field writes the draft allocation', () => {
  const rig = renderSizing();
  setDraft(rig, { unitsMode: 'money' });
  fireEvent.change(allocationField(), { target: { value: '50' } });
  expect(rig.orders.draft.getState().equityAllocationPercent).toBe('50');
  expect(allocationField().value).toBe('50');
});

interface EquityHintCase {
  readonly allocation: string;
  readonly riskAmount: string;
  readonly hint: string;
}

/** Equity mode reads the risk percent of the allocation share of a 10000.00 USD account. */
const EQUITY_HINT_CASES: readonly EquityHintCase[] = [
  { allocation: '100', riskAmount: '2', hint: '≈ 200.00 USD' },
  { allocation: '50', riskAmount: '2', hint: '≈ 100.00 USD' },
  { allocation: '25', riskAmount: '100', hint: '≈ 2500.00 USD' },
];

for (const hintCase of EQUITY_HINT_CASES) {
  const share = `${hintCase.riskAmount}% of ${hintCase.allocation}%`;
  test(`Equity mode reads ${share} of the equity as ${hintCase.hint}`, () => {
    const rig = renderSizing();
    publishAccount(rig, ACCOUNT);
    setDraft(rig, {
      unitsMode: 'equity',
      riskAmount: hintCase.riskAmount,
      equityAllocationPercent: hintCase.allocation,
    });
    expect(screen.getByText(hintCase.hint).className).toBe('ticket-hint');
    expect(shownAlerts()).toEqual([]);
  });
}

test('Equity mode asks for account data only while the order is staged on the chart', () => {
  const rig = renderSizing();
  // Stop loss is on with a stop price so that the missing account is the only notice this case can raise.
  setDraft(rig, { unitsMode: 'equity', riskAmount: '2', slOn: true, stopLoss: '1.0850' });
  expect(shownAlerts()).toEqual([]);
  setDraft(rig, { stagedOnChart: true });
  expect(shownAlerts()).toEqual(['Account data required']);
});

interface StopLossCase {
  readonly stopLoss: string;
  readonly needsDistance: boolean;
}

/** Whether the staged ticket's Stop loss reads as blank to risk sizing. */
const STOP_LOSS_CASES: readonly StopLossCase[] = [
  { stopLoss: '', needsDistance: true },
  { stopLoss: '   ', needsDistance: true },
  { stopLoss: '1.08000', needsDistance: false },
  { stopLoss: 'Stryker was here!', needsDistance: false },
];

for (const stopLossCase of STOP_LOSS_CASES) {
  const verdict = stopLossCase.needsDistance ? 'asks for the stop distance' : 'shows no stop-distance hint';
  test(`a staged Risk ticket whose Stop loss is "${stopLossCase.stopLoss}" ${verdict}`, () => {
    const rig = renderSizing();
    setDraft(rig, {
      unitsMode: 'money',
      stagedOnChart: true,
      slOn: true,
      stopLoss: stopLossCase.stopLoss,
    });
    expect(screen.queryByText(STOP_DISTANCE_HINT) !== null).toBe(stopLossCase.needsDistance);
    expect(shownAlerts()).toEqual([]);
  });
}

test('a staged Risk ticket with a typed risk asks for Stop loss or Units mode', () => {
  const rig = renderSizing();
  setDraft(rig, { unitsMode: 'money', stagedOnChart: true, riskAmount: '5', slOn: false });
  expect(shownAlerts()).toEqual([STAGED_RISK_NOTICE]);
});

test('the stop-distance notice waits for a non-Units mode and a typed risk', () => {
  const rig = renderSizing();
  setDraft(rig, { unitsMode: 'units', stagedOnChart: true, riskAmount: '5', slOn: false });
  expect(shownAlerts()).toEqual([]);
  setDraft(rig, { unitsMode: 'money', riskAmount: '' });
  expect(shownAlerts()).toEqual([]);
  setDraft(rig, { riskAmount: '5' });
  expect(shownAlerts()).toEqual([STAGED_RISK_NOTICE]);
});

test('a volume above the symbol ceiling reports the allowed range in Units mode', () => {
  const rig = renderSizing();
  publishInstrument(rig, EURUSD);
  setDraft(rig, { orderVolume: '20' });
  expect(shownAlerts()).toEqual([VOLUME_RANGE_NOTICE]);
});

test('a volume on the symbol step inside its range shows no volume notice', () => {
  const rig = renderSizing();
  publishInstrument(rig, EURUSD);
  setDraft(rig, { orderVolume: '0.5' });
  expect(shownAlerts()).toEqual([]);
});

test('the volume notice waits for anything typed as the risk, not just a number', () => {
  const rig = renderSizing();
  publishInstrument(rig, EURUSD);
  setDraft(rig, { unitsMode: 'money', orderVolume: '20', riskAmount: '' });
  expect(shownAlerts()).toEqual([]);
  setDraft(rig, { riskAmount: '   ' });
  expect(shownAlerts()).toEqual([]);
  // The gate only asks whether anything was typed in the field, so even text counts as a typed risk.
  setDraft(rig, { riskAmount: 'Stryker was here!' });
  expect(shownAlerts()).toEqual([VOLUME_RANGE_NOTICE]);
});

interface EquityTickCase {
  readonly mode: UnitsMode;
  readonly commits: boolean;
}

/** Only Equity mode reads the account equity, so only there may an equity tick commit a render. */
const EQUITY_TICK_CASES: readonly EquityTickCase[] = [
  { mode: 'equity', commits: true },
  { mode: 'money', commits: false },
  { mode: 'units', commits: false },
];

for (const ticketMode of EQUITY_TICK_CASES) {
  const verdict = ticketMode.commits ? 'reaches' : 'never reaches';
  test(`an account equity tick ${verdict} the ticket in ${ticketMode.mode} mode`, () => {
    const rig = renderSizing();
    setDraft(rig, { unitsMode: ticketMode.mode });
    publishAccount(rig, ACCOUNT);
    const commitsBefore = rig.commits.count;
    publishAccount(rig, { ...ACCOUNT, equity: '12000.00' });
    expect(rig.commits.count > commitsBefore).toBe(ticketMode.commits);
  });
}

test('unmounting the sizing row retires the allocation notice it raised', () => {
  const rig = renderSizing();
  setDraft(rig, { unitsMode: 'money', equityAllocationPercent: '0' });
  expect(shownAlerts()).toEqual([ALLOCATION_ISSUE]);
  rig.setSizingMounted(false);
  expect(shownAlerts()).toEqual([]);
});
