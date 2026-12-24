import type { RefObject, SetStateAction } from 'react';
import type { ChartController } from '../engine/surface/chartController';
import { DEFAULT_CHART_TOOL_ID, type ChartToolId } from '../../tools/registry';
import { createInlineTextEditStore } from '../../tools/drawingToolbar/inlineTextEditStore';
import type { Mt5DataAdapter } from '../engine/bars/mt5DataAdapter';
import type { ChartPointerPosition } from '../engine/legend/pointerPosition';
import type { ShownRange } from '../engine/viewport/syncedView';
import type { StagedOrderState } from '../engine/trading/stagedOrderOverlay';
import type { PositionOverlayState } from '../engine/trading/positionOverlayTypes';
import { DEFAULT_TRADING_DISPLAY_OPTIONS } from '../engine/trading/tradingDisplayOptions';
import type { PartialCloseChipPort } from '../engine/trading/partialCloseChipPort';
import type { PriceLinesState } from '../engine/quotes/priceLinesOverlay';
import type { PendingModification } from '../../../shared/bridge/types';
import { createChartBridge } from '../../bridge/chartBridge';
import { createFieldStore, type FieldStore } from '../../../shared/store/fieldStore';
import {
  createChartModificationDrafts,
  type ChartModificationDrafts,
  type DragModifyGate,
} from './chartModificationDrafts';

/** The fresh close, reverse and cancel requests the custom overlay's chips carry. */
type CloseActions = {
  close: (positionId: string) => void;
  reverse: (positionId: string) => void;
  cancel: (orderId: string) => void;
};

/** What one chart's workspace store holds: its active tool, its pending draft and its trading sync tick. */
export interface ChartWorkspaceFields {
  activeChartToolId: ChartToolId;
  /** Declared although it starts absent: the field store builds a setter only for a key it is given. */
  pendingModification: PendingModification | undefined;
  tradingSyncTick: number;
}

/**
 * Everything one chart owns, created outside React, so the same workspace can be handed to the chart's pane
 * and, while the chart is the active one, to the header and the order ticket as well.
 */
export type ChartWorkspace = ChartModificationDrafts & {
  stagedOrderState: RefObject<StagedOrderState>;
  positionOverlayState: RefObject<PositionOverlayState>;
  priceLinesState: RefObject<PriceLinesState>;
  dragModifyRef: RefObject<DragModifyGate | undefined>;
  closeActionsRef: RefObject<CloseActions | undefined>;
  partialCloseChipPortRef: RefObject<PartialCloseChipPort | undefined>;
  instrumentDigitsRef: RefObject<number | undefined>;
  stagedActiveRef: RefObject<boolean>;
  chartHost: RefObject<HTMLDivElement | null>;
  chart: RefObject<ChartController | null>;
  /** Who listens to this chart's own pointer, told every position it moves to. */
  pointerMovedRef: RefObject<((position: ChartPointerPosition | null) => void) | undefined>;
  /** Who listens to a moment the user picks on this chart, told each one. */
  momentPickedRef: RefObject<((timeSeconds: number) => void) | undefined>;
  /** Who listens to the range this chart shows, told every new one. */
  rangeShownRef: RefObject<((range: ShownRange) => void) | undefined>;
  adapterRef: RefObject<Mt5DataAdapter | null>;
  chartBridge: ReturnType<typeof createChartBridge>;
  fieldStore: FieldStore<ChartWorkspaceFields>;
  /** One inline text editor store per chart, shared by every scope that shows it. */
  inlineTextEditStore: ReturnType<typeof createInlineTextEditStore>;
  selectChartTool: (action: SetStateAction<ChartToolId>) => void;
  setPendingModification: (action: SetStateAction<PendingModification | undefined>) => void;
};

/** Creates one chart's workspace: its refs, its bridge, its store and the flows that write drafts into it. */
export function createChartWorkspace(chartId?: string): ChartWorkspace {
  // Shared (never re-created) state for the staged-order widget overlay: the
  // renderer writes hit geometry every frame; the order ticket draft writes the
  // ticket values; the host pointer handlers read both. See
  // features/chart/engine/trading/stagedOrderOverlay.ts for the mechanism contract.
  const stagedOrderState: RefObject<StagedOrderState> = { current: { order: null, digits: 2, hit: {} } };
  // Shared (never re-created) state for OUR position/order overlay: the painter
  // writes hit geometry every frame; the sync effect writes the portfolio
  // lines; the host pointer handlers read both — see features/chart/engine/trading/positionOverlay.ts.
  const positionOverlayState: RefObject<PositionOverlayState> = {
    current: {
      positions: [],
      orders: [],
      displayOptions: DEFAULT_TRADING_DISPLAY_OPTIONS,
      hoveredGroupId: null,
      digits: 2,
      drag: null,
      hit: {},
    },
  };
  // Live bid/ask price lines overlay state — the quote effect writes the
  // prices, the painter writes hit geometry (see features/chart/engine/quotes/priceLinesOverlay.ts).
  const priceLinesState: RefObject<PriceLinesState> = { current: { digits: 2, hit: {} } };
  // The overlay SL/TP drag handlers bind once at mount; they read the latest
  // dispatch gate and auto-dispatch path through this ref.
  const dragModifyRef: RefObject<DragModifyGate | undefined> = { current: undefined };
  // Fresh ✕/⇄ dispatchers for the custom overlay's close, reverse and cancel
  // chips: the capture handlers mount once, but requestClosePosition/
  // requestCancelOrder close over account/closingTarget state — same ref
  // pattern as dragModifyRef.
  const closeActionsRef: RefObject<CloseActions | undefined> = { current: undefined };
  // The DOM host of the partial-close menu registers itself here so the painted
  // ▾ chip (engine) can open it without importing React.
  const partialCloseChipPortRef: RefObject<PartialCloseChipPort | undefined> = { current: undefined };
  // Instrument digits for price normalization inside []-dep chart handlers.
  const instrumentDigitsRef: RefObject<number | undefined> = { current: undefined };
  // Fresh staged flag for the []-dep Escape handler (unstage only when staged).
  const stagedActiveRef: RefObject<boolean> = { current: false };
  const chartHost: RefObject<HTMLDivElement | null> = { current: null };
  const chart: RefObject<ChartController | null> = { current: null };
  // Who listens to this chart's own pointer: the linked crosshairs hand its positions to the other charts.
  const pointerMovedRef: RefObject<((position: ChartPointerPosition | null) => void) | undefined> = {
    current: undefined,
  };
  // Who listens to a moment picked on this chart: the linked times hand it to the other charts.
  const momentPickedRef: RefObject<((timeSeconds: number) => void) | undefined> = { current: undefined };
  // Who listens to the range this chart shows: the linked dates hand it to the other charts.
  const rangeShownRef: RefObject<((range: ShownRange) => void) | undefined> = { current: undefined };
  const adapterRef: RefObject<Mt5DataAdapter | null> = { current: null };
  // A workspace created without a chart id keeps the single-chart bridge, which names no chart yet.
  const chartBridge = createChartBridge(chartId);
  const fieldStore = createFieldStore<ChartWorkspaceFields>({
    activeChartToolId: DEFAULT_CHART_TOOL_ID,
    pendingModification: undefined,
    tradingSyncTick: 0,
  });
  const inlineTextEditStore = createInlineTextEditStore();
  const selectChartTool = fieldStore.setters.setActiveChartToolId;
  const setPendingModification = fieldStore.setters.setPendingModification;
  const drafts = createChartModificationDrafts({
    dragModifyRef,
    setPendingModification,
    setTradingSyncTick: fieldStore.setters.setTradingSyncTick,
  });
  return {
    ...drafts,
    stagedOrderState,
    positionOverlayState,
    priceLinesState,
    dragModifyRef,
    closeActionsRef,
    partialCloseChipPortRef,
    instrumentDigitsRef,
    stagedActiveRef,
    chartHost,
    chart,
    pointerMovedRef,
    momentPickedRef,
    rangeShownRef,
    adapterRef,
    chartBridge,
    fieldStore,
    inlineTextEditStore,
    selectChartTool,
    setPendingModification,
  };
}
