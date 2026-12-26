import { expect, test } from '@playwright/test';

import type { TicketDerivationInput } from '../src/features/order-ticket/derivation/deriveOrderTicket';
import type {
  TicketDerivationBroker,
  TicketDerivationContext,
  TicketDerivationDraft,
} from '../src/features/order-ticket/derivation/ticketDerivation';
import {
  buildTicketDerivationInput,
  createTicketDerivationCache,
  selectTicketDerivationBroker,
  selectTicketDerivationDraft,
} from '../src/features/order-ticket/derivation/ticketDerivation';
import type {
  OrderTicketBrokerStore,
  OrderTicketDraftStore,
} from '../src/features/order-ticket/draft/orderTicketStores';
import type { BrokerSymbol, OrderCheckResult, QuoteSnapshot, RiskPreview } from '../src/shared/bridge/types';

type KeyChangeCase = {
  name: string;
  changed: TicketDerivationInput;
};

const instrumentSnapshot: BrokerSymbol = {
  symbol: 'EURCHF',
  description: 'Euro vs Swiss Franc',
  digits: 5,
  tickSize: '0.00001',
  pointSize: '0.00001',
  contractSize: '100000',
  volumeMin: '0.01',
  volumeMax: '100.00',
  volumeStep: '0.01',
  stopsLevel: 0,
  freezeLevel: 0,
  fillingMode: 1,
  orderMode: 15,
  expirationMode: 1,
  tradeExecution: 2,
  tradeMode: 4,
};

const quoteSnapshot: QuoteSnapshot = {
  symbol: 'EURCHF',
  timeMs: 1700000000000,
  bid: '0.96125',
  ask: '0.96135',
  last: '0.96130',
  volume: 42,
  volumeReal: '1.25',
  flags: 6,
};

const orderCheckResult: OrderCheckResult = {
  draftVersion: 7,
  draftId: 'chk-7',
  accountLogin: '1001',
  brokerServer: 'Broker-Demo',
  symbol: 'EURCHF',
  side: 'buy',
  orderKind: 'limit',
  volume: '0.25',
  requestedEntry: '0.96130',
  checkPrice: '0.96100',
  stopLoss: '0.95800',
  takeProfit: '0.96800',
  timeInForce: 'day',
  limitPrice: '0.96100',
  checkPassed: true,
  retcode: 0,
  lastError: 0,
  balance: '10000.00',
  equity: '10000.00',
  profit: '0.00',
  margin: '0.00',
  freeMargin: '10000.00',
  marginLevel: '0.00',
  comment: 'Done',
  checkedAtMs: 1700000000000,
};

const riskPreviewSnapshot: RiskPreview = {
  symbol: 'EURCHF',
  side: 'buy',
  draftVersion: 7,
  entry: '0.96130',
  stopLoss: '0.95800',
  takeProfit: '0.96800',
  riskBudget: '100.00',
  volume: '0.25',
  estimatedRisk: '68.75',
  estimatedReward: '137.50',
  estimatedMargin: '240.25',
  rr: '2.00',
  currency: 'CHF',
  quotedAtMs: 1700000000100,
};

const accountFields: TicketDerivationContext['account'] = {
  accountLogin: '1001',
  brokerServer: 'Broker-Demo',
};

const derivationContext: TicketDerivationContext = {
  symbol: 'EURCHF',
  bridgeState: 'connected',
  account: accountFields,
  instrument: instrumentSnapshot,
  quote: quoteSnapshot,
  marketOpen: true,
};

const draftStore: OrderTicketDraftStore = {
  draftVersion: 7,
  riskSide: 'buy',
  entry: '0.96130',
  stopLoss: '0.95800',
  takeProfit: '0.96800',
  equityAllocationPercent: '2.5',
  riskAmount: '100.00',
  orderKind: 'limit',
  timeInForce: 'day',
  limitPrice: '0.96100',
  ticketStage: 'review',
  priceMode: 'offset',
  priceReference: 'bid',
  priceOffset: '12',
  unitsMode: 'money',
  tpOn: true,
  slOn: true,
  slUnit: 'price',
  tpUnit: 'price',
  stagedOnChart: true,
  stagedDragging: true,
  dragSlMoney: '35.00',
  stopLossEditing: true,
  orderVolume: '0.25',
  volumeManual: false,
};

const brokerStore: OrderTicketBrokerStore = {
  riskPreview: riskPreviewSnapshot,
  riskProjection: { ...riskPreviewSnapshot, side: 'sell' },
  riskLoading: true,
  riskError: 'preview rejected',
  orderCheck: orderCheckResult,
  orderCheckLoading: true,
  orderCheckError: 'check rejected',
  submittingSide: 'sell',
  submitStatus: { kind: 'error', text: 'dispatch rejected' },
};

const expectedDraftSelection: TicketDerivationDraft = {
  stagedOnChart: true,
  riskSide: 'buy',
  entry: '0.96130',
  stopLoss: '0.95800',
  takeProfit: '0.96800',
  slOn: true,
  tpOn: true,
  orderKind: 'limit',
  limitPrice: '0.96100',
  timeInForce: 'day',
  unitsMode: 'money',
  equityAllocationPercent: '2.5',
  orderVolume: '0.25',
  draftVersion: 7,
};

const expectedBrokerSelection: TicketDerivationBroker = {
  orderCheck: orderCheckResult,
  riskPreview: riskPreviewSnapshot,
  riskLoading: true,
};

const ticketInput: TicketDerivationInput = buildTicketDerivationInput(derivationContext, draftStore, brokerStore);

const keyChangeCases: KeyChangeCase[] = [
  { name: 'symbol', changed: { ...ticketInput, symbol: 'GBPCHF' } },
  { name: 'bridgeState', changed: { ...ticketInput, bridgeState: 'connecting' } },
  { name: 'account', changed: { ...ticketInput, account: { accountLogin: '2002' } } },
  { name: 'stagedOnChart', changed: { ...ticketInput, stagedOnChart: false } },
  { name: 'riskSide', changed: { ...ticketInput, riskSide: 'sell' } },
  { name: 'entry', changed: { ...ticketInput, entry: '0.96230' } },
  { name: 'stopLoss', changed: { ...ticketInput, stopLoss: '0.95700' } },
  { name: 'takeProfit', changed: { ...ticketInput, takeProfit: '0.96900' } },
  { name: 'slOn', changed: { ...ticketInput, slOn: false } },
  { name: 'tpOn', changed: { ...ticketInput, tpOn: false } },
  { name: 'orderKind', changed: { ...ticketInput, orderKind: 'stop_limit' } },
  { name: 'limitPrice', changed: { ...ticketInput, limitPrice: '0.96050' } },
  { name: 'timeInForce', changed: { ...ticketInput, timeInForce: 'ioc' } },
  { name: 'unitsMode', changed: { ...ticketInput, unitsMode: 'units' } },
  { name: 'equityAllocationPercent', changed: { ...ticketInput, equityAllocationPercent: '3.5' } },
  { name: 'orderVolume', changed: { ...ticketInput, orderVolume: '0.50' } },
  { name: 'orderCheck', changed: { ...ticketInput, orderCheck: { ...orderCheckResult, volume: '0.50' } } },
  { name: 'riskPreview', changed: { ...ticketInput, riskPreview: { ...riskPreviewSnapshot, volume: '0.50' } } },
  { name: 'draftVersion', changed: { ...ticketInput, draftVersion: 8 } },
  { name: 'riskLoading', changed: { ...ticketInput, riskLoading: false } },
  { name: 'instrument', changed: { ...ticketInput, instrument: { ...instrumentSnapshot, digits: 3 } } },
  { name: 'quote', changed: { ...ticketInput, quote: { ...quoteSnapshot, bid: '0.96120' } } },
  { name: 'marketOpen', changed: { ...ticketInput, marketOpen: false } },
];

test('selectTicketDerivationDraft picks exactly the draft fields the derivation reads', () => {
  expect(selectTicketDerivationDraft(draftStore)).toEqual(expectedDraftSelection);
});

test('selectTicketDerivationBroker picks exactly the broker fields the derivation reads', () => {
  expect(selectTicketDerivationBroker(brokerStore)).toEqual(expectedBrokerSelection);
});

test('buildTicketDerivationInput forwards the context, draft and broker derivation fields', () => {
  expect(buildTicketDerivationInput(derivationContext, draftStore, brokerStore)).toEqual({
    symbol: 'EURCHF',
    bridgeState: 'connected',
    account: accountFields,
    ...expectedDraftSelection,
    ...expectedBrokerSelection,
    instrument: instrumentSnapshot,
    quote: quoteSnapshot,
    marketOpen: true,
  });
});

test('buildTicketDerivationInput keeps missing context values undefined', () => {
  const builtInput = buildTicketDerivationInput(
    {
      ...derivationContext,
      symbol: undefined,
      account: undefined,
      instrument: undefined,
      quote: undefined,
      marketOpen: undefined,
    },
    draftStore,
    brokerStore,
  );

  expect(builtInput.symbol).toBeUndefined();
  expect(builtInput.account).toBeUndefined();
  expect(builtInput.instrument).toBeUndefined();
  expect(builtInput.quote).toBeUndefined();
  expect(builtInput.marketOpen).toBeUndefined();
});

test('cache derives the ticket for its first input', () => {
  const deriveTicket = createTicketDerivationCache();
  const derivation = deriveTicket(ticketInput);

  expect(derivation.effectiveVolume).toBe('0.25');
  expect(derivation.orderKindDisplay).toBe('limit');
  expect(derivation.previewRequired).toBe(true);
  expect(derivation.sizingAllowed).toBe(true);
});

test('cache returns the identical derivation while every input field value is unchanged', () => {
  const deriveTicket = createTicketDerivationCache();
  const firstDerivation = deriveTicket(ticketInput);

  expect(deriveTicket({ ...ticketInput })).toBe(firstDerivation);
});

test('cache derives again when one input field value changes', () => {
  const deriveTicket = createTicketDerivationCache();
  const firstDerivation = deriveTicket(ticketInput);
  const changedDerivation = deriveTicket({
    ...ticketInput,
    orderKind: 'market',
    orderVolume: '0.75',
    slOn: false,
    unitsMode: 'units',
  });

  expect(changedDerivation).not.toBe(firstDerivation);
  expect(changedDerivation.effectiveVolume).toBe('0.75');
  expect(changedDerivation.orderKindDisplay).toBe('market');
  expect(changedDerivation.previewRequired).toBe(false);
  expect(changedDerivation.sizingAllowed).toBe(true);
});

test('cache compares nested input values by reference, so a fresh equal object derives again', () => {
  const deriveTicket = createTicketDerivationCache();
  const firstDerivation = deriveTicket(ticketInput);
  const refreshedInput = { ...ticketInput, account: { accountLogin: '1001', brokerServer: 'Broker-Demo' } };
  const refreshedDerivation = deriveTicket(refreshedInput);

  expect(refreshedDerivation).not.toBe(firstDerivation);
});

test('cache derives again for a change of any input field', () => {
  for (const keyCase of keyChangeCases) {
    const deriveTicket = createTicketDerivationCache();
    const firstDerivation = deriveTicket(ticketInput);

    expect(deriveTicket(keyCase.changed), keyCase.name).not.toBe(firstDerivation);
  }
});
