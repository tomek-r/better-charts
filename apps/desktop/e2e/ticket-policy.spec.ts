import { test, expect } from '@playwright/test';
import {
  deriveOrderTicket,
  type TicketDerivationInput,
} from '../src/features/order-ticket/derivation/deriveOrderTicket';
import { createOrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import type { OrderCheckResult, RiskPreview } from '../src/shared/bridge/types';
import { eligibleTicket, ticketScenario } from './helpers/ticketFixtures';

const currentPreview: RiskPreview = {
  symbol: 'TEST',
  side: 'buy',
  draftVersion: 3,
  entry: '100',
  stopLoss: '99',
  takeProfit: null,
  riskBudget: '10.00',
  volume: '0.50',
  estimatedRisk: '10.00',
  estimatedReward: null,
  estimatedMargin: '0.00',
  rr: null,
  currency: 'USD',
  quotedAtMs: 1,
};

type PolicyCase = {
  name: string;
  input?: Partial<TicketDerivationInput>;
  check?: Partial<OrderCheckResult> | null;
  canCheckOrder: boolean;
  canSubmitOrder: boolean;
  blockedReason: string | undefined;
};

// Pending-order review and submit rows share one ticket and check; each preview row varies a single field.
const pendingMoneyTicket: Partial<TicketDerivationInput> = {
  orderKind: 'limit',
  slOn: true,
  unitsMode: 'money',
};

const pendingLimitCheck: Partial<OrderCheckResult> = { orderKind: 'limit', stopLoss: '99.00' };

const pendingPreviewMismatches: { name: string; preview: RiskPreview }[] = [
  {
    name: 'pending review blocks a preview for another symbol',
    preview: { ...currentPreview, symbol: 'OTHER' },
  },
  {
    name: 'pending review blocks a preview for another side',
    preview: { ...currentPreview, side: 'sell' },
  },
  {
    name: 'pending review blocks a stale preview draft',
    preview: { ...currentPreview, draftVersion: 2 },
  },
];

const cases: PolicyCase[] = [
  {
    name: 'an accepted current check allows review and submission; numeric price echoes are equivalent',
    canCheckOrder: true,
    canSubmitOrder: true,
    blockedReason: undefined,
  },
  {
    name: 'check requires a truthy symbol while submit preserves exact empty-symbol echo behavior',
    input: { symbol: '' },
    check: { symbol: '' },
    canCheckOrder: false,
    canSubmitOrder: true,
    blockedReason: undefined,
  },
  {
    name: 'bridge reason wins over account, market, stage, and volume failures',
    input: {
      bridgeState: 'disconnected',
      account: undefined,
      marketOpen: false,
      stagedOnChart: false,
      orderVolume: '',
    },
    canCheckOrder: false,
    canSubmitOrder: false,
    blockedReason: 'Bridge not connected.',
  },
  {
    name: 'account reason wins over market and stage failures',
    input: { account: undefined, marketOpen: false, stagedOnChart: false },
    canCheckOrder: false,
    canSubmitOrder: false,
    blockedReason: 'Account snapshot unavailable.',
  },
  {
    name: 'market reason wins over stage and volume failures',
    input: { marketOpen: false, stagedOnChart: false, orderVolume: '' },
    canCheckOrder: false,
    canSubmitOrder: false,
    blockedReason: 'Market is closed for this symbol — trading resumes when the session opens.',
  },
  {
    name: 'market-closed state blocks submit but does not block OrderCheck',
    input: { marketOpen: false },
    canCheckOrder: true,
    canSubmitOrder: false,
    blockedReason: 'Market is closed for this symbol — trading resumes when the session opens.',
  },
  {
    name: 'stage reason wins over volume failures',
    input: { stagedOnChart: false, orderVolume: '' },
    canCheckOrder: false,
    canSubmitOrder: false,
    blockedReason: 'Staged order was cleared from the chart — stage it again to send.',
  },
  {
    name: 'volume reason wins over stop distance and allocation failures',
    input: { orderVolume: '', slOn: true, stopLoss: '100', unitsMode: 'money', equityAllocationPercent: '0' },
    canCheckOrder: false,
    canSubmitOrder: false,
    blockedReason: 'Volume is required.',
  },
  {
    name: 'stop distance wins over allocation failure',
    input: { slOn: true, stopLoss: '100', unitsMode: 'money', equityAllocationPercent: '0' },
    canCheckOrder: false,
    canSubmitOrder: false,
    // The stop-distance rule blocks without printing its reason (owner decision).
    blockedReason: '',
  },
  {
    name: 'allocation failure wins over missing stop sizing',
    input: { unitsMode: 'money', equityAllocationPercent: '0' },
    canCheckOrder: false,
    canSubmitOrder: false,
    blockedReason: 'Equity allocation must be greater than 0 and at most 100%.',
  },
  {
    name: 'missing stop sizing wins over invalid stop-limit price',
    input: { unitsMode: 'money', orderKind: 'stop_limit', limitPrice: '' },
    canCheckOrder: false,
    canSubmitOrder: false,
    blockedReason: 'Money/% sizing needs a stop distance — enable Stop loss or switch to Units mode.',
  },
  {
    name: 'invalid limit price wins over a missing accepted check',
    input: { orderKind: 'stop_limit', limitPrice: '' },
    check: null,
    canCheckOrder: false,
    canSubmitOrder: false,
    blockedReason: 'Stop limit requires limit price — enter the resting limit price on the ticket.',
  },
  {
    name: 'stale accepted check reason wins over missing required preview',
    input: { slOn: true, unitsMode: 'money', riskPreview: undefined },
    check: { draftVersion: 2 },
    canCheckOrder: true,
    canSubmitOrder: false,
    blockedReason: 'Run OrderCheck in MT5 — an accepted result for the current draft is required.',
  },
  {
    name: 'market review tolerates preview refetch while submit reports an empty blocked reason',
    input: { slOn: true, unitsMode: 'money', riskPreview: undefined },
    canCheckOrder: true,
    canSubmitOrder: false,
    blockedReason: '',
  },
  {
    name: 'pending review also waits for preview freshness and preserves its empty reason',
    input: { slOn: true, unitsMode: 'money', orderKind: 'limit', riskPreview: undefined },
    check: { orderKind: 'limit' },
    canCheckOrder: false,
    canSubmitOrder: false,
    blockedReason: '',
  },
  {
    name: 'required preview with current draft, symbol, and side allows submit',
    input: { slOn: true, unitsMode: 'money', riskPreview: currentPreview },
    check: { stopLoss: '99.00' },
    canCheckOrder: true,
    canSubmitOrder: true,
    blockedReason: undefined,
  },
  {
    name: 'preview from an older draft remains stale even when the OrderCheck is current',
    input: { slOn: true, unitsMode: 'money', riskPreview: { ...currentPreview, draftVersion: 2 } },
    check: { stopLoss: '99.00' },
    canCheckOrder: true,
    canSubmitOrder: false,
    blockedReason: '',
  },
  {
    name: 'volume echo requires exact string equality even when numeric values match',
    check: { volume: '0.1' },
    canCheckOrder: true,
    canSubmitOrder: false,
    blockedReason: 'Volume changed — run OrderCheck in MT5 again.',
  },
  {
    name: 'enabled empty TP is optional and accepts a nullish echo',
    input: { tpOn: true, takeProfit: '' },
    check: { takeProfit: undefined },
    canCheckOrder: true,
    canSubmitOrder: true,
    blockedReason: undefined,
  },
  {
    name: 'bad entry is reported before an invalid nonempty TP',
    input: { entry: '1e2', tpOn: true, takeProfit: 'oops' },
    canCheckOrder: false,
    canSubmitOrder: false,
    blockedReason: 'Entry and stop loss must be valid prices.',
  },
  {
    name: 'invalid nonempty enabled TP gets its own reason',
    input: { tpOn: true, takeProfit: 'oops' },
    canCheckOrder: true,
    canSubmitOrder: false,
    blockedReason: 'Take profit must be a valid price or empty.',
  },
  {
    name: 'current check account echo mismatch falls through to generic reason',
    check: { accountLogin: '654321' },
    canCheckOrder: true,
    canSubmitOrder: false,
    blockedReason: 'Order panel is not ready.',
  },
  {
    name: 'current check broker echo mismatch falls through to generic reason',
    check: { brokerServer: 'Other-Server' },
    canCheckOrder: true,
    canSubmitOrder: false,
    blockedReason: 'Order panel is not ready.',
  },
  {
    name: 'absent time-in-force echo defaults to gtc',
    check: { timeInForce: null },
    canCheckOrder: true,
    canSubmitOrder: true,
    blockedReason: undefined,
  },
  {
    name: 'stop-limit price echoes use numeric comparison',
    input: { entry: '105', orderKind: 'stop_limit', limitPrice: '99' },
    check: { orderKind: 'stop_limit', requestedEntry: '105.00', limitPrice: '99.00' },
    canCheckOrder: true,
    canSubmitOrder: true,
    blockedReason: undefined,
  },
  {
    name: 'current check symbol echo mismatch falls through to generic reason',
    check: { symbol: 'OTHER' },
    canCheckOrder: true,
    canSubmitOrder: false,
    blockedReason: 'Order panel is not ready.',
  },
  {
    name: 'current check side echo mismatch falls through to generic reason',
    check: { side: 'sell' },
    canCheckOrder: true,
    canSubmitOrder: false,
    blockedReason: 'Order panel is not ready.',
  },
  {
    name: 'current check order kind echo mismatch falls through to generic reason',
    check: { orderKind: 'limit' },
    canCheckOrder: true,
    canSubmitOrder: false,
    blockedReason: 'Order panel is not ready.',
  },
  {
    name: 'current check time-in-force echo mismatch falls through to generic reason',
    check: { timeInForce: 'day' },
    canCheckOrder: true,
    canSubmitOrder: false,
    blockedReason: 'Order panel is not ready.',
  },
  {
    name: 'current check requested entry echo mismatch falls through to generic reason',
    check: { requestedEntry: '101' },
    canCheckOrder: true,
    canSubmitOrder: false,
    blockedReason: 'Order panel is not ready.',
  },
  {
    name: 'check echoing a stop loss blocks a ticket with stop loss off',
    check: { stopLoss: '99' },
    canCheckOrder: true,
    canSubmitOrder: false,
    blockedReason: 'Order panel is not ready.',
  },
  {
    name: 'enabled stop loss requires the check to echo a stop loss',
    input: { slOn: true, stopLoss: '99' },
    check: { stopLoss: null },
    canCheckOrder: true,
    canSubmitOrder: false,
    blockedReason: 'Order panel is not ready.',
  },
  {
    name: 'enabled stop loss echo mismatch falls through to generic reason',
    input: { slOn: true, stopLoss: '99' },
    check: { stopLoss: '98' },
    canCheckOrder: true,
    canSubmitOrder: false,
    blockedReason: 'Order panel is not ready.',
  },
  {
    name: 'enabled stop loss echo compares numeric prices',
    input: { slOn: true, stopLoss: '99' },
    check: { stopLoss: '99.00', takeProfit: null },
    canCheckOrder: true,
    canSubmitOrder: true,
    blockedReason: undefined,
  },
  {
    name: 'enabled take profit echo compares numeric prices',
    input: { tpOn: true, takeProfit: '105' },
    check: { takeProfit: '105.00' },
    canCheckOrder: true,
    canSubmitOrder: true,
    blockedReason: undefined,
  },
  {
    name: 'enabled take profit echo mismatch falls through to generic reason',
    input: { tpOn: true, takeProfit: '105' },
    check: { takeProfit: '104' },
    canCheckOrder: true,
    canSubmitOrder: false,
    blockedReason: 'Order panel is not ready.',
  },
  {
    name: 'disabled take profit ignores a leftover price while the check echoes none',
    input: { tpOn: false, takeProfit: '105' },
    check: { takeProfit: null },
    canCheckOrder: true,
    canSubmitOrder: true,
    blockedReason: undefined,
  },
  {
    name: 'disabled take profit ignores an unparsable leftover price',
    input: { tpOn: false, takeProfit: 'oops' },
    check: { takeProfit: null },
    canCheckOrder: true,
    canSubmitOrder: true,
    blockedReason: undefined,
  },
  ...pendingPreviewMismatches.map(({ name, preview }) => ({
    name,
    input: { ...pendingMoneyTicket, riskPreview: preview },
    check: pendingLimitCheck,
    canCheckOrder: false,
    canSubmitOrder: false,
    blockedReason: '',
  })),
  {
    name: 'pending review accepts the current preview for the same draft, symbol, and side',
    input: { ...pendingMoneyTicket, riskPreview: currentPreview },
    check: pendingLimitCheck,
    canCheckOrder: true,
    canSubmitOrder: true,
    blockedReason: undefined,
  },
  {
    name: 'market submit blocks a preview for another symbol while review stays open',
    input: { slOn: true, unitsMode: 'money', riskPreview: { ...currentPreview, symbol: 'OTHER' } },
    check: { stopLoss: '99.00' },
    canCheckOrder: true,
    canSubmitOrder: false,
    blockedReason: '',
  },
  {
    name: 'enabled empty stop loss blocks with the price reason',
    input: { slOn: true, stopLoss: '' },
    canCheckOrder: false,
    canSubmitOrder: false,
    blockedReason: 'Entry and stop loss must be valid prices.',
  },
  {
    name: 'equity allocation failure blocks even with a current check and preview',
    input: { slOn: true, unitsMode: 'equity', riskPreview: currentPreview, equityAllocationPercent: '0' },
    check: { stopLoss: '99.00' },
    canCheckOrder: false,
    canSubmitOrder: false,
    blockedReason: 'Equity allocation must be greater than 0 and at most 100%.',
  },
  {
    name: 'units mode ignores the equity allocation field',
    input: { slOn: true, unitsMode: 'units', riskPreview: currentPreview, equityAllocationPercent: '0' },
    check: { stopLoss: '99.00', orderKind: 'market' },
    canCheckOrder: true,
    canSubmitOrder: true,
    blockedReason: undefined,
  },
  {
    name: 'cleared stage alone blocks review and submit with the staging reason',
    input: { stagedOnChart: false },
    canCheckOrder: false,
    canSubmitOrder: false,
    blockedReason: 'Staged order was cleared from the chart — stage it again to send.',
  },
  {
    name: 'take profit inside the tick margin blocks with the MT5 reason',
    input: { tpOn: true, takeProfit: '100.10' },
    canCheckOrder: false,
    canSubmitOrder: false,
    blockedReason: 'take_profit too close: distance 10 pts, required >= 20 pts (20 ticks margin)',
  },
  {
    name: 'ticket volume is trimmed before the check echo comparison',
    input: { orderVolume: ' 0.10 ' },
    canCheckOrder: true,
    canSubmitOrder: true,
    blockedReason: undefined,
  },
  {
    name: 'market orders ignore a leftover limit price',
    input: { limitPrice: '98' },
    canCheckOrder: true,
    canSubmitOrder: true,
    blockedReason: undefined,
  },
];

test('deriveOrderTicket preserves check, submit, and blocked-reason policy', () => {
  const stores = createOrderTicketStores();
  for (const scenario of cases) {
    const input = ticketScenario(scenario.input, scenario.check);
    const result = deriveOrderTicket(input);
    const cachedResult = stores.deriveTicket(input);
    expect(cachedResult).toEqual(result);
    expect(cachedResult.canCheckOrder, scenario.name).toBe(scenario.canCheckOrder);
    expect(cachedResult.canSubmitOrder, scenario.name).toBe(scenario.canSubmitOrder);
    expect(cachedResult.ticketBlockedReason, scenario.name).toBe(scenario.blockedReason);
  }
});

test('ticket-store derivation reuses exact inputs and refreshes gate-critical optional inputs', () => {
  const stores = createOrderTicketStores();
  const initial = stores.deriveTicket(eligibleTicket);

  expect(stores.deriveTicket({ ...eligibleTicket })).toBe(initial);
  expect(initial.canSubmitOrder).toBe(true);

  const closedMarket = stores.deriveTicket({ ...eligibleTicket, marketOpen: false });
  expect(closedMarket).not.toBe(initial);
  expect(closedMarket.canSubmitOrder).toBe(false);
  expect(closedMarket.ticketBlockedReason).toContain('Market is closed');

  const invalidOptionalAllocation: TicketDerivationInput = {
    ...eligibleTicket,
    unitsMode: 'money',
    equityAllocationPercent: '0',
    slOn: false,
    instrument: undefined,
  };
  const allocationFailure = stores.deriveTicket(invalidOptionalAllocation);
  expect(allocationFailure).not.toBe(closedMarket);
  expect(allocationFailure.canCheckOrder).toBe(false);
  expect(allocationFailure.ticketBlockedReason).toBe('Equity allocation must be greater than 0 and at most 100%.');

  const otherProviderStores = createOrderTicketStores();
  expect(otherProviderStores.deriveTicket(eligibleTicket)).not.toBe(initial);
});

test('deriveOrderTicket derives the order-kind label, limit price, and volume validity', () => {
  const stopLimit = deriveOrderTicket(ticketScenario({ orderKind: 'stop_limit', limitPrice: '99' }, null));
  expect(stopLimit.orderKindDisplay).toBe('Stop Limit');

  const marketOrder = deriveOrderTicket(ticketScenario({ limitPrice: '98' }, null));
  expect(marketOrder.orderKindDisplay).toBe('market');
  expect(marketOrder.normalizedLimitPrice).toBeNull();

  const blankVolume = deriveOrderTicket(ticketScenario({ orderVolume: '' }, null));
  expect(blankVolume.effectiveVolume).toBe('');
  expect(blankVolume.volumeIssue).toBeUndefined();
  expect(blankVolume.orderVolumeValid).toBe(false);
});
