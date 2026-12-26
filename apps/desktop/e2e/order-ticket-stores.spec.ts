import { expect, test } from '@playwright/test';
import {
  createOrderTicketStores,
  selectDraftOrderGeometry,
  type OrderTicketBrokerStore,
  type OrderTicketCoordination,
  type OrderTicketDraftStore,
  type OrderTicketEditorStore,
} from '../src/features/order-ticket/draft/orderTicketStores';

type FieldDefault<State extends object> = readonly [field: keyof State, expected: State[keyof State]];

const draftDefaults: readonly FieldDefault<OrderTicketDraftStore>[] = [
  ['draftVersion', 0],
  ['riskSide', ''],
  ['entry', ''],
  ['stopLoss', ''],
  ['takeProfit', ''],
  ['equityAllocationPercent', '100'],
  ['riskAmount', ''],
  ['orderKind', 'market'],
  ['timeInForce', 'gtc'],
  ['limitPrice', ''],
  ['ticketStage', 'edit'],
  ['priceMode', 'absolute'],
  ['priceReference', 'ask'],
  ['priceOffset', '0'],
  ['unitsMode', 'units'],
  ['tpOn', false],
  ['slOn', false],
  ['slUnit', 'ticks'],
  ['tpUnit', 'ticks'],
  ['stagedOnChart', false],
  ['stagedDragging', false],
  ['dragSlMoney', undefined],
  ['stopLossEditing', false],
  ['orderVolume', '1'],
  ['volumeManual', false],
];

const brokerDefaults: readonly FieldDefault<OrderTicketBrokerStore>[] = [
  ['riskPreview', undefined],
  ['riskProjection', undefined],
  ['riskLoading', false],
  ['riskError', undefined],
  ['orderCheck', undefined],
  ['orderCheckLoading', false],
  ['orderCheckError', undefined],
  ['submittingSide', undefined],
  ['submitStatus', undefined],
];

const editorDefaults: readonly FieldDefault<OrderTicketEditorStore>[] = [
  ['exitsOpen', true],
  ['extraSettingsOpen', false],
];

type CoordinationRefCurrent = OrderTicketCoordination[keyof OrderTicketCoordination]['current'];

type CoordinationDefault = readonly [field: keyof OrderTicketCoordination, current: CoordinationRefCurrent];

const coordinationDefaults: readonly CoordinationDefault[] = [
  ['submitSwapPendingRef', false],
  ['stagedPrevPriceRef', undefined],
  ['riskVersion', 0],
  ['pendingRiskRequestRef', undefined],
  ['orderCheckGeneration', 0],
  ['orderCheckPending', undefined],
  ['oneClickAutoSubmitRef', undefined],
  ['unitsAutoMode', 'money'],
  ['riskBrokerVersion', undefined],
  ['riskPreviewDisplayRef', undefined],
];

function expectInitialFields<State extends object>(state: State, defaults: readonly FieldDefault<State>[]): void {
  expect(Object.keys(state).sort(), 'initial field names').toEqual(defaults.map(([field]) => String(field)).sort());
  for (const [field, expected] of defaults) {
    expect(state[field], `initial ${String(field)}`).toBe(expected);
  }
}

test('a new ticket draft starts with the default ticket fields', () => {
  const stores = createOrderTicketStores();

  expectInitialFields(stores.draft.getState(), draftDefaults);
});

test('a new ticket broker store starts empty and not loading', () => {
  const stores = createOrderTicketStores();

  expectInitialFields(stores.broker.getState(), brokerDefaults);
});

test('a new ticket editor opens the exits section and closes the extra settings', () => {
  const stores = createOrderTicketStores();

  expectInitialFields(stores.editor.getState(), editorDefaults);
});

test('a new ticket coordination holds exactly one current value per ref', () => {
  const stores = createOrderTicketStores();

  for (const [field, expectedCurrent] of coordinationDefaults) {
    const ref = stores.coordination[field];
    // A ref without its current key reads like one holding undefined, so the single key is pinned too.
    expect(Object.keys(ref), `${String(field)} keys`).toEqual(['current']);
    expect(ref.current, `${String(field)} current`).toBe(expectedCurrent);
  }
});

test('ticket setters re-export the setters each store owns', () => {
  const stores = createOrderTicketStores();

  expect(Object.keys(stores.setters).sort()).toEqual(['broker', 'draft', 'editor']);
  expect(stores.setters.draft).toBe(stores.draft.setters);
  expect(stores.setters.broker).toBe(stores.broker.setters);
  expect(stores.setters.editor).toBe(stores.editor.setters);
});

test('selectDraftOrderGeometry keeps the geometry slice and drops every other draft field', () => {
  const stores = createOrderTicketStores();
  stores.draft.setField('riskSide', 'sell');
  stores.draft.setField('entry', '1.08500');
  stores.draft.setField('orderKind', 'limit');
  stores.draft.setField('stopLoss', '1.08000');
  stores.draft.setField('takeProfit', '1.09000');
  stores.draft.setField('stagedOnChart', true);
  stores.draft.setField('ticketStage', 'review');

  expect(selectDraftOrderGeometry(stores.draft.getState())).toEqual({
    riskSide: 'sell',
    entry: '1.08500',
    orderKind: 'limit',
    stopLoss: '1.08000',
    takeProfit: '1.09000',
    stagedOnChart: true,
    ticketStage: 'review',
  });
});
