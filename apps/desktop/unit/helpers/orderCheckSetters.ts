import type { OrderTicketOrderCheckEffectsInput } from '../../src/features/order-ticket/orderCheck/useOrderTicketOrderCheckEffects';
import type { OrderTicketStores } from '../../src/features/order-ticket/draft/orderTicketStores';

/** The writes the order-check effects make into the ticket stores. */
export type OrderCheckSetters = Pick<
  OrderTicketOrderCheckEffectsInput,
  | 'setOrderCheck'
  | 'setOrderCheckError'
  | 'setOrderCheckLoading'
  | 'setSubmitStatus'
  | 'setTicketStage'
  | 'setOrderVolume'
  | 'setStopLoss'
>;

/** Binds each order-check write to the stores of one ticket, so a test wires the effects the way the provider does. */
export function orderCheckSettersOf(stores: OrderTicketStores): OrderCheckSetters {
  return {
    setOrderCheck: stores.setters.broker.setOrderCheck,
    setOrderCheckError: stores.setters.broker.setOrderCheckError,
    setOrderCheckLoading: stores.setters.broker.setOrderCheckLoading,
    setSubmitStatus: stores.setters.broker.setSubmitStatus,
    setTicketStage: stores.setters.draft.setTicketStage,
    setOrderVolume: stores.setters.draft.setOrderVolume,
    setStopLoss: stores.setters.draft.setStopLoss,
  };
}
