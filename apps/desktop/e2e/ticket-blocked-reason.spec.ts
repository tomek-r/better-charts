import { expect, test } from '@playwright/test';
import {
  deriveOrderTicket,
  type TicketDerivationInput,
} from '../src/features/order-ticket/derivation/deriveOrderTicket';
import {
  ticketBlockedReason,
  type TicketBlockedReasonConditions,
} from '../src/features/order-ticket/derivation/ticketBlockedReason';
import { SIZING_NEEDS_STOP_MESSAGE } from '../src/features/order-ticket/sizing/unitsModeCopy';
import type { OrderCheckResult } from '../src/shared/bridge/types';
import { ticketScenario } from './helpers/ticketFixtures';

const MARKET_CLOSED = 'Market is closed for this symbol — trading resumes when the session opens.';
const TAKE_PROFIT_TOO_CLOSE = 'take_profit too close: distance 10 pts, required >= 20 pts (20 ticks margin)';
const NO_ACCEPTED_CHECK = 'Run OrderCheck in MT5 — an accepted result for the current draft is required.';
const BRIDGE_DISCONNECTED = 'Bridge not connected.';
const ACCOUNT_UNAVAILABLE = 'Account snapshot unavailable.';
const MARKET_UNAVAILABLE = 'Market session is unavailable — waiting for the bridge heartbeat.';
const NOT_STAGED = 'Staged order was cleared from the chart — stage it again to send.';
const VOLUME_REQUIRED = 'Volume is required.';
const VOLUME_NOT_A_DECIMAL = 'Volume must be a positive decimal.';
const VOLUME_OUT_OF_RANGE = 'Volume must be between 0.01 and 100.';
const ALLOCATION_INVALID = 'Equity allocation must be greater than 0 and at most 100%.';
const LIMIT_PRICE_REQUIRED = 'Stop limit requires limit price — enter the resting limit price on the ticket.';
const VOLUME_CHANGED = 'Volume changed — run OrderCheck in MT5 again.';
const PRICES_INVALID = 'Entry and stop loss must be valid prices.';
const TAKE_PROFIT_INVALID = 'Take profit must be a valid price or empty.';
const PANEL_NOT_READY = 'Order panel is not ready.';

type BlockedReasonCase = {
  name: string;
  input?: Partial<TicketDerivationInput>;
  check?: Partial<OrderCheckResult> | null;
  reason: string | undefined;
};

const cases: BlockedReasonCase[] = [
  { name: 'eligible ticket has no reason', reason: undefined },
  {
    name: 'unknown market session waits for the heartbeat',
    input: { marketOpen: undefined },
    reason: MARKET_UNAVAILABLE,
  },
  {
    name: 'unknown market session still loses to a disconnected bridge',
    input: { marketOpen: undefined, bridgeState: 'disconnected' },
    reason: BRIDGE_DISCONNECTED,
  },
  { name: 'closed market', input: { marketOpen: false }, reason: MARKET_CLOSED },
  { name: 'zero volume', input: { orderVolume: '0' }, reason: VOLUME_NOT_A_DECIMAL },
  { name: 'volume above the maximum', input: { orderVolume: '1000' }, reason: VOLUME_OUT_OF_RANGE },
  { name: 'volume below the minimum', input: { orderVolume: '0.005' }, reason: VOLUME_OUT_OF_RANGE },
  {
    name: 'volume off the step',
    input: { orderVolume: '0.015' },
    reason: 'Volume must respect 0.01 step (min 0.01, max 100)',
  },
  {
    name: 'market-closed reason wins over a volume issue',
    input: { marketOpen: false, orderVolume: '0' },
    reason: MARKET_CLOSED,
  },
  {
    name: 'volume reason wins over a take-profit that is too close',
    input: { orderVolume: '', tpOn: true, takeProfit: '100.10' },
    reason: VOLUME_REQUIRED,
  },
  {
    name: 'take-profit distance reason is printed',
    input: { tpOn: true, takeProfit: '100.10' },
    reason: TAKE_PROFIT_TOO_CLOSE,
  },
  {
    name: 'take-profit distance reason wins over allocation failure',
    input: { tpOn: true, takeProfit: '100.10', unitsMode: 'money', equityAllocationPercent: '0' },
    reason: TAKE_PROFIT_TOO_CLOSE,
  },
  {
    name: 'take-profit distance reason wins over a missing accepted check',
    input: { tpOn: true, takeProfit: '100.10' },
    check: null,
    reason: TAKE_PROFIT_TOO_CLOSE,
  },
  {
    name: 'too-close stop prints an empty reason even when the take profit is also too close',
    input: { slOn: true, stopLoss: '100', tpOn: true, takeProfit: '100.10' },
    reason: '',
  },
  {
    name: 'missing accepted check wins over a changed volume echo',
    check: { draftVersion: 2, volume: '0.1' },
    reason: NO_ACCEPTED_CHECK,
  },
  {
    name: 'required preview wins over a changed volume echo',
    input: { slOn: true, unitsMode: 'money', riskPreview: undefined },
    check: { volume: '0.1', stopLoss: '99.00' },
    reason: '',
  },
  {
    name: 'changed volume echo wins over invalid entry',
    input: { entry: '1e2' },
    check: { volume: '0.1' },
    reason: VOLUME_CHANGED,
  },
  {
    name: 'enabled stop loss without a price',
    input: { slOn: true, stopLoss: '' },
    reason: PRICES_INVALID,
  },
  {
    name: 'invalid take profit',
    input: { tpOn: true, takeProfit: 'oops' },
    reason: TAKE_PROFIT_INVALID,
  },
  { name: 'account echo mismatch is generic', check: { accountLogin: '654321' }, reason: PANEL_NOT_READY },
];

test('ticketBlockedReason keeps its ordered precedence and exact texts', () => {
  for (const scenario of cases) {
    const result = deriveOrderTicket(ticketScenario(scenario.input, scenario.check));
    expect(result.ticketBlockedReason, scenario.name).toBe(scenario.reason);
  }
});

/** Every gate of the chain passes here, so only the values a case overrides can change the reason. */
const allGatesPass: TicketBlockedReasonConditions = {
  canSubmitOrder: false,
  bridgeConnected: true,
  accountAvailable: true,
  marketOpen: true,
  stagedOnChart: true,
  orderVolumeValid: true,
  effectiveVolume: '0.10',
  volumeIssue: undefined,
  stopDistanceReason: undefined,
  allocationIssue: undefined,
  sizingAllowed: true,
  limitPriceValid: true,
  acceptedCurrentCheck: true,
  previewRequired: false,
  previewCurrentForSubmit: true,
  orderCheckVolumeMatches: true,
  orderCheckEntry: '100.00',
  slOn: true,
  orderCheckStopLoss: '99.00',
  takeProfitInputValid: true,
};

type GateCase = {
  name: string;
  override: Partial<TicketBlockedReasonConditions>;
  expected: string | undefined;
};

const gateCases: GateCase[] = [
  { name: 'all gates pass but the submit gate', override: {}, expected: PANEL_NOT_READY },
  {
    name: 'accepted submit gate wins over every failing condition',
    override: { canSubmitOrder: true, bridgeConnected: false, accountAvailable: false, marketOpen: false },
    expected: undefined,
  },
  { name: 'disconnected bridge', override: { bridgeConnected: false }, expected: BRIDGE_DISCONNECTED },
  {
    name: 'disconnected bridge wins over a missing account snapshot',
    override: { bridgeConnected: false, accountAvailable: false },
    expected: BRIDGE_DISCONNECTED,
  },
  { name: 'missing account snapshot', override: { accountAvailable: false }, expected: ACCOUNT_UNAVAILABLE },
  {
    name: 'missing account snapshot wins over a closed market',
    override: { accountAvailable: false, marketOpen: false },
    expected: ACCOUNT_UNAVAILABLE,
  },
  { name: 'closed market', override: { marketOpen: false }, expected: MARKET_CLOSED },
  { name: 'unknown market session', override: { marketOpen: undefined }, expected: MARKET_UNAVAILABLE },
  {
    name: 'closed market wins over an unstaged order',
    override: { marketOpen: false, stagedOnChart: false },
    expected: MARKET_CLOSED,
  },
  { name: 'unstaged order', override: { stagedOnChart: false }, expected: NOT_STAGED },
  {
    name: 'blank volume needs a volume',
    override: { orderVolumeValid: false, effectiveVolume: '', volumeIssue: undefined },
    expected: VOLUME_REQUIRED,
  },
  {
    name: 'blank volume ignores the volume issue',
    override: { orderVolumeValid: false, effectiveVolume: '', volumeIssue: VOLUME_OUT_OF_RANGE },
    expected: VOLUME_REQUIRED,
  },
  {
    name: 'invalid volume without an issue falls back to the decimal wording',
    override: { orderVolumeValid: false, effectiveVolume: '0', volumeIssue: undefined },
    expected: VOLUME_NOT_A_DECIMAL,
  },
  {
    name: 'invalid volume prints its issue',
    override: { orderVolumeValid: false, effectiveVolume: '0', volumeIssue: VOLUME_OUT_OF_RANGE },
    expected: VOLUME_OUT_OF_RANGE,
  },
  {
    name: 'empty volume issue is kept verbatim',
    override: { orderVolumeValid: false, effectiveVolume: '0', volumeIssue: '' },
    expected: '',
  },
  {
    name: 'volume gate wins over a too-close stop',
    override: { orderVolumeValid: false, effectiveVolume: '0', volumeIssue: undefined, stopDistanceReason: '' },
    expected: VOLUME_NOT_A_DECIMAL,
  },
  {
    name: 'valid volume ignores a leftover volume issue',
    override: { orderVolumeValid: true, volumeIssue: VOLUME_OUT_OF_RANGE },
    expected: PANEL_NOT_READY,
  },
  { name: 'too-close stop prints an empty reason', override: { stopDistanceReason: '' }, expected: '' },
  {
    name: 'stop distance reason is printed',
    override: { stopDistanceReason: TAKE_PROFIT_TOO_CLOSE },
    expected: TAKE_PROFIT_TOO_CLOSE,
  },
  {
    name: 'stop distance reason wins over an allocation issue',
    override: { stopDistanceReason: TAKE_PROFIT_TOO_CLOSE, allocationIssue: ALLOCATION_INVALID },
    expected: TAKE_PROFIT_TOO_CLOSE,
  },
  {
    name: 'allocation issue is printed',
    override: { allocationIssue: ALLOCATION_INVALID },
    expected: ALLOCATION_INVALID,
  },
  { name: 'empty allocation issue is ignored', override: { allocationIssue: '' }, expected: PANEL_NOT_READY },
  {
    name: 'allocation issue wins over a missing stop distance mode',
    override: { allocationIssue: ALLOCATION_INVALID, sizingAllowed: false },
    expected: ALLOCATION_INVALID,
  },
  { name: 'risk sizing without a stop', override: { sizingAllowed: false }, expected: SIZING_NEEDS_STOP_MESSAGE },
  {
    name: 'risk sizing wins over an invalid limit price',
    override: { sizingAllowed: false, limitPriceValid: false },
    expected: SIZING_NEEDS_STOP_MESSAGE,
  },
  { name: 'invalid limit price', override: { limitPriceValid: false }, expected: LIMIT_PRICE_REQUIRED },
  {
    name: 'invalid limit price wins over a missing accepted check',
    override: { limitPriceValid: false, acceptedCurrentCheck: false },
    expected: LIMIT_PRICE_REQUIRED,
  },
  { name: 'missing accepted check', override: { acceptedCurrentCheck: false }, expected: NO_ACCEPTED_CHECK },
  {
    name: 'missing accepted check wins over a changed volume echo',
    override: { acceptedCurrentCheck: false, orderCheckVolumeMatches: false },
    expected: NO_ACCEPTED_CHECK,
  },
  {
    name: 'required preview still loading',
    override: { previewRequired: true, previewCurrentForSubmit: false },
    expected: '',
  },
  {
    name: 'stale preview wins over a changed volume echo',
    override: { previewRequired: true, previewCurrentForSubmit: false, orderCheckVolumeMatches: false },
    expected: '',
  },
  {
    name: 'preview not required ignores a stale preview',
    override: { previewRequired: false, previewCurrentForSubmit: false },
    expected: PANEL_NOT_READY,
  },
  {
    name: 'required preview current for submit',
    override: { previewRequired: true, previewCurrentForSubmit: true },
    expected: PANEL_NOT_READY,
  },
  { name: 'changed volume echo', override: { orderCheckVolumeMatches: false }, expected: VOLUME_CHANGED },
  { name: 'missing entry price', override: { orderCheckEntry: null }, expected: PRICES_INVALID },
  { name: 'empty entry price', override: { orderCheckEntry: '' }, expected: PRICES_INVALID },
  {
    name: 'enabled stop loss without an echo price',
    override: { slOn: true, orderCheckStopLoss: null },
    expected: PRICES_INVALID,
  },
  {
    name: 'enabled stop loss with an empty echo price',
    override: { slOn: true, orderCheckStopLoss: '' },
    expected: PRICES_INVALID,
  },
  {
    name: 'disabled stop loss ignores a missing echo price',
    override: { slOn: false, orderCheckStopLoss: null },
    expected: PANEL_NOT_READY,
  },
  {
    name: 'invalid prices win over an invalid take profit',
    override: { orderCheckEntry: null, takeProfitInputValid: false },
    expected: PRICES_INVALID,
  },
  { name: 'invalid take profit', override: { takeProfitInputValid: false }, expected: TAKE_PROFIT_INVALID },
];

test('ticketBlockedReason answers every gate on its own, with its exact wording', () => {
  for (const gateCase of gateCases) {
    const conditions: TicketBlockedReasonConditions = { ...allGatesPass, ...gateCase.override };
    expect(ticketBlockedReason(conditions), gateCase.name).toBe(gateCase.expected);
  }
});
