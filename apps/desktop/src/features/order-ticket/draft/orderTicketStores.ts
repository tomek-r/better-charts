import type { OrderCheckResult, OrderKind, RiskPreview, RiskSide, TimeInForce } from '../../../shared/bridge/types';
import type { RefObject } from 'react';
import { createFieldStore } from '../../../shared/store/fieldStore';
import type { DispatchStatus } from '../../execution/dispatchStatus';
import { createTicketDerivationCache } from '../derivation/ticketDerivation';
import type { RiskUnitsMode, UnitsMode } from '../sizing/unitsMode';

type OrderCheckPending = {
  generation: number;
  draftVersion: number;
  symbol: string;
  accountLogin: string;
  brokerServer: string;
};

export type OrderTicketCoordination = {
  submitSwapPendingRef: RefObject<boolean>;
  stagedPrevPriceRef: RefObject<number | undefined>;
  riskVersion: RefObject<number>;
  pendingRiskRequestRef: RefObject<(() => Promise<unknown>) | undefined>;
  orderCheckGeneration: RefObject<number>;
  orderCheckPending: RefObject<OrderCheckPending | undefined>;
  /** One-click arming: the check generation and side that submit as soon as the fresh check lands. */
  oneClickAutoSubmitRef: RefObject<{ generation: number; side: RiskSide } | undefined>;
  unitsAutoMode: RefObject<RiskUnitsMode>;
  riskBrokerVersion: RefObject<number | undefined>;
  riskPreviewDisplayRef: RefObject<RiskPreview | undefined>;
};

export type OrderTicketDraftStore = {
  draftVersion: number;
  riskSide: RiskSide;
  entry: string;
  stopLoss: string;
  takeProfit: string;
  equityAllocationPercent: string;
  riskAmount: string;
  orderKind: OrderKind;
  timeInForce: TimeInForce;
  limitPrice: string;
  ticketStage: 'edit' | 'review';
  priceMode: 'offset' | 'absolute';
  priceReference: 'ask' | 'bid';
  priceOffset: string;
  unitsMode: UnitsMode;
  tpOn: boolean;
  slOn: boolean;
  slUnit: 'ticks' | 'price';
  tpUnit: 'ticks' | 'price';
  stagedOnChart: boolean;
  stagedDragging: boolean;
  dragSlMoney: string | undefined;
  /** An SL input has focus: the band snap waits for blur/Enter so typing is not rewritten mid-keystroke. */
  stopLossEditing: boolean;
  orderVolume: string;
  volumeManual: boolean;
};

/** Draft fields every runtime that reads the order's geometry (side, prices, stage) needs. */
export type OrderTicketDraftGeometry = Pick<
  OrderTicketDraftStore,
  'riskSide' | 'entry' | 'orderKind' | 'stopLoss' | 'takeProfit' | 'stagedOnChart' | 'ticketStage'
>;

/**
 * Single source of truth for the geometry slice, so the entry and risk-preview
 * runtimes select and forward it identically instead of duplicating the list.
 */
export function selectDraftOrderGeometry(state: OrderTicketDraftGeometry): OrderTicketDraftGeometry {
  return {
    riskSide: state.riskSide,
    entry: state.entry,
    orderKind: state.orderKind,
    stopLoss: state.stopLoss,
    takeProfit: state.takeProfit,
    stagedOnChart: state.stagedOnChart,
    ticketStage: state.ticketStage,
  };
}

export type OrderTicketBrokerStore = {
  riskPreview: RiskPreview | undefined;
  riskProjection: RiskPreview | undefined;
  riskLoading: boolean;
  riskError: string | undefined;
  orderCheck: OrderCheckResult | undefined;
  orderCheckLoading: boolean;
  orderCheckError: string | undefined;
  submittingSide: RiskSide | undefined;
  submitStatus: DispatchStatus | undefined;
};

export type OrderTicketEditorStore = {
  exitsOpen: boolean;
  extraSettingsOpen: boolean;
};

export function createOrderTicketStores() {
  const draft = createFieldStore<OrderTicketDraftStore>({
    draftVersion: 0,
    riskSide: '',
    entry: '',
    stopLoss: '',
    takeProfit: '',
    equityAllocationPercent: '100',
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
    stopLossEditing: false,
    orderVolume: '1',
    volumeManual: false,
  });
  const broker = createFieldStore<OrderTicketBrokerStore>({
    riskPreview: undefined,
    riskProjection: undefined,
    riskLoading: false,
    riskError: undefined,
    orderCheck: undefined,
    orderCheckLoading: false,
    orderCheckError: undefined,
    submittingSide: undefined,
    submitStatus: undefined,
  });
  const editor = createFieldStore<OrderTicketEditorStore>({ exitsOpen: true, extraSettingsOpen: false });
  const coordination: OrderTicketCoordination = {
    submitSwapPendingRef: { current: false },
    stagedPrevPriceRef: { current: undefined },
    riskVersion: { current: 0 },
    pendingRiskRequestRef: { current: undefined },
    orderCheckGeneration: { current: 0 },
    orderCheckPending: { current: undefined },
    oneClickAutoSubmitRef: { current: undefined },
    unitsAutoMode: { current: 'money' },
    riskBrokerVersion: { current: undefined },
    riskPreviewDisplayRef: { current: undefined },
  };
  return {
    draft,
    broker,
    editor,
    deriveTicket: createTicketDerivationCache(),
    setters: {
      draft: draft.setters,
      broker: broker.setters,
      editor: editor.setters,
    },
    coordination,
  };
}

export type OrderTicketStores = ReturnType<typeof createOrderTicketStores>;
