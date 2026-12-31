import { expect } from 'vitest';
import type { OrderTicketStores } from '../../src/features/order-ticket/draft/orderTicketStores';
import type { OrderTicketRiskPreviewEffectsInput } from '../../src/features/order-ticket/riskPreview/useOrderTicketRiskPreviewEffects';

/** The refs and setters the risk preview effects take from one ticket's stores, handed over the same way every render. */
export type RiskPreviewWiring = Pick<
  OrderTicketRiskPreviewEffectsInput,
  | 'riskBrokerVersion'
  | 'riskPreviewDisplayRef'
  | 'riskVersion'
  | 'pendingRiskRequestRef'
  | 'setRiskProjection'
  | 'setOrderVolume'
  | 'setDraftVersion'
  | 'setRiskPreview'
  | 'setRiskError'
  | 'setRiskLoading'
>;

/** The coordination refs and the broker and draft setters of one ticket, as the risk preview effects read them. */
export function riskPreviewWiringOf(stores: OrderTicketStores): RiskPreviewWiring {
  return {
    riskBrokerVersion: stores.coordination.riskBrokerVersion,
    riskPreviewDisplayRef: stores.coordination.riskPreviewDisplayRef,
    riskVersion: stores.coordination.riskVersion,
    pendingRiskRequestRef: stores.coordination.pendingRiskRequestRef,
    setRiskProjection: stores.setters.broker.setRiskProjection,
    setOrderVolume: stores.setters.draft.setOrderVolume,
    setDraftVersion: stores.setters.draft.setDraftVersion,
    setRiskPreview: stores.setters.broker.setRiskPreview,
    setRiskError: stores.setters.broker.setRiskError,
    setRiskLoading: stores.setters.broker.setRiskLoading,
  };
}

/** A projection the ticket dropped leaves no projection behind, and the draft keeps the volume of 1 it started with. */
export function expectProjectionDropped(stores: OrderTicketStores): void {
  expect(stores.broker.getState().riskProjection).toBeUndefined();
  expect(stores.draft.getState().orderVolume).toBe('1');
}

/** A risk request the ticket could not complete stopped loading and reported the preview as unavailable. */
export function expectRiskPreviewUnavailable(stores: OrderTicketStores): void {
  expect(stores.broker.getState().riskLoading).toBe(false);
  expect(stores.broker.getState().riskError).toBe('Risk preview is unavailable.');
}
