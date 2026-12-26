// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { OrderTicketDraftStore } from '../src/features/order-ticket/draft/orderTicketStores';
import { OrderTicketSizing } from '../src/features/order-ticket/sizing/OrderTicketSizing';
import type { UnitsMode } from '../src/features/order-ticket/sizing/unitsMode';
import type { AccountSnapshot } from '../src/shared/bridge/types';
import { ErrorNotifications } from '../src/shared/ui/notification/ErrorNotifications';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { createTicketTree } from './helpers/ticketTree';
import { accountOf } from './helpers/tradingData';

/** The volume complaint an order of zero lots earns while the symbol's metadata is unknown. */
const VOLUME_NOTICE = 'Volume must be a positive decimal.';

/** The notice a staged risk-sized ticket with Stop loss off carries. */
const STOP_LOSS_OFF_NOTICE = 'Money/% sizing needs a stop distance — enable Stop loss or switch to Units mode.';

/** The hint a staged risk-sized ticket with Stop loss on and a blank stop price carries. */
const STOP_LOSS_BLANK_NOTICE = 'Risk sizing needs the stop distance — set the Stop loss price.';

/** The notice an equity ticket with a risk amount entered raises while the account is unknown. */
const ACCOUNT_DATA_NOTICE = 'Account data required';

/** 25% of 10 000.00 equity at a 25% allocation: the estimate an equity ticket prints under the risk field. */
const EQUITY_RISK_HINT = '≈ 625.00 USD';

/** The hint printed under the equity allocation field, per sizing mode. */
const ALLOCATION_HINTS: Record<UnitsMode, string> = {
  money: 'Maximum margin per order. The money risk budget stays fixed.',
  equity: 'Risk % uses this share of equity. Margin is capped by free margin.',
  units: 'Equity allocation applies to automatic sizing.',
};

/** The account the bridge publishes while the ticket sizes from equity. */
const SIZING_ACCOUNT: AccountSnapshot = accountOf({
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  currencyDigits: undefined,
});

/** What a case publishes into the stores before it reads the ticket. */
interface SizingInputs {
  readonly draft: Partial<OrderTicketDraftStore> & { unitsMode: UnitsMode };
  /** The account the bridge publishes; a case that names none leaves the bridge without one. */
  readonly account?: AccountSnapshot;
}

/** One sizing state of the ticket and the notices the ticket must show for it. */
interface SizingCase extends SizingInputs {
  readonly name: string;
  /** Every alert the notice region shows, oldest first. */
  readonly alerts: readonly string[];
  /** Every ticket hint below the allocation hint, in document order. */
  readonly hints: readonly string[];
}

interface SizingRig {
  /** Merges draft fields into the ticket's own draft store and lets React commit. */
  setDraft(patch: Partial<OrderTicketDraftStore>): void;
  /** Publishes the case's account and draft in one commit. */
  apply(inputs: SizingInputs): void;
  /** The alert texts the notice region currently shows, oldest first. */
  alerts(): string[];
  /** The ticket hint paragraphs currently rendered, in document order. */
  hints(): string[];
}

/** The host each case runs against; sizing the ticket must never talk to it. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost();
});

afterEach(() => {
  cleanup();
  host.restore();
});

/** Mounts the sizing controls inside the ticket, bridge and notice providers of one chart. */
function renderSizingRig(): SizingRig {
  const tree = createTicketTree();
  const { container } = render(
    <>
      <OrderTicketSizing />
      <ErrorNotifications />
    </>,
    { wrapper: tree.Providers },
  );
  const stores = tree.stores;
  return {
    setDraft: (patch) =>
      act(() => {
        stores.draft.setState(patch);
      }),
    apply: (inputs) =>
      act(() => {
        if (inputs.account) {
          tree.session.stores.account.setState({ account: inputs.account });
        }
        stores.draft.setState(inputs.draft);
      }),
    alerts: () => screen.queryAllByRole('alert').map((alert) => alert.textContent ?? ''),
    hints: () => Array.from(container.querySelectorAll('p.ticket-hint')).map((hint) => hint.textContent ?? ''),
  };
}

/** Runs every case of one branch of the sizing notices on a ticket of its own. */
function runSizingCases(cases: readonly SizingCase[]): void {
  for (const scenario of cases) {
    test(scenario.name, () => {
      const rig = renderSizingRig();
      rig.apply(scenario);
      expect(rig.alerts(), 'alerts').toStrictEqual([...scenario.alerts]);
      expect(rig.hints(), 'hints').toStrictEqual([ALLOCATION_HINTS[scenario.draft.unitsMode], ...scenario.hints]);
    });
  }
}

/** The volume complaint: units mode always shows it, the risk modes only once a risk amount is entered. */
const VOLUME_NOTICE_CASES: readonly SizingCase[] = [
  {
    name: 'the volume complaint shows in units mode for a zero volume',
    draft: { unitsMode: 'units', orderVolume: '0' },
    alerts: [VOLUME_NOTICE],
    hints: [],
  },
  {
    name: 'the volume complaint is silent in units mode for a positive volume',
    draft: { unitsMode: 'units', orderVolume: '1' },
    alerts: [],
    hints: [],
  },
  {
    name: 'the volume complaint waits in money mode while no risk amount is entered',
    draft: { unitsMode: 'money', orderVolume: '0' },
    alerts: [],
    hints: [],
  },
  {
    name: 'the volume complaint shows in money mode once a risk amount is entered',
    draft: { unitsMode: 'money', orderVolume: '0', riskAmount: '100' },
    alerts: [VOLUME_NOTICE],
    hints: [],
  },
  {
    name: 'the volume complaint shows in equity mode once a risk amount is entered',
    draft: { unitsMode: 'equity', orderVolume: '0', riskAmount: '100' },
    alerts: [VOLUME_NOTICE],
    hints: [],
  },
];

/** The stop-loss-off notice: a staged risk mode with a risk amount entered and Stop loss switched off. */
const STOP_LOSS_OFF_CASES: readonly SizingCase[] = [
  {
    name: 'a staged money ticket with a risk amount and Stop loss off is told to set a stop',
    draft: { unitsMode: 'money', stagedOnChart: true, riskAmount: '100' },
    alerts: [STOP_LOSS_OFF_NOTICE],
    hints: [],
  },
  {
    name: 'an unstaged money ticket with a risk amount and Stop loss off is told nothing',
    draft: { unitsMode: 'money', stagedOnChart: false, riskAmount: '100' },
    alerts: [],
    hints: [],
  },
  {
    name: 'a staged units ticket with a risk amount entered and Stop loss off is told nothing',
    draft: { unitsMode: 'units', stagedOnChart: true, riskAmount: '100' },
    alerts: [],
    hints: [],
  },
  {
    name: 'a staged money ticket with Stop loss off and no risk amount entered is told nothing',
    draft: { unitsMode: 'money', stagedOnChart: true, riskAmount: '' },
    alerts: [],
    hints: [],
  },
  {
    name: 'a staged money ticket with Stop loss on and a stop price is told to set no stop',
    draft: { unitsMode: 'money', stagedOnChart: true, riskAmount: '100', slOn: true, stopLoss: '1.0850' },
    alerts: [],
    hints: [],
  },
];

/** The blank-stop hint: a staged risk mode with Stop loss on and no stop price typed yet. */
const STOP_LOSS_BLANK_CASES: readonly SizingCase[] = [
  {
    name: 'a staged money ticket with Stop loss on and no stop price is asked for the stop distance',
    draft: { unitsMode: 'money', stagedOnChart: true, slOn: true },
    alerts: [],
    hints: [STOP_LOSS_BLANK_NOTICE],
  },
  {
    name: 'a stop price of blanks still counts as blank',
    draft: { unitsMode: 'money', stagedOnChart: true, slOn: true, stopLoss: '   ' },
    alerts: [],
    hints: [STOP_LOSS_BLANK_NOTICE],
  },
  {
    name: 'a staged money ticket with a stop price filled in is not asked for the stop distance',
    draft: { unitsMode: 'money', stagedOnChart: true, slOn: true, stopLoss: '1.0850' },
    alerts: [],
    hints: [],
  },
  {
    name: 'an unstaged money ticket with Stop loss on and no stop price is asked nothing',
    draft: { unitsMode: 'money', stagedOnChart: false, slOn: true },
    alerts: [],
    hints: [],
  },
  {
    name: 'a staged units ticket with Stop loss on and no stop price is asked nothing',
    draft: { unitsMode: 'units', stagedOnChart: true, slOn: true },
    alerts: [],
    hints: [],
  },
  {
    name: 'a staged money ticket with Stop loss off and no stop price is asked nothing',
    draft: { unitsMode: 'money', stagedOnChart: true, slOn: false },
    alerts: [],
    hints: [],
  },
  {
    name: 'a staged equity ticket with Stop loss on and no stop price is asked for the stop distance',
    draft: { unitsMode: 'equity', stagedOnChart: true, slOn: true },
    alerts: [],
    hints: [STOP_LOSS_BLANK_NOTICE],
  },
];

/** The risk mode hint: a risk amount entered under an equity ticket, as a hint with equity, else a notice. */
const RISK_HINT_CASES: readonly SizingCase[] = [
  {
    name: 'an equity ticket with equity and a risk amount prints the estimated risk as a hint',
    draft: { unitsMode: 'equity', equityAllocationPercent: '25', riskAmount: '25' },
    account: SIZING_ACCOUNT,
    alerts: [],
    hints: [EQUITY_RISK_HINT],
  },
  {
    name: 'an equity ticket with a risk amount and no account data raises the missing account notice',
    draft: { unitsMode: 'equity', stagedOnChart: true, riskAmount: '2', slOn: true, stopLoss: '1.0850' },
    alerts: [ACCOUNT_DATA_NOTICE],
    hints: [],
  },
  {
    name: 'an equity ticket with no account data and no risk amount raises nothing',
    draft: { unitsMode: 'equity', stagedOnChart: true },
    alerts: [],
    hints: [],
  },
  {
    name: 'an equity ticket with equity and no positive risk amount prints no risk hint',
    draft: { unitsMode: 'equity', equityAllocationPercent: '25', riskAmount: '0' },
    account: SIZING_ACCOUNT,
    alerts: [],
    hints: [],
  },
  {
    name: 'a money ticket prints no risk hint however much risk is entered',
    draft: { unitsMode: 'money', riskAmount: '100' },
    account: SIZING_ACCOUNT,
    alerts: [],
    hints: [],
  },
];

runSizingCases(VOLUME_NOTICE_CASES);
runSizingCases(STOP_LOSS_OFF_CASES);
runSizingCases(STOP_LOSS_BLANK_CASES);
runSizingCases(RISK_HINT_CASES);

test('fixing the volume retires its notice on the next render and asks nothing of the host', () => {
  const rig = renderSizingRig();
  rig.setDraft({ unitsMode: 'units', orderVolume: '0' });
  expect(rig.alerts()).toStrictEqual([VOLUME_NOTICE]);

  rig.setDraft({ orderVolume: '1' });
  expect(rig.alerts()).toStrictEqual([]);
  expect(rig.hints()).toStrictEqual([ALLOCATION_HINTS.units]);
  expect(host.calls).toStrictEqual([]);
});
