import { ErrorNotification } from '../../../shared/ui/notification/ErrorNotifications';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { useBridgeAccountSelector, useBridgeMarketSelector } from '../../bridge/bridgeSelectors';
import { useOrderTicketActions, useOrderTicketStores } from '../draft/orderTicketContext';
import { deriveOrderRiskBasis, equityAllocationIssue } from './riskBasis';
import { SIZING_NEEDS_STOP_MESSAGE } from './unitsModeCopy';
import { UnitsSizingRow } from './UnitsSizingRow';
import { orderVolumeIssue } from './volumeRules';

export function OrderTicketSizing() {
  const stores = useOrderTicketStores();
  const actions = useOrderTicketActions();
  // Read before the account: risk-percent sizing is the only mode the equity figure feeds, so the
  // other modes select `undefined` and equity ticks never reach this component.
  const unitsMode = useStore(stores.draft, (state) => state.unitsMode);
  const { currency, equity, currencyDigits } = useBridgeAccountSelector(
    useShallow((account) => ({
      currency: account?.currency,
      equity: unitsMode === 'equity' ? account?.equity : undefined,
      currencyDigits: account?.currencyDigits,
    })),
  );
  const instrument = useBridgeMarketSelector((market) => market.instrument);
  const { orderVolume, equityAllocationPercent, riskAmount, stagedOnChart, slOn, stopLossBlank } = useStore(
    stores.draft,
    useShallow((state) => ({
      orderVolume: state.orderVolume,
      equityAllocationPercent: state.equityAllocationPercent,
      riskAmount: state.riskAmount,
      stagedOnChart: state.stagedOnChart,
      slOn: state.slOn,
      stopLossBlank: state.stopLoss.trim() === '',
    })),
  );
  const unitsAutoMode = stores.coordination.unitsAutoMode;
  const basis = deriveOrderRiskBasis({
    unitsMode,
    riskAmount,
    equity,
    equityAllocationPercent,
    currency,
    currencyDigits,
    stagedOnChart,
  });
  const setOrderVolume = stores.setters.draft.setOrderVolume;
  const setVolumeManual = stores.setters.draft.setVolumeManual;
  const setEquityAllocationPercent = stores.setters.draft.setEquityAllocationPercent;
  const setRiskAmount = actions.setRiskAmountFromInput;
  const applyUnitsMode = actions.applyUnitsMode;
  const volumeIssue = orderVolumeIssue(orderVolume, instrument);
  const equityValue = basis.equityValue;
  const riskModeHint = basis.riskModeHint;
  const riskEntered = riskAmount.trim() !== '';
  const allocationIssue = unitsMode === 'units' ? undefined : equityAllocationIssue(equityAllocationPercent);
  const allocationHint = {
    units: 'Equity allocation applies to automatic sizing.',
    equity: 'Risk % uses this share of equity. Margin is capped by free margin.',
    money: 'Maximum margin per order. The money risk budget stays fixed.',
  }[unitsMode];
  return (
    <>
      <UnitsSizingRow
        unitsMode={unitsMode}
        orderVolume={orderVolume}
        riskAmount={riskAmount}
        setOrderVolume={setOrderVolume}
        setVolumeManual={setVolumeManual}
        setRiskAmount={setRiskAmount}
        applyUnitsMode={applyUnitsMode}
        unitsAutoMode={unitsAutoMode}
        currency={currency}
        instrument={instrument}
      />
      <div className="ticket-row">
        <label className="ticket-row-label" htmlFor="equity-allocation">
          Equity use
        </label>
        <div className="ticket-field">
          <input
            id="equity-allocation"
            className={`ticket-value${allocationIssue ? ' invalid' : ''}`}
            type="number"
            inputMode="decimal"
            min="0"
            max="100"
            step="any"
            value={equityAllocationPercent}
            onChange={(event) => setEquityAllocationPercent(event.target.value)}
            aria-label="Equity allocation percent"
            aria-invalid={Boolean(allocationIssue)}
            aria-describedby="equity-allocation-hint"
            disabled={unitsMode === 'units'}
          />
          <span className="ticket-mode">%</span>
        </div>
      </div>
      <p id="equity-allocation-hint" className="ticket-hint">
        {allocationHint}
      </p>
      {allocationIssue && <ErrorNotification message={allocationIssue} />}
      {volumeIssue && (unitsMode === 'units' || riskEntered) && <ErrorNotification message={volumeIssue} />}
      {stagedOnChart && unitsMode !== 'units' && riskEntered && !slOn && (
        <ErrorNotification message={SIZING_NEEDS_STOP_MESSAGE} />
      )}
      {stagedOnChart && unitsMode !== 'units' && slOn && stopLossBlank && (
        <p className="ticket-hint">Risk sizing needs the stop distance — set the Stop loss price.</p>
      )}
      {riskEntered &&
        riskModeHint &&
        (equityValue !== undefined ? (
          <p className="ticket-hint">{riskModeHint}</p>
        ) : (
          <ErrorNotification message={riskModeHint} />
        ))}
    </>
  );
}
