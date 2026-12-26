import { expect, test } from '@playwright/test';
import {
  deriveOrderTicket,
  type TicketDerivationInput,
} from '../src/features/order-ticket/derivation/deriveOrderTicket';
import type { OrderCheckResult } from '../src/shared/bridge/types';
import { ticketScenario } from './helpers/ticketFixtures';

const ORDER_PANEL_NOT_READY = 'Order panel is not ready.';
const TAKE_PROFIT_INVALID = 'Take profit must be a valid price or empty.';

/** One otherwise eligible ticket, varying only the level whose OrderCheck echo is under test. */
type EchoCase = {
  name: string;
  input: Partial<TicketDerivationInput>;
  check: Partial<OrderCheckResult>;
  orderCheckStopLoss: string | null;
  orderCheckTakeProfit: string | null;
  canSubmitOrder: boolean;
  reason: string | undefined;
};

const stopLossEchoCases: EchoCase[] = [
  {
    name: 'a zero stop loss is a price the check must echo',
    input: { slOn: true, stopLoss: '0' },
    check: { stopLoss: null },
    orderCheckStopLoss: '0',
    orderCheckTakeProfit: null,
    canSubmitOrder: false,
    reason: ORDER_PANEL_NOT_READY,
  },
  {
    name: 'a zero stop loss echoed without decimals submits',
    input: { slOn: true, stopLoss: '0' },
    check: { stopLoss: '0.00' },
    orderCheckStopLoss: '0',
    orderCheckTakeProfit: null,
    canSubmitOrder: true,
    reason: undefined,
  },
  {
    name: 'a zero stop loss with an undefined echo stays blocked',
    input: { slOn: true, stopLoss: '0' },
    check: { stopLoss: undefined },
    orderCheckStopLoss: '0',
    orderCheckTakeProfit: null,
    canSubmitOrder: false,
    reason: ORDER_PANEL_NOT_READY,
  },
  {
    name: 'a padded stop loss is trimmed and echoed numerically',
    input: { slOn: true, stopLoss: ' 99 ' },
    check: { stopLoss: '99.00' },
    orderCheckStopLoss: '99',
    orderCheckTakeProfit: null,
    canSubmitOrder: true,
    reason: undefined,
  },
  {
    name: 'a stop loss echo one tick away blocks',
    input: { slOn: true, stopLoss: '99' },
    check: { stopLoss: '98.99' },
    orderCheckStopLoss: '99',
    orderCheckTakeProfit: null,
    canSubmitOrder: false,
    reason: ORDER_PANEL_NOT_READY,
  },
];

const takeProfitEchoCases: EchoCase[] = [
  {
    name: 'a blank take profit stays optional with the toggle on',
    input: { tpOn: true, takeProfit: '' },
    check: { takeProfit: null },
    orderCheckStopLoss: null,
    orderCheckTakeProfit: null,
    canSubmitOrder: true,
    reason: undefined,
  },
  {
    name: 'a whitespace-only take profit is blank',
    input: { tpOn: true, takeProfit: ' ' },
    check: { takeProfit: null },
    orderCheckStopLoss: null,
    orderCheckTakeProfit: null,
    canSubmitOrder: true,
    reason: undefined,
  },
  {
    name: 'a whitespace-only take profit accepts an undefined echo',
    input: { tpOn: true, takeProfit: ' ' },
    check: { takeProfit: undefined },
    orderCheckStopLoss: null,
    orderCheckTakeProfit: null,
    canSubmitOrder: true,
    reason: undefined,
  },
  {
    name: 'a padded take profit is trimmed into a numeric echo',
    input: { tpOn: true, takeProfit: ' 105 ' },
    check: { takeProfit: '105.00' },
    orderCheckStopLoss: null,
    orderCheckTakeProfit: '105',
    canSubmitOrder: true,
    reason: undefined,
  },
  {
    name: 'an unparsable take profit is never echoed and blocks submit',
    input: { tpOn: true, takeProfit: 'oops' },
    check: { takeProfit: null },
    orderCheckStopLoss: null,
    orderCheckTakeProfit: null,
    canSubmitOrder: false,
    reason: TAKE_PROFIT_INVALID,
  },
  {
    name: 'a whitespace-only take profit blocks when the check echoes a price',
    input: { tpOn: true, takeProfit: ' ' },
    check: { takeProfit: '105.00' },
    orderCheckStopLoss: null,
    orderCheckTakeProfit: null,
    canSubmitOrder: false,
    reason: ORDER_PANEL_NOT_READY,
  },
  {
    name: 'a numeric take profit with a blank check echo blocks',
    input: { tpOn: true, takeProfit: '105' },
    check: { takeProfit: null },
    orderCheckStopLoss: null,
    orderCheckTakeProfit: '105',
    canSubmitOrder: false,
    reason: ORDER_PANEL_NOT_READY,
  },
  {
    name: 'a disabled take profit ignores a leftover price',
    input: { tpOn: false, takeProfit: '105' },
    check: { takeProfit: null },
    orderCheckStopLoss: null,
    orderCheckTakeProfit: null,
    canSubmitOrder: true,
    reason: undefined,
  },
  {
    name: 'a take profit echo one tick away blocks',
    input: { tpOn: true, takeProfit: '105' },
    check: { takeProfit: '105.01' },
    orderCheckStopLoss: null,
    orderCheckTakeProfit: '105',
    canSubmitOrder: false,
    reason: ORDER_PANEL_NOT_READY,
  },
];

/** Every row is eligible for review, so only the echoed level under test can block submission. */
function expectEchoRules(scenarios: EchoCase[]): void {
  for (const scenario of scenarios) {
    const derived = deriveOrderTicket(ticketScenario(scenario.input, scenario.check));
    expect(derived.canCheckOrder, scenario.name).toBe(true);
    expect(derived.orderCheckStopLoss, scenario.name).toBe(scenario.orderCheckStopLoss);
    expect(derived.orderCheckTakeProfit, scenario.name).toBe(scenario.orderCheckTakeProfit);
    expect(derived.canSubmitOrder, scenario.name).toBe(scenario.canSubmitOrder);
    expect(derived.ticketBlockedReason, scenario.name).toBe(scenario.reason);
  }
}

test('the stop loss echo must name the enabled stop loss as a number', () => {
  expectEchoRules(stopLossEchoCases);
});

test('an enabled take profit is optional only while its field holds no price', () => {
  expectEchoRules(takeProfitEchoCases);
});
