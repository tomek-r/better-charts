import type { RiskSide } from '../../../shared/bridge/types';
import { useOneClickTrading } from '../../execution/oneClickTrading';
import { useOrderTicketAction } from '../submit/useOrderTicketAction';
import { CHECKING_LABEL } from './ticketFormatting';

/** The side the one-click CTA sends, so the order reads before it is pressed. */
function sideLabel(riskSide: RiskSide): string {
  if (riskSide === 'sell') {
    return 'Sell';
  }
  return riskSide === 'buy' ? 'Buy' : 'Buy / Sell';
}

function ctaLabel(oneClickTrading: boolean, riskSide: RiskSide, checking: boolean, submitting: boolean): string {
  if (!oneClickTrading) {
    return checking ? CHECKING_LABEL : 'Start creating order';
  }
  if (submitting) {
    return 'Sending…';
  }
  return checking ? CHECKING_LABEL : sideLabel(riskSide);
}

export function OrderTicketReviewAction() {
  const {
    side: riskSide,
    canCheckOrder,
    orderCheckLoading,
    startOneClickOrder,
    startOrderReview,
    submitting,
  } = useOrderTicketAction();
  const oneClickTrading = useOneClickTrading();
  // One-click stays on the editor while it sends, so its own submit joins the busy state.
  const sending = oneClickTrading && submitting;
  return (
    <button
      className={`ticket-cta side-${riskSide}`}
      disabled={!canCheckOrder || orderCheckLoading || sending}
      aria-busy={orderCheckLoading || sending}
      onClick={oneClickTrading ? startOneClickOrder : startOrderReview}
    >
      {ctaLabel(oneClickTrading, riskSide, orderCheckLoading, submitting)}
    </button>
  );
}
