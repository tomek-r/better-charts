import {
  createBridgeSessionStores,
  createSharedBridgeStores,
  type BridgeSessionStores,
} from '../../src/features/bridge/bridgeSessionStores';
import {
  createOrderTicketStores,
  type OrderTicketStores,
} from '../../src/features/order-ticket/draft/orderTicketStores';

/** A bridge session on its own shared stores with no market or quote yet, the state a test starts from. */
export function createBridgeSessionFixture(): BridgeSessionStores {
  return createBridgeSessionStores(createSharedBridgeStores());
}

/** Ticket stores on their own, the state a test starts from before it stages or edits anything. */
export function createOrderTicketFixture(): OrderTicketStores {
  return createOrderTicketStores();
}
