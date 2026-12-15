import type { TradingLabelTarget } from './labels/tradingLabelTypes';
import { hitCircle, hitRect, STAGED_GRAB } from './stagedOrderOverlay';
import { clampStopLoss, entryCarriedBand, type StagedSlBand } from './stopLossClamp';
import { releaseCapture } from './pointerCapture';
import { ticketPrice } from '../../../../shared/format';
import type { StagedGestureWorkspace } from './gestureWorkspace';
import type { OrderKind } from '../../../../shared/bridge/types';
import { resolveStagedDragOrderKind } from './stagedOrderKind';

type StagedGrabTarget = 'entryCancel' | 'slCancel' | 'tpCancel' | 'entry' | 'sl' | 'tp';
type StagedDragLevel = 'entry' | 'sl' | 'tp';

/** Cancel chips act on press; every other grab target starts a drag. */
function isCancelTarget(target: StagedGrabTarget): target is 'entryCancel' | 'slCancel' | 'tpCancel' {
  return target === 'entryCancel' || target === 'slCancel' || target === 'tpCancel';
}

/** The ticket draft writes a staged-order drag performs; the order ticket supplies them. */
export type StagedOrderGestureTicket = {
  setEntry: (price: string) => void;
  setSlOn: (on: boolean) => void;
  setStopLoss: (price: string) => void;
  setTpOn: (on: boolean) => void;
  setTakeProfit: (price: string) => void;
  setStagedDragging: (dragging: boolean) => void;
  setDragSlMoney: (money: string | undefined) => void;
  setOrderKind: (kind: OrderKind) => void;
  unstageOrderDraft: () => void;
  toggleExit: (kind: 'sl' | 'tp', on: boolean) => void;
};

/** Owns staged-widget gestures; writes draft fields without dispatching orders. */
export function createStagedOrderGestures(
  host: HTMLElement,
  workspace: StagedGestureWorkspace,
  ticket: StagedOrderGestureTicket,
) {
  const { stagedOrderState } = workspace;
  const {
    unstageOrderDraft,
    toggleExit,
    setEntry,
    setSlOn,
    setStopLoss,
    setTpOn,
    setTakeProfit,
    setStagedDragging,
    setDragSlMoney,
    setOrderKind,
  } = ticket;
  let drag: StagedDragLevel | null = null;
  let stagedEntryDrag: {
    entry: number;
    stopLoss: number | null;
    takeProfit: number | null;
    canMoveExits: boolean;
    moveExits: boolean;
    /** Band edge distances from the entry at grab time; the band travels rigidly with a Limit/Stop entry. */
    bandDistances: { near: number; far: number } | null;
  } | null = null;
  // Shared grab resolver: cancel chips first (small targets), then handles,
  // then the entry line — draggable for every order kind, market included.
  const resolveGrab = (x: number, y: number): StagedGrabTarget | null => {
    const state = stagedOrderState.current;
    const bounds = state.hit.chartRect;
    const order = state.order;
    if (!order || !bounds) {
      return null;
    }
    const { hit } = state;
    if (hitCircle(hit.entryCancel, x, y)) {
      return 'entryCancel';
    }
    if (hitCircle(hit.slCancel, x, y)) {
      return 'slCancel';
    }
    if (hitCircle(hit.tpCancel, x, y)) {
      return 'tpCancel';
    }
    if (hitRect(hit.slHandle, x, y)) {
      return 'sl';
    }
    if (hitRect(hit.tpHandle, x, y)) {
      return 'tp';
    }
    // Owner: SL/TP and the entry are draggable across the WHOLE line width —
    // the same rule as an order price line, not just the small handle box.
    const inLine = (lineY: number | undefined) =>
      lineY !== undefined && x >= bounds.x && x <= bounds.x + bounds.width && Math.abs(y - lineY) <= STAGED_GRAB + 2;
    if (inLine(hit.slLineY)) {
      return 'sl';
    }
    if (inLine(hit.tpLineY)) {
      return 'tp';
    }
    if (inLine(hit.entryLineY)) {
      return 'entry';
    }
    return null;
  };
  const resolveLabelGrab = (level: TradingLabelTarget['level'], x: number, y: number) => {
    const { hit } = stagedOrderState.current;
    const chip = { entry: hit.entryCancel, sl: hit.slCancel, tp: hit.tpCancel }[level];
    if (hitCircle(chip, x, y)) {
      return ({ entry: 'entryCancel', sl: 'slCancel', tp: 'tpCancel' } as const)[level];
    }
    return level;
  };
  const cancelActions = {
    entryCancel: () => unstageOrderDraft(),
    slCancel: () => toggleExit('sl', false),
    tpCancel: () => toggleExit('tp', false),
  };
  // Consumes the event as a widget grab/click (stop + prevent = only-on-grab).
  // Returns true when a drag target was claimed.
  const applyGrab = (
    target: StagedGrabTarget,
    event: { stopPropagation(): void; preventDefault(): void; shiftKey?: boolean },
  ): boolean => {
    event.stopPropagation();
    event.preventDefault();
    if (isCancelTarget(target)) {
      cancelActions[target]();
      return false;
    }
    drag = target;
    const stagedOrder = stagedOrderState.current.order;
    setDragSlMoney(stagedOrder?.slMoney);
    setStagedDragging(true);
    const canMoveExits = stagedOrder !== null;
    stagedEntryDrag =
      target === 'entry' && stagedOrder
        ? {
            entry: stagedOrder.entry,
            stopLoss: stagedOrder.stopLoss,
            takeProfit: stagedOrder.takeProfit,
            canMoveExits,
            moveExits: event.shiftKey === true && canMoveExits,
            bandDistances: entryCarriedBand(stagedOrder),
          }
        : null;
    return true;
  };
  // The SL always stays inside the band (units mode is the way to place one without a band). The permanent band labels explain the edges; while one
  // holds the drag it is emphasised, and an empty band explains itself with a transient hint.
  const setClampHint = (hint: string | undefined, edge?: 'near' | 'far') => {
    const state = stagedOrderState.current;
    if (state.slClampHint !== hint || state.slClampEdge !== edge) {
      state.slClampHint = hint;
      state.slClampEdge = edge;
      workspace.chart?.current?.refreshOverlays();
    }
  };
  const applyDrag = (y: number, shiftKey = false) => {
    const { hit } = stagedOrderState.current;
    if (!hit.chartRect || !hit.toPrice) {
      return;
    }
    const clampedY = Math.min(Math.max(y, hit.chartRect.y), hit.chartRect.y + hit.chartRect.height);
    const price = hit.toPrice(clampedY);
    if (!Number.isFinite(price) || price <= 0) {
      return;
    }
    const { digits, tickSize } = stagedOrderState.current;
    const text = ticketPrice(price, digits, tickSize);
    if (drag === 'entry') {
      const snappedPrice = Number(text);
      let nextEntryText = text;
      let nextEntryPrice = snappedPrice;
      const state = stagedOrderState.current;
      const order = state.order;
      if (order && order.orderKindLabel !== 'Stop Limit') {
        const nextKind = resolveStagedDragOrderKind(snappedPrice, order.side, state.quote, state.currentPrice);
        if (nextKind !== undefined) {
          setOrderKind(nextKind);
          if (nextKind === 'market' && state.quote) {
            // A market entry sits on the side's own quote, not on the raw drag price.
            const marketPrice = order.side === 'buy' ? state.quote.ask : state.quote.bid;
            nextEntryText = ticketPrice(marketPrice, digits, tickSize);
            nextEntryPrice = Number(nextEntryText);
          }
        }
      }
      setEntry(nextEntryText);
      const current = stagedEntryDrag;
      if (current?.canMoveExits && shiftKey) {
        current.moveExits = true;
      }
      if (current?.moveExits && Number.isFinite(current.entry) && current.entry > 0) {
        const delta = nextEntryPrice - current.entry;
        const shiftedText = (level: number | null) => {
          if (level === null) {
            return undefined;
          }
          const shifted = level + delta;
          return ticketPrice(
            Number.isFinite(shifted) && shifted > 0 ? shifted : level,
            stagedOrderState.current.digits,
            tickSize,
          );
        };
        // A Limit entry carries its SL band along, so the shifted SL keeps its
        // distance. A Stop Limit sizes from its fixed limit price: keep the shifted SL inside that band.
        let stopLoss = shiftedText(current.stopLoss);
        if (stopLoss !== undefined && order?.orderKindLabel === 'Stop Limit') {
          stopLoss = ticketPrice(clampStopLoss(Number(stopLoss), order.side, order.slBand).price, digits, tickSize);
        }
        const takeProfit = shiftedText(current.takeProfit);
        if (stopLoss !== undefined) {
          setStopLoss(stopLoss);
        }
        if (takeProfit !== undefined) {
          setTakeProfit(takeProfit);
        }
      } else if (current && current.stopLoss !== null) {
        // The band moves with the entry: an SL it leaves behind is pushed along its edge, an SL still inside stays.
        // TP never follows. The held level is remembered so dragging back does not pull the SL back.
        // A market entry carries no band until this drag turns it into a limit or stop order.
        if (current.bandDistances === null && order && order.orderKindLabel !== 'Market') {
          current.bandDistances = entryCarriedBand(order);
        }
        const carriedBand = current.bandDistances;
        const side = order?.side;
        if (carriedBand && side && Number.isFinite(nextEntryPrice)) {
          const sign = side === 'buy' ? -1 : 1;
          const band: StagedSlBand = {
            nearPrice: nextEntryPrice + sign * carriedBand.near,
            farPrice: nextEntryPrice + sign * carriedBand.far,
            empty: false,
            emptyHint: '',
          };
          const held = clampStopLoss(current.stopLoss, side, band);
          if (held.edge) {
            const heldText = ticketPrice(held.price, digits, tickSize);
            current.stopLoss = Number(heldText);
            setStopLoss(heldText);
          }
        }
      }
    } else if (drag === 'sl') {
      const order = stagedOrderState.current.order;
      const band = order?.slBand;
      const held = order ? clampStopLoss(price, order.side, band) : { price, edge: null };
      setClampHint(band?.empty ? band.emptyHint : undefined, held.edge ?? undefined);
      setSlOn(true);
      setStopLoss(held.edge ? ticketPrice(held.price, digits, tickSize) : text);
    } // dragging a handle SETS the level (TV semantics)
    else {
      setTpOn(true);
      setTakeProfit(text);
    }
  };
  const reset = () => {
    setClampHint(undefined);
    if (drag !== null) {
      setStagedDragging(false);
      setDragSlMoney(undefined);
    }
    drag = null;
    stagedEntryDrag = null;
  };
  const endDrag = (event: { pointerId?: number }) => {
    if (!drag) {
      return;
    }
    reset();
    releaseCapture(host, event);
  };
  return {
    get active() {
      return drag !== null;
    },
    resolveGrab,
    resolveLabelGrab,
    applyGrab,
    applyDrag,
    endDrag,
    reset,
  };
}
