// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { expect, test } from 'vitest';
import type { OrderTicketInputs } from '../src/features/order-ticket/draft/orderTicketInputs';
import { useOrderTicketStores } from '../src/features/order-ticket/draft/orderTicketContext';
import type { OrderTicketDraftStore, OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import type { StopDistanceGuard } from '../src/features/order-ticket/exits/stopDistance';
import {
  useOrderTicketPreviewRuntime,
  type OrderTicketPreviewRuntime,
} from '../src/features/order-ticket/riskPreview/useOrderTicketPreviewRuntime';
import type { OrderRiskBasis } from '../src/features/order-ticket/sizing/riskBasis';
import type {
  AccountSnapshot,
  BridgeStatus,
  BrokerSymbol,
  MarketSnapshot,
  QuoteSnapshot,
} from '../src/shared/bridge/types';
import { accountOf, brokerSymbolOf, connectedStatusOf, marketSnapshotOf, quoteOf } from './helpers/tradingData';
import { createTicketTree } from './helpers/ticketTree';
import { installTauriHostPerTest } from './helpers/tauriHostPerTest';

/** The account the ticket sizes against: 8000.00 of equity in a two-digit currency. */
const ACCOUNT: AccountSnapshot = accountOf({
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  balance: '8000.00',
  equity: '8000.00',
  margin: '500.00',
  freeMargin: '7500.00',
  marginLevel: '1600.00',
  marginMode: 0,
});

/** The same account on a broker whose yen balance carries no decimals. */
const YEN_ACCOUNT: AccountSnapshot = { ...ACCOUNT, currency: 'JPY', currencyDigits: 0 };

/** The same account on a broker that reports three currency digits. */
const DINAR_ACCOUNT: AccountSnapshot = { ...ACCOUNT, currency: 'KWD', currencyDigits: 3 };

/** The same account from a bridge that reports no currency digits, so its amounts fall back to two. */
const FRANC_ACCOUNT: AccountSnapshot = { ...ACCOUNT, currency: 'CHF', currencyDigits: undefined };

/** EURUSD at five digits with no broker stops level, so the guard asks for its 20-tick margin of 0.0002. */
const EURUSD: BrokerSymbol = brokerSymbolOf({
  tickValueProfit: undefined,
  tickValueLoss: undefined,
  tickValueCurrency: undefined,
});

/** The market snapshot of the chart the ticket follows. */
const SNAPSHOT: MarketSnapshot = marketSnapshotOf({ timeframe: 'M1' });

/** The connected bridge the ticket reads. */
const STATUS: BridgeStatus = connectedStatusOf({ marketSession: undefined });

/** The live quote: a BUY stop closes at the 1.08490 bid, its take profit opens at the 1.08510 ask. */
const QUOTE: QuoteSnapshot = quoteOf('EURUSD', '1.08490', '1.08510', { last: '1.08500' });

type PreviewInputs = Pick<OrderTicketInputs, 'snapshot' | 'status' | 'account' | 'instrument' | 'quote'>;

/** The external inputs of a ticket whose symbol, account and quote have all arrived. */
const CONNECTED_INPUTS: PreviewInputs = {
  snapshot: SNAPSHOT,
  status: STATUS,
  account: ACCOUNT,
  instrument: EURUSD,
  quote: QUOTE,
};

/** A money-sized Buy market ticket staged on the chart, both exits on and both well away from the quote. */
const STAGED_DRAFT: Partial<OrderTicketDraftStore> = {
  draftVersion: 2,
  riskSide: 'buy',
  entry: '1.08500',
  stopLoss: '1.08400',
  takeProfit: '1.09100',
  orderKind: 'market',
  limitPrice: '',
  ticketStage: 'edit',
  unitsMode: 'money',
  riskAmount: '100.00',
  equityAllocationPercent: '25',
  slOn: true,
  tpOn: true,
  stagedOnChart: true,
  volumeManual: false,
};

/** The staged draft with both exits too close: the stop sits on the bid, the target a point above the ask. */
const TOO_CLOSE_EXITS: Partial<OrderTicketDraftStore> = {
  ...STAGED_DRAFT,
  stopLoss: '1.08490',
  takeProfit: '1.08520',
};

/** The wording the guard reports for a target 10 points from the quote when 20 points are required. */
const TAKE_PROFIT_TOO_CLOSE = 'take_profit too close: distance 10 pts, required >= 20 pts (20 ticks margin)';

interface GuardCase {
  readonly name: string;
  readonly levels: Pick<OrderTicketDraftStore, 'stagedOnChart' | 'slOn' | 'tpOn'>;
  /** The guard the runtime derives, or undefined when it skips the work. */
  readonly guard: StopDistanceGuard | undefined;
}

/** Both sides of every half of the staged condition: a staged widget, an armed stop or an armed target. */
const GUARD_CASES: readonly GuardCase[] = [
  {
    name: 'nothing staged on the chart',
    levels: { stagedOnChart: false, slOn: false, tpOn: false },
    guard: undefined,
  },
  {
    name: 'only a staged widget and no exit',
    levels: { stagedOnChart: true, slOn: false, tpOn: false },
    guard: { slTooClose: false, tpTooClose: false, reason: undefined },
  },
  {
    name: 'only an armed stop loss',
    levels: { stagedOnChart: false, slOn: true, tpOn: false },
    guard: { slTooClose: true, tpTooClose: false, reason: undefined },
  },
  {
    name: 'only an armed take profit',
    levels: { stagedOnChart: false, slOn: false, tpOn: true },
    guard: { slTooClose: false, tpTooClose: true, reason: TAKE_PROFIT_TOO_CLOSE },
  },
  {
    name: 'a staged widget and an armed stop loss',
    levels: { stagedOnChart: true, slOn: true, tpOn: false },
    guard: { slTooClose: true, tpTooClose: false, reason: undefined },
  },
  {
    name: 'a staged widget and an armed take profit',
    levels: { stagedOnChart: true, slOn: false, tpOn: true },
    guard: { slTooClose: false, tpTooClose: true, reason: TAKE_PROFIT_TOO_CLOSE },
  },
  {
    name: 'both exits and no staged widget',
    levels: { stagedOnChart: false, slOn: true, tpOn: true },
    guard: { slTooClose: true, tpTooClose: true, reason: undefined },
  },
  {
    name: 'a staged widget and both exits',
    levels: { stagedOnChart: true, slOn: true, tpOn: true },
    guard: { slTooClose: true, tpTooClose: true, reason: undefined },
  },
];

type BasisDraft = Pick<OrderTicketDraftStore, 'unitsMode' | 'riskAmount' | 'equityAllocationPercent' | 'stagedOnChart'>;

/** The draft an equity-funded risk of 4% of an 8000.00 account at full allocation sizes with: 320.00. */
const EQUITY_RISK_DRAFT: BasisDraft = {
  unitsMode: 'equity',
  riskAmount: '4',
  equityAllocationPercent: '100',
  stagedOnChart: true,
};

interface BasisCase {
  readonly name: string;
  readonly draft: BasisDraft;
  /** The account the bridge reports, or undefined before the first account arrives. */
  readonly account: AccountSnapshot | undefined;
  readonly basis: OrderRiskBasis;
}

/** Both sides of the account, the currency and the staged widget the risk basis reads. */
const BASIS_CASES: readonly BasisCase[] = [
  {
    name: 'a money-sized ticket on a two-digit account',
    draft: { unitsMode: 'money', riskAmount: '100.00', equityAllocationPercent: '25', stagedOnChart: true },
    account: ACCOUNT,
    basis: {
      riskMode: 'money',
      effectiveRiskAmount: '100.00',
      sizingRiskAmount: '100.00',
      equityValue: 8000,
      riskModeHint: undefined,
    },
  },
  {
    name: 'an equity-sized ticket on a two-digit account',
    draft: EQUITY_RISK_DRAFT,
    account: ACCOUNT,
    basis: {
      riskMode: 'equity',
      effectiveRiskAmount: '320.00',
      sizingRiskAmount: '320',
      equityValue: 8000,
      riskModeHint: '≈ 320.00 USD',
    },
  },
  {
    name: 'an equity-sized ticket on an account whose currency carries no decimals',
    draft: EQUITY_RISK_DRAFT,
    account: YEN_ACCOUNT,
    basis: {
      riskMode: 'equity',
      effectiveRiskAmount: '320',
      sizingRiskAmount: '320',
      equityValue: 8000,
      riskModeHint: '≈ 320 JPY',
    },
  },
  {
    name: 'an equity-sized ticket on an account with three currency digits',
    draft: EQUITY_RISK_DRAFT,
    account: DINAR_ACCOUNT,
    basis: {
      riskMode: 'equity',
      effectiveRiskAmount: '320.000',
      sizingRiskAmount: '320',
      equityValue: 8000,
      riskModeHint: '≈ 320.000 KWD',
    },
  },
  {
    name: 'an equity-sized ticket on a bridge that reports no currency digits',
    draft: EQUITY_RISK_DRAFT,
    account: FRANC_ACCOUNT,
    basis: {
      riskMode: 'equity',
      effectiveRiskAmount: '320.00',
      sizingRiskAmount: '320',
      equityValue: 8000,
      riskModeHint: '≈ 320.00 CHF',
    },
  },
  {
    name: 'an equity-sized ticket staged on the chart before any account arrived',
    draft: EQUITY_RISK_DRAFT,
    account: undefined,
    basis: {
      riskMode: 'equity',
      effectiveRiskAmount: '',
      sizingRiskAmount: '',
      equityValue: undefined,
      riskModeHint: 'Account data required',
    },
  },
  {
    name: 'an equity-sized ticket off the chart before any account arrived',
    draft: { ...EQUITY_RISK_DRAFT, stagedOnChart: false },
    account: undefined,
    basis: {
      riskMode: 'equity',
      effectiveRiskAmount: '',
      sizingRiskAmount: '',
      equityValue: undefined,
      riskModeHint: undefined,
    },
  },
  {
    name: 'a money-sized ticket before any account arrived',
    draft: { unitsMode: 'money', riskAmount: '100.00', equityAllocationPercent: '25', stagedOnChart: true },
    account: undefined,
    basis: {
      riskMode: 'money',
      effectiveRiskAmount: '100.00',
      sizingRiskAmount: '100.00',
      equityValue: undefined,
      riskModeHint: undefined,
    },
  },
];

/** The coordination refs the effects write through, so the runtime must hand over the store's own objects. */
const COORDINATION_REFS = [
  'riskBrokerVersion',
  'riskPreviewDisplayRef',
  'riskVersion',
  'pendingRiskRequestRef',
] as const;

/** Each case runs against its own simulated host; the runtime reads the stores and asks nothing of it. */
installTauriHostPerTest();

interface PreviewRig {
  /** The ticket stores the provider created for this mount. */
  readonly ticket: OrderTicketStores;
  /** What the hook returned in the render that committed last. */
  runtime(): OrderTicketPreviewRuntime;
  /** Writes draft fields the way the ticket's own edits would, so the hook re-reads them. */
  setDraft(fields: Partial<OrderTicketDraftStore>): void;
}

/** Mounts the preview runtime inside the ticket the app mounts it in, on the inputs the bridge reports. */
function renderPreviewRig(inputs: PreviewInputs = CONNECTED_INPUTS): PreviewRig {
  const tree = createTicketTree();
  const hook = renderHook(
    ({ current }: { current: PreviewInputs }) => ({
      runtime: useOrderTicketPreviewRuntime(current),
      ticket: useOrderTicketStores(),
    }),
    { wrapper: tree.Providers, initialProps: { current: inputs } },
  );
  return {
    ticket: hook.result.current.ticket,
    runtime: () => hook.result.current.runtime,
    setDraft: (fields) => {
      act(() => {
        hook.result.current.ticket.draft.setState(fields);
      });
    },
  };
}

test('the runtime hands the effects the draft, the inputs and the setters of the store', () => {
  const rig = renderPreviewRig();
  rig.setDraft(STAGED_DRAFT);
  const { input, riskBasis } = rig.runtime();

  expect(input).toStrictEqual({
    snapshot: SNAPSHOT,
    status: STATUS,
    account: ACCOUNT,
    riskSide: 'buy',
    entry: '1.08500',
    orderKind: 'market',
    stopLoss: '1.08400',
    takeProfit: '1.09100',
    stagedOnChart: true,
    ticketStage: 'edit',
    limitPrice: '',
    equityAllocationPercent: '25',
    riskAmount: '100.00',
    slOn: true,
    tpOn: true,
    unitsMode: 'money',
    volumeManual: false,
    stopGuard: { slTooClose: false, tpTooClose: false, reason: undefined },
    riskBrokerVersion: rig.ticket.coordination.riskBrokerVersion,
    riskPreviewDisplayRef: rig.ticket.coordination.riskPreviewDisplayRef,
    riskVersion: rig.ticket.coordination.riskVersion,
    pendingRiskRequestRef: rig.ticket.coordination.pendingRiskRequestRef,
    setRiskProjection: rig.ticket.setters.broker.setRiskProjection,
    setOrderVolume: rig.ticket.setters.draft.setOrderVolume,
    setDraftVersion: rig.ticket.setters.draft.setDraftVersion,
    setRiskPreview: rig.ticket.setters.broker.setRiskPreview,
    setRiskError: rig.ticket.setters.broker.setRiskError,
    setRiskLoading: rig.ticket.setters.broker.setRiskLoading,
  });
  expect(riskBasis).toStrictEqual({
    riskMode: 'money',
    effectiveRiskAmount: '100.00',
    sizingRiskAmount: '100.00',
    equityValue: 8000,
    riskModeHint: undefined,
  });
});

test('every coordination ref the effects write is the ref the store holds, never a copy', () => {
  const rig = renderPreviewRig();
  const { input } = rig.runtime();

  for (const field of COORDINATION_REFS) {
    expect(input[field], field).toBe(rig.ticket.coordination[field]);
  }
});

for (const guardCase of GUARD_CASES) {
  const consequence =
    guardCase.guard === undefined ? 'skips the stop-distance guard' : 'evaluates the stop-distance guard';
  test(`a ticket with ${guardCase.name} ${consequence}`, () => {
    const rig = renderPreviewRig();
    rig.setDraft({ ...TOO_CLOSE_EXITS, ...guardCase.levels });

    expect(rig.runtime().input.stopGuard).toStrictEqual(guardCase.guard);
  });
}

for (const basisCase of BASIS_CASES) {
  test(`the risk basis for ${basisCase.name}`, () => {
    const rig = renderPreviewRig({ ...CONNECTED_INPUTS, account: basisCase.account });
    rig.setDraft({ ...STAGED_DRAFT, ...basisCase.draft });

    expect(rig.runtime().riskBasis).toStrictEqual(basisCase.basis);
  });
}
