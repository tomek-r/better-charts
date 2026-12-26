import { renderHook } from '@testing-library/react';
import type { BridgeSessionStores } from '../../src/features/bridge/bridgeSessionStores';
import type { OrderTicketStores } from '../../src/features/order-ticket/draft/orderTicketStores';
import { useOrderTicketSideFlip } from '../../src/features/order-ticket/sideFlip/useOrderTicketSideFlip';
import type { RiskSide } from '../../src/shared/bridge/types';

/** The ticket actions the side flip drives, as the ticket that mounts the hook hands them over. */
export interface SideFlipStaging {
  resetOrderDraft(): void;
  stageOrderDraft(side: RiskSide, fresh?: boolean): void;
  quoteEntryFor(side: RiskSide): number;
}

/**
 * Mounts the side-flip hook on the given ticket and bridge stores. The digits the ticket remembers travel in
 * `instrumentDigitsRef`, so a case can rerender the hook with another remembered precision.
 */
export function mountSideFlipHook(
  stores: OrderTicketStores,
  bridgeStores: BridgeSessionStores,
  staging: SideFlipStaging,
  digits: number | undefined,
) {
  return renderHook(
    ({ instrumentDigitsRef }: { instrumentDigitsRef: { current: number | undefined } }) =>
      useOrderTicketSideFlip({ instrumentDigitsRef, bridgeStores }, stores, staging),
    { initialProps: { instrumentDigitsRef: { current: digits } } },
  );
}
