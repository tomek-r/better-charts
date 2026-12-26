import { act } from '@testing-library/react';
import type { BridgeSessionStores } from '../../src/features/bridge/bridgeSessionStores';
import type {
  OrderTicketBrokerStore,
  OrderTicketDraftStore,
  OrderTicketStores,
} from '../../src/features/order-ticket/draft/orderTicketStores';
import type { AccountSnapshot, BrokerSymbol, QuoteSnapshot, RiskPreview } from '../../src/shared/bridge/types';
import { accountOf, filledDraftOf, marketSnapshotOf, quoteOf, riskPreviewOf, testSymbolOf } from './tradingData';

/** The quote the chart streams: its bid sits 0.30 above the draft's entry of 100.00 and its ask 0.40 above it. */
export const QUOTE = quoteOf('TEST', '100.30', '100.40', { timeMs: 1 });

/** A broker preview of the draft: 0.50 lots risking 10.00 to make 25.00, so a matched preview reads RR 2.50. */
export const PREVIEW = riskPreviewOf({
  symbol: 'TEST',
  draftVersion: 3,
  entry: '100',
  stopLoss: '99',
  takeProfit: '101',
  volume: '0.5',
  estimatedRisk: '10.00',
  estimatedReward: '25.00',
  rr: undefined,
  quotedAtMs: 1,
});

/** A later sizing reply of the same draft making 40.00 instead: a different object to change the preview with. */
export const RICHER_PREVIEW = { ...PREVIEW, estimatedReward: '40.00' };

/**
 * The draft every case arranges unless it says otherwise: both exits on, a buy market order at 100.00.
 * The builder's defaults that differ from the store's own initial state are set here, so a field a case
 * leaves alone reads the value the store starts with, as it did before the builder.
 */
export const BASE_DRAFT: OrderTicketDraftStore = filledDraftOf({
  dragSlMoney: undefined,
  draftVersion: 3,
  entry: '100',
  equityAllocationPercent: '100',
  limitPrice: '',
  orderKind: 'market',
  orderVolume: '0.5',
  priceMode: 'absolute',
  priceOffset: '0',
  priceReference: 'ask',
  riskAmount: '',
  stagedDragging: false,
  stopLoss: '99',
  stopLossEditing: false,
  takeProfit: '101',
  ticketStage: 'edit',
  timeInForce: 'gtc',
  volumeManual: false,
});

/** What a case arranges before it reads the panel; `null` leaves the bridge without that value. */
export interface ExitsScene {
  readonly draft?: Partial<OrderTicketDraftStore>;
  readonly broker?: Partial<OrderTicketBrokerStore>;
  readonly instrument?: BrokerSymbol | null;
  readonly account?: AccountSnapshot | null;
  readonly quote?: QuoteSnapshot;
  /** The preview the panel's coordination ref holds; a case that does not need one leaves it unset. */
  readonly previewRef?: RiskPreview;
}

/** The ticket stores and the bridge stores a case arranges and reads. */
export interface ExitsStores {
  readonly order: OrderTicketStores;
  readonly bridge: BridgeSessionStores;
}

/** Writes the scene's market, account, quote, draft, broker and preview state in one commit, as the bridge would. */
export function arrangeExitsScene(rig: ExitsStores, scene: ExitsScene): void {
  act(() => {
    rig.bridge.market.setState({
      instrument: scene.instrument === null ? undefined : (scene.instrument ?? testSymbolOf()),
      snapshot: marketSnapshotOf({ symbol: 'TEST', timeframe: undefined }),
    });
    rig.bridge.account.setState({ account: scene.account === null ? undefined : (scene.account ?? accountOf()) });
    rig.bridge.quote.setState({ quote: scene.quote });
    rig.order.draft.setState({ ...BASE_DRAFT, ...scene.draft });
    rig.order.broker.setState({
      riskPreview: PREVIEW,
      riskProjection: undefined,
      riskError: undefined,
      ...scene.broker,
    });
    rig.order.coordination.riskPreviewDisplayRef.current = scene.previewRef;
  });
}
