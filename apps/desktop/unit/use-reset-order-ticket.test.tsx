// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import type { PositionDrag } from '../src/features/chart/engine/trading/positionOverlayTypes';
import type { StagedOrderLevels } from '../src/features/chart/engine/trading/stagedOrderOverlay';
import { createChartWorkspace, type ChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import { useOrderTicketStores } from '../src/features/order-ticket/draft/orderTicketContext';
import type {
  OrderTicketCoordination,
  OrderTicketDraftStore,
  OrderTicketStores,
} from '../src/features/order-ticket/draft/orderTicketStores';
import {
  clearChartAccountLeftovers,
  useResetOrderTicket,
} from '../src/features/order-ticket/lifecycle/useResetOrderTicket';
import type { PendingModification } from '../src/shared/bridge/types';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { createTicketTree } from './helpers/ticketTree';
import { filledDraftOf, orderCheckOf, riskPreviewOf } from './helpers/tradingData';

/** The staged Buy limit the previous symbol left on the chart widget. */
const STAGED_ORDER: StagedOrderLevels = {
  side: 'buy',
  entry: 1.085,
  stopLoss: 1.08,
  takeProfit: 1.09,
  volume: '0.5',
  orderKindLabel: 'Limit',
};

/** The stop-loss drag the chart overlay held in flight. */
const LIVE_DRAG: PositionDrag = { kind: 'sl', id: '1001', price: 1.084, money: '-$10.00' };

/** The modification the chart still awaited from the previous account. */
const AWAITED_MODIFICATION: PendingModification = {
  kind: 'positionModify',
  summary: 'position 1001 stop loss → 1.0840',
  targetId: '1001',
  stopLoss: '1.0840',
};

/** The sizing preview the previous account's draft showed. */
const RISK_PREVIEW = riskPreviewOf();

/** The accepted OrderCheck the previous account's review showed. */
const ACCEPTED_CHECK = orderCheckOf({ accountLogin: '50123456', brokerServer: 'Broker-Demo' });

/**
 * The draft the reset leaves: the ticket's own actions return every field they own to the defaults a new
 * ticket starts with, while the reset's own two fields drop the drag, and what neither owns stays put.
 */
const DRAFT_AFTER_RESET: OrderTicketDraftStore = filledDraftOf({
  // The reset keeps these three as the ticket had them: the draft version, the equity share and stop-loss editing.
  draftVersion: 2,
  equityAllocationPercent: '25',
  stopLossEditing: true,
  riskSide: '',
  entry: '',
  stopLoss: '',
  takeProfit: '',
  riskAmount: '',
  orderKind: 'market',
  timeInForce: 'gtc',
  limitPrice: '',
  ticketStage: 'edit',
  priceMode: 'absolute',
  priceReference: 'ask',
  priceOffset: '0',
  unitsMode: 'units',
  tpOn: false,
  slOn: false,
  slUnit: 'ticks',
  tpUnit: 'ticks',
  stagedOnChart: false,
  stagedDragging: false,
  dragSlMoney: undefined,
  orderVolume: '1',
  volumeManual: false,
});

/** The broker store after the reset: no preview, no check, nothing loading and nothing submitting. */
const BROKER_AFTER_RESET = {
  riskPreview: undefined,
  riskProjection: undefined,
  riskLoading: false,
  riskError: undefined,
  orderCheck: undefined,
  orderCheckLoading: false,
  orderCheckError: undefined,
  submittingSide: undefined,
  submitStatus: undefined,
};

/** The editor sections the user had open; a reset drops the order, not the panel, so they stay. */
const EDITOR_SECTIONS = { exitsOpen: false, extraSettingsOpen: true };

type CoordinationExpectation = readonly [field: keyof OrderTicketCoordination, expected: unknown];

/** The refs the reset clears so no late reply of the old account or symbol can land. */
const COORDINATION_AFTER_RESET: readonly CoordinationExpectation[] = [
  ['orderCheckGeneration', 4],
  ['orderCheckPending', undefined],
  ['pendingRiskRequestRef', undefined],
  ['riskBrokerVersion', undefined],
  ['riskPreviewDisplayRef', undefined],
  ['submitSwapPendingRef', false],
  ['stagedPrevPriceRef', undefined],
];

/** The refs the reset leaves untouched: they name no reply of the account or symbol left behind. */
const COORDINATION_UNTOUCHED: readonly CoordinationExpectation[] = [
  ['riskVersion', 7],
  ['oneClickAutoSubmitRef', { generation: 4, side: 'buy' }],
  ['unitsAutoMode', 'equity'],
];

interface ResetRig {
  /** The ticket stores the mounted provider created. */
  readonly stores: OrderTicketStores;
  /** The chart workspace whose resources the reset clears. */
  readonly workspace: ChartWorkspace;
  /** How many times the reset asked the chart to repaint its overlays. */
  readonly repaints: { count: number };
  /** The reset callback of the render that committed last. */
  resetOrderTicket(): () => void;
  /** Runs the reset the committed render holds. */
  runReset(): void;
  /** Re-renders the hook under test, so a case can watch the callback's identity. */
  rerender(revision: number): void;
}

/** The host each case runs against; a reset must never talk to it. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost();
});

afterEach(() => {
  cleanup();
  host.restore();
});

/** A chart controller whose one recorded work is the overlay repaint the reset asks for. */
function countingChart(repaints: { count: number }): ChartController {
  return {
    refreshOverlays: () => {
      repaints.count += 1;
    },
  } as unknown as ChartController;
}

/** Mounts the reset inside the ticket the app mounts it in, on a chart workspace of its own. */
function renderResetRig(): ResetRig {
  const tree = createTicketTree();
  const repaints = { count: 0 };
  tree.workspace.chart.current = countingChart(repaints);
  const hook = renderHook(
    ({ revision }: { revision: number }) => ({
      revision,
      stores: useOrderTicketStores(),
      resetOrderTicket: useResetOrderTicket(),
    }),
    { wrapper: tree.Providers, initialProps: { revision: 0 } },
  );
  return {
    stores: hook.result.current.stores,
    workspace: tree.workspace,
    repaints,
    resetOrderTicket: () => hook.result.current.resetOrderTicket,
    runReset: () => hook.result.current.resetOrderTicket(),
    rerender: (revision) => hook.rerender({ revision }),
  };
}

/** Leaves the mounted ticket as the previous symbol or account did: staged, checked and dragged. */
function stageCheckedTicket(rig: ResetRig): void {
  const { stores, workspace } = rig;
  act(() => {
    stores.draft.setState(filledDraftOf());
    stores.broker.setState({
      riskPreview: RISK_PREVIEW,
      riskProjection: RISK_PREVIEW,
      riskLoading: true,
      riskError: 'Risk preview failed.',
      orderCheck: ACCEPTED_CHECK,
      orderCheckLoading: true,
      orderCheckError: 'OrderCheck failed.',
      submittingSide: 'buy',
      submitStatus: { kind: 'error', text: 'Order not sent.' },
    });
    stores.editor.setState(EDITOR_SECTIONS);
    stores.coordination.orderCheckGeneration.current = 3;
    stores.coordination.orderCheckPending.current = {
      generation: 3,
      draftVersion: 2,
      symbol: 'EURUSD',
      accountLogin: '50123456',
      brokerServer: 'Broker-Demo',
    };
    stores.coordination.pendingRiskRequestRef.current = () => Promise.resolve(undefined);
    stores.coordination.riskBrokerVersion.current = 2;
    stores.coordination.riskPreviewDisplayRef.current = RISK_PREVIEW;
    stores.coordination.submitSwapPendingRef.current = true;
    stores.coordination.stagedPrevPriceRef.current = 1.085;
    stores.coordination.riskVersion.current = 7;
    stores.coordination.oneClickAutoSubmitRef.current = { generation: 4, side: 'buy' };
    stores.coordination.unitsAutoMode.current = 'equity';
    workspace.stagedOrderState.current.order = STAGED_ORDER;
    workspace.stagedOrderState.current.currentPrice = 1.086;
    workspace.stagedOrderState.current.barCloseAt = 1_700_000_300_000;
    workspace.positionOverlayState.current.drag = LIVE_DRAG;
    workspace.setPendingModification(AWAITED_MODIFICATION);
  });
}

/** The staged ticket of a switch, reset the way both the symbol and the account switch reset it. */
function resetStagedTicket(): ResetRig {
  const rig = renderResetRig();
  stageCheckedTicket(rig);
  act(() => {
    rig.runReset();
  });
  return rig;
}

function expectCoordination(stores: OrderTicketStores, expectations: readonly CoordinationExpectation[]): void {
  for (const [field, expected] of expectations) {
    expect(stores.coordination[field].current, field).toEqual(expected);
  }
}

/** One chart whose account leftovers a switch drops: with a controller on it, and with none. */
const LEFTOVER_CASES: readonly { name: string; chartOpen: boolean; repaints: number }[] = [
  { name: 'an open chart', chartOpen: true, repaints: 1 },
  { name: 'a chart with no controller', chartOpen: false, repaints: 0 },
];

test('the reset clears the previous account broker state and invalidates its in-flight replies', () => {
  const { stores } = resetStagedTicket();

  expect(stores.broker.getState()).toStrictEqual(BROKER_AFTER_RESET);
  expectCoordination(stores, COORDINATION_AFTER_RESET);
  expectCoordination(stores, COORDINATION_UNTOUCHED);
});

test('the reset returns the ticket draft to its defaults and keeps the fields it does not own', () => {
  const { stores } = resetStagedTicket();

  expect(stores.draft.getState()).toStrictEqual(DRAFT_AFTER_RESET);
  expect(stores.editor.getState()).toStrictEqual(EDITOR_SECTIONS);
});

test('the reset drops the staged widget, the pending modification and the live drag, repainting for each', () => {
  const { workspace, repaints } = resetStagedTicket();
  const staged = workspace.stagedOrderState.current;

  expect(staged.order).toBeNull();
  expect(staged.currentPrice).toBeUndefined();
  expect(staged.barCloseAt).toBeUndefined();
  expect(workspace.positionOverlayState.current.drag).toBeNull();
  expect(workspace.fieldStore.getState().pendingModification).toBeUndefined();
  // One repaint drops the staged widget, the other the account's modification and its drag.
  expect(repaints.count).toBe(2);
});

test('the reset keeps its identity across renders and asks nothing of the host', () => {
  const rig = renderResetRig();
  stageCheckedTicket(rig);
  const firstReset = rig.resetOrderTicket();

  rig.rerender(1);
  expect(rig.resetOrderTicket()).toBe(firstReset);

  act(() => {
    rig.runReset();
  });
  expect(host.calls).toEqual([]);
});

test('a second reset invalidates the replies that arrive after the first', () => {
  const rig = resetStagedTicket();

  act(() => {
    rig.runReset();
  });

  expect(rig.stores.coordination.orderCheckGeneration.current).toBe(5);
  // The widget was already dropped, so only the chart's own leftovers repaint again.
  expect(rig.repaints.count).toBe(3);
});

for (const leftover of LEFTOVER_CASES) {
  test(`clearing the account leftovers of ${leftover.name} drops the modification and the drag`, () => {
    const workspace = createChartWorkspace();
    const repaints = { count: 0 };
    if (leftover.chartOpen) {
      workspace.chart.current = countingChart(repaints);
    }
    workspace.positionOverlayState.current.drag = LIVE_DRAG;
    workspace.setPendingModification(AWAITED_MODIFICATION);

    clearChartAccountLeftovers(workspace);

    expect(workspace.fieldStore.getState().pendingModification).toBeUndefined();
    expect(workspace.positionOverlayState.current.drag).toBeNull();
    expect(repaints.count).toBe(leftover.repaints);
  });
}
