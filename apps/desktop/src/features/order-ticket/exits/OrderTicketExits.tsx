import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import {
  useBridgeAccountSelector,
  useBridgeMarketSelector,
  useBridgeQuoteSelector,
} from '../../bridge/bridgeSelectors';
import { useOrderTicketActions, useOrderTicketStores } from '../draft/orderTicketContext';
import { priceToTicks, tickSizeOf } from '../pricing/priceTicks';
import { deriveStagedOrderDisplay } from '../stagedOrder/stagedOrderDisplay';
import { stopDistanceGuard } from './stopDistance';
import { TicketExitRow } from './TicketExitRow';

export function OrderTicketExits() {
  const stores = useOrderTicketStores();
  const exitsOpen = useStore(stores.editor, (state) => state.exitsOpen);
  const setExitsOpen = stores.setters.editor.setExitsOpen;
  return (
    <div className="ticket-collapse">
      <button className="ticket-collapse-head" aria-expanded={exitsOpen} onClick={() => setExitsOpen(!exitsOpen)}>
        Exits <span aria-hidden="true">{exitsOpen ? '▾' : '▸'}</span>
      </button>
      {exitsOpen ? <OrderTicketExitsBody /> : null}
    </div>
  );
}

/** Mounted only while the section is open: collapsed tickets pay nothing for exit rows, quotes or previews. */
function OrderTicketExitsBody() {
  const stores = useOrderTicketStores();
  const actions = useOrderTicketActions();
  const { instrument, symbol } = useBridgeMarketSelector((market) => ({
    instrument: market.instrument,
    symbol: market.snapshot.symbol,
  }));
  const { currency, currencyDigits } = useBridgeAccountSelector(
    useShallow((account) => ({ currency: account?.currency, currencyDigits: account?.currencyDigits })),
  );
  const {
    riskSide,
    entry,
    limitPrice,
    orderKind,
    stopLoss,
    takeProfit,
    slOn,
    tpOn,
    unitsMode,
    orderVolume,
    volumeManual,
    draftVersion,
    stagedOnChart,
    tpUnit,
    slUnit,
  } = useStore(
    stores.draft,
    useShallow((state) => ({
      riskSide: state.riskSide,
      entry: state.entry,
      limitPrice: state.limitPrice,
      orderKind: state.orderKind,
      stopLoss: state.stopLoss,
      takeProfit: state.takeProfit,
      slOn: state.slOn,
      tpOn: state.tpOn,
      unitsMode: state.unitsMode,
      orderVolume: state.orderVolume,
      volumeManual: state.volumeManual,
      draftVersion: state.slOn && state.tpOn ? state.draftVersion : 0,
      stagedOnChart: state.stagedOnChart,
      tpUnit: state.tpUnit,
      slUnit: state.slUnit,
    })),
  );
  const { riskPreview, riskProjection, riskError } = useStore(
    stores.broker,
    useShallow((state) => ({
      riskPreview: slOn && tpOn ? state.riskPreview : undefined,
      riskProjection: slOn && tpOn ? state.riskProjection : undefined,
      riskError: state.riskError,
    })),
  );
  const quote = useBridgeQuoteSelector((value) => (stagedOnChart && orderKind === 'market' ? value : undefined));
  const effectiveVolume = orderVolume.trim();
  const account = currency === undefined ? undefined : { currency, currencyDigits };
  const display =
    slOn && tpOn
      ? deriveStagedOrderDisplay({
          instrument,
          account,
          snapshot: { symbol },
          riskSide,
          entry,
          limitPrice,
          orderKind,
          stopLoss,
          takeProfit,
          slOn,
          tpOn,
          effectiveVolume,
          unitsMode,
          volumeManual,
          sizingFailed: riskError !== undefined,
          riskPreview,
          draftVersion,
          lastPreview:
            riskProjection?.draftVersion === draftVersion
              ? riskProjection
              : stores.coordination.riskPreviewDisplayRef.current,
        })
      : undefined;
  const { tickSize, tickKnown } = tickSizeOf(instrument);
  const stopGuard = stopDistanceGuard(
    instrument,
    riskSide,
    entry,
    slOn ? stopLoss : '',
    tpOn ? takeProfit : '',
    quote,
    orderKind,
    limitPrice,
  );
  const riskRewardLabel = display?.riskRewardLabel;
  const slTooClose = stagedOnChart && Boolean(stopGuard?.slTooClose);
  const tpTooClose = stagedOnChart && Boolean(stopGuard?.tpTooClose);
  const tpTicksView = priceToTicks(takeProfit, tickKnown, orderKind, entry, limitPrice, tickSize);
  const slTicksView = priceToTicks(stopLoss, tickKnown, orderKind, entry, limitPrice, tickSize);
  const setTakeProfit = stores.setters.draft.setTakeProfit;
  const setStopLoss = stores.setters.draft.setStopLoss;
  const setStopLossEditing = stores.setters.draft.setStopLossEditing;
  const toggleExit = actions.toggleExit;
  const applyExitTicks = actions.applyExitTicks;
  const swapExitUnit = actions.swapExitUnit;
  return (
    <div className="ticket-collapse-body">
      <TicketExitRow
        label="Take profit"
        ticksMode={tpUnit === 'ticks' && tickKnown}
        on={tpOn}
        onToggle={(checked) => toggleExit('tp', checked)}
        price={takeProfit}
        ticks={tpTicksView}
        onTicks={(value) => applyExitTicks('tp', value)}
        onPrice={setTakeProfit}
        onSwap={() => swapExitUnit('tp')}
        swapDisabled={!tickKnown}
        priceInvalid={tpTooClose}
      />
      <TicketExitRow
        label="Stop loss"
        ticksMode={slUnit === 'ticks' && tickKnown}
        on={slOn}
        onToggle={(checked) => toggleExit('sl', checked)}
        price={stopLoss}
        ticks={slTicksView}
        onTicks={(value) => applyExitTicks('sl', value)}
        onPrice={setStopLoss}
        onSwap={() => swapExitUnit('sl')}
        swapDisabled={!tickKnown}
        priceInvalid={slTooClose}
        onEditingChange={setStopLossEditing}
      />
      {riskRewardLabel && <p className="ticket-hint ticket-risk-reward">RR {riskRewardLabel}</p>}
      {!tickKnown && <p className="ticket-hint">Tick size unknown — ticks⇄price conversion disabled.</p>}
    </div>
  );
}
