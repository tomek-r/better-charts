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

type CloseActions = {
  close: (positionId: string) => void;
  reverse: (positionId: string) => void;
  cancel: (orderId: string) => void;
};

export interface ChartWorkspaceFields {
  activeChartToolId: ChartToolId;
  /** Declared although it starts absent: the field store builds a setter only for a key it is given. */
  pendingModification: PendingModification | undefined;
  tradingSyncTick: number;
}

/**
 * Everything one chart owns, created outside React so its pane, the header and the order ticket share it. The state
 * refs are handed to the overlay painter, so they are never re-created.
 */
export type ChartWorkspace = ChartModificationDrafts & {
  stagedOrderState: RefObject<StagedOrderState>;
  positionOverlayState: RefObject<PositionOverlayState>;
  priceLinesState: RefObject<PriceLinesState>;
  dragModifyRef: RefObject<DragModifyGate | undefined>;
  /** Published each render so the mount-once capture handlers call the newest close, reverse and cancel requests. */
  closeActionsRef: RefObject<CloseActions | undefined>;
  partialCloseChipPortRef: RefObject<PartialCloseChipPort | undefined>;
  instrumentDigitsRef: RefObject<number | undefined>;
  stagedActiveRef: RefObject<boolean>;
  chartHost: RefObject<HTMLDivElement | null>;
  chart: RefObject<ChartController | null>;
  pointerMovedRef: RefObject<((position: ChartPointerPosition | null) => void) | undefined>;
  momentPickedRef: RefObject<((timeSeconds: number) => void) | undefined>;
  rangeShownRef: RefObject<((range: ShownRange) => void) | undefined>;
  adapterRef: RefObject<Mt5DataAdapter | null>;
  chartBridge: ReturnType<typeof createChartBridge>;
  fieldStore: FieldStore<ChartWorkspaceFields>;
  /** One store per chart, shared by every scope that shows an editor. */
  inlineTextEditStore: ReturnType<typeof createInlineTextEditStore>;
  selectChartTool: (action: SetStateAction<ChartToolId>) => void;
  setPendingModification: (action: SetStateAction<PendingModification | undefined>) => void;
};

export function createChartWorkspace(chartId?: string): ChartWorkspace {
  // The overlay's SL/TP drag handlers bind once at mount and read the newest dispatch gate through this ref.
  const dragModifyRef: RefObject<DragModifyGate | undefined> = { current: undefined };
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
    // The overlay painter writes hit geometry every frame, the order ticket draft writes the order.
    stagedOrderState: { current: { order: null, digits: 2, hit: {} } },
    // The overlay painter writes hit geometry every frame, the portfolio sync writes the lines.
    positionOverlayState: {
      current: {
        positions: [],
        orders: [],
        displayOptions: DEFAULT_TRADING_DISPLAY_OPTIONS,
        hoveredGroupId: null,
        digits: 2,
        drag: null,
        hit: {},
      },
    },
    // The quote effect writes the prices, the painter writes the hit geometry.
    priceLinesState: { current: { digits: 2, hit: {} } },
    dragModifyRef,
    closeActionsRef: { current: undefined },
    // The partial-close menu registers its DOM host here so the painted chip can open it without importing React.
    partialCloseChipPortRef: { current: undefined },
    // []-dep chart handlers would capture a stale value, so the digits for price normalization live in a ref.
    instrumentDigitsRef: { current: undefined },
    // The []-dep Escape handler unstages only when staged, so it reads the latest flag through this ref.
    stagedActiveRef: { current: false },
    chartHost: { current: null },
    chart: { current: null },
    pointerMovedRef: { current: undefined },
    momentPickedRef: { current: undefined },
    rangeShownRef: { current: undefined },
    adapterRef: { current: null },
    chartBridge,
    fieldStore,
    inlineTextEditStore,
    selectChartTool,
    setPendingModification,
  };
}
