import { useState } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { type BrokerSymbol, type RiskPreview, type RiskSide } from '../../../shared/bridge/types';
import { isPositiveFinite } from '../../../shared/finiteNumber';
import { accountMoneyBasis } from '../../../shared/money';
import { useBridgeAccountSelector, useBridgeMarketSelector } from '../../bridge/bridgeSelectors';
import { useOrderTicketStores } from '../draft/orderTicketContext';
import type { UnitsMode } from './unitsMode';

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

/** The draft identity a settled tick value belongs to. */
interface TickValueScope {
  symbol: string | undefined;
  riskSide: RiskSide;
  currency: string | undefined;
  unitsMode: UnitsMode;
}

interface SettledTickValue extends TickValueScope {
  text: string;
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

function orderVolumeConfirmed(params: OrderTickValueParams): boolean {
  const trimmedVolume = params.orderVolume.trim();
  return (
    previewMatchesOrder(params.riskPreview, params.symbol, params.riskSide, params.currency, trimmedVolume) ||
    previewMatchesOrder(params.riskProjection, params.symbol, params.riskSide, params.currency, trimmedVolume)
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
  if (params.needsSizedVolume && (params.sizingFailed || !orderVolumeConfirmed(params))) {
    return undefined;
  }
  // The basis is the value of one tick per 1.00 standard lot, so the active volume scales it.
  const scaledTickValue = basis.tickValueProfit * volume;
  return isPositiveFinite(scaledTickValue) ? scaledTickValue : undefined;
}

function formatTickValue(scaledTickValue: number | undefined): string {
  if (scaledTickValue === undefined) {
    return EMPTY_TICK_VALUE;
  }
  return String(Number(scaledTickValue.toPrecision(TICK_VALUE_SIGNIFICANT_DIGITS)));
}

/**
 * A new price clears the risk sizing while the next one is still on its way, so
 * nothing confirms the draft volume for a moment.
 */
function sizingRefreshInFlight(params: OrderTickValueParams, riskLoading: boolean): boolean {
  if (!params.needsSizedVolume || params.sizingFailed || orderVolumeConfirmed(params)) {
    return false;
  }
  // riskLoading covers the requested sizing; a preview already in the store is about to reach the draft.
  return riskLoading || params.riskPreview !== undefined;
}

function sameTickValueScope(settled: TickValueScope, scope: TickValueScope): boolean {
  return (
    settled.symbol === scope.symbol &&
    settled.riskSide === scope.riskSide &&
    settled.currency === scope.currency &&
    settled.unitsMode === scope.unitsMode
  );
}

/**
 * The row's text: what the present confirmation rules give, except while a sizing refresh is under
 * way, when it keeps the last settled text of this symbol, side, account currency and units mode.
 */
function useSettledTickValue(scope: TickValueScope, refreshing: boolean, presentText: string): string {
  const [settled, setSettled] = useState<SettledTickValue>(() => ({ ...scope, text: presentText }));
  const settledBelongsToScope = sameTickValueScope(settled, scope);
  // Adjusting during render keeps the remembered text in step with the settled row, so a failed
  // or impossible sizing is remembered as the dash it ended in.
  if (!refreshing && (!settledBelongsToScope || settled.text !== presentText)) {
    setSettled({ ...scope, text: presentText });
  }
  if (!refreshing) {
    return presentText;
  }
  return settledBelongsToScope ? settled.text : EMPTY_TICK_VALUE;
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
  const { riskPreview, riskProjection, riskLoading, sizingFailed } = useStore(
    stores.broker,
    useShallow((state) =>
      needsSizedVolume
        ? {
            riskPreview: state.riskPreview,
            riskProjection: state.riskProjection,
            riskLoading: state.riskLoading,
            sizingFailed: state.riskError !== undefined,
          }
        : { riskPreview: undefined, riskProjection: undefined, riskLoading: false, sizingFailed: false },
    ),
  );
  const tickValueParams: OrderTickValueParams = {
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
  };
  const tickValueText = useSettledTickValue(
    { symbol, riskSide, currency, unitsMode },
    sizingRefreshInFlight(tickValueParams, riskLoading),
    formatTickValue(resolveOrderTickValue(tickValueParams)),
  );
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
