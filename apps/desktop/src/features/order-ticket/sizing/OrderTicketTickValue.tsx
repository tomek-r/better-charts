import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { type BrokerSymbol, type RiskPreview, type RiskSide } from '../../../shared/bridge/types';
import { isPositiveFinite } from '../../../shared/finiteNumber';
import { accountMoneyBasis } from '../../../shared/money';
import { useBridgeAccountSelector, useBridgeMarketSelector } from '../../bridge/bridgeSelectors';
import { useOrderTicketStores } from '../draft/orderTicketContext';

const TICK_VALUE_SIGNIFICANT_DIGITS = 8;
const EMPTY_TICK_VALUE = '—';

interface OrderTickValueParams {
  instrument: BrokerSymbol | undefined;
  currency: string | undefined;
  currencyDigits: number | undefined;
  symbol: string | undefined;
  riskSide: RiskSide;
  orderVolume: string;
  needsSizedVolume: boolean;
  sizingFailed: boolean;
  riskPreview: RiskPreview | undefined;
  riskProjection: RiskPreview | undefined;
}

function previewMatchesOrder(
  preview: RiskPreview | undefined,
  symbol: string | undefined,
  riskSide: RiskSide,
  currency: string | undefined,
  trimmedVolume: string,
): boolean {
  return (
    preview !== undefined &&
    symbol !== undefined &&
    preview.symbol === symbol &&
    preview.side === riskSide &&
    preview.currency === currency &&
    preview.volume === trimmedVolume
  );
}

function resolveOrderTickValue(params: OrderTickValueParams): number | undefined {
  const basis = accountMoneyBasis(params.instrument, params.currency, params.currencyDigits);
  if (basis === undefined) {
    return undefined;
  }
  const trimmedVolume = params.orderVolume.trim();
  if (trimmedVolume === '') {
    return undefined;
  }
  const volume = Number(trimmedVolume);
  if (!isPositiveFinite(volume)) {
    return undefined;
  }
  // Risk auto-sizing owns the volume until a preview confirms the size currently in the draft.
  if (params.needsSizedVolume) {
    const orderSized =
      previewMatchesOrder(params.riskPreview, params.symbol, params.riskSide, params.currency, trimmedVolume) ||
      previewMatchesOrder(params.riskProjection, params.symbol, params.riskSide, params.currency, trimmedVolume);
    if (params.sizingFailed || !orderSized) {
      return undefined;
    }
  }
  // The basis is the value of one tick per 1.00 standard lot, so the active volume scales it.
  const scaledTickValue = basis.tickValueProfit * volume;
  return isPositiveFinite(scaledTickValue) ? scaledTickValue : undefined;
}

export function OrderTicketTickValue() {
  const { symbol, instrument } = useBridgeMarketSelector(
    useShallow((market) => ({ symbol: market.snapshot.symbol, instrument: market.instrument })),
  );
  const { currency, currencyDigits } = useBridgeAccountSelector(
    useShallow((account) => ({ currency: account?.currency, currencyDigits: account?.currencyDigits })),
  );
  const stores = useOrderTicketStores();
  const { orderVolume, unitsMode, volumeManual, riskSide } = useStore(
    stores.draft,
    useShallow((state) => ({
      orderVolume: state.orderVolume,
      unitsMode: state.unitsMode,
      volumeManual: state.volumeManual,
      riskSide: state.riskSide,
    })),
  );
  const needsSizedVolume = unitsMode !== 'units' && !volumeManual;
  // Sizing results only decide the volume in risk mode, so manual mode ignores broker churn entirely.
  const { riskPreview, riskProjection, sizingFailed } = useStore(
    stores.broker,
    useShallow((state) =>
      needsSizedVolume
        ? {
            riskPreview: state.riskPreview,
            riskProjection: state.riskProjection,
            sizingFailed: state.riskError !== undefined,
          }
        : { riskPreview: undefined, riskProjection: undefined, sizingFailed: false },
    ),
  );
  const scaledTickValue = resolveOrderTickValue({
    instrument,
    currency,
    currencyDigits,
    symbol,
    riskSide,
    orderVolume,
    needsSizedVolume,
    sizingFailed,
    riskPreview,
    riskProjection,
  });
  const tickValueText =
    scaledTickValue === undefined
      ? EMPTY_TICK_VALUE
      : String(Number(scaledTickValue.toPrecision(TICK_VALUE_SIGNIFICANT_DIGITS)));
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
