import type { RiskSide } from '../../shared/bridge/types';

export interface OrderTicketActionProps {
  canCheckOrder: boolean;
  orderCheckLoading: boolean;
  startOrderReview: () => void;
  side: RiskSide;
}
