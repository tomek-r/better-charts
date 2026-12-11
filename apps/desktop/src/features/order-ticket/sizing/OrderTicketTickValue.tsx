import { useShallow } from 'zustand/react/shallow';
import { accountMoneyBasis } from '../../../shared/money';
import { useBridgeAccountSelector, useBridgeMarketSelector } from '../../bridge/bridgeSelectors';

export function OrderTicketTickValue() {
  const { instrument } = useBridgeMarketSelector((market) => ({ instrument: market.instrument }));
  const { currency, currencyDigits } = useBridgeAccountSelector(
    useShallow((account) => ({ currency: account?.currency, currencyDigits: account?.currencyDigits })),
  );
  const tickValueRaw = accountMoneyBasis(instrument, currency, currencyDigits)?.tickValueProfit ?? NaN;
  const tickValueText =
    Number.isFinite(tickValueRaw) && tickValueRaw > 0 ? String(Number(tickValueRaw.toPrecision(8))) : '—';
  const hasInstrument = instrument !== undefined;
  return (
    <div className="ticket-row static">
      <span className="ticket-row-label">Tick value</span>
      <div className="ticket-field">
        {hasInstrument ? (
          <b className="ticket-tick-value">
            ≈ {tickValueText} {currency ?? ''}
          </b>
        ) : (
          <span className="ticket-hint">Instrument metadata unknown</span>
        )}
      </div>
    </div>
  );
}
