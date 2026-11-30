import { useStore } from 'zustand';
import { useOrderTicketStores } from '../draft/orderTicketContext';
import { TicketExitRow } from './TicketExitRow';
import { useOrderTicketExits } from './useOrderTicketExits';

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
  const {
    riskRewardLabel,
    slTooClose,
    tpTooClose,
    tickKnown,
    tpOn,
    slOn,
    tpUnit,
    slUnit,
    tpTicksView,
    slTicksView,
    takeProfit,
    setTakeProfit,
    stopLoss,
    setStopLoss,
    setStopLossEditing,
    toggleExit,
    applyExitTicks,
    swapExitUnit,
  } = useOrderTicketExits();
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
