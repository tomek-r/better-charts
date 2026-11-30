import { formatVolume, normalizedPrice } from '../../../../shared/format';
import type { AccountMoneyBasis } from '../../../../shared/money';
import type { OpenPosition, PendingOrder, PortfolioSnapshot } from '../../../../shared/bridge/types';
import { partialCloseLimits } from '../../../../shared/trading/partialCloseVolume';
import { levelMoneyText, pnlMoneyText } from './moneyLabels';
import { orderOverlayId } from './overlayIds';
import type { OrderLine, PositionLine, PositionOverlayState } from './positionOverlayTypes';

/** `buy_limit`, `sell_stop_limit`, … — compiled once, not per order line. */
const ORDER_TYPE = /^(buy|sell)_(limit|stop|stop_limit)$/;

function chartPrice(value?: string | null) {
  const normalized = normalizedPrice(value);
  if (normalized === null) {
    return undefined;
  }
  const price = Number(normalized);
  return Number.isFinite(price) && price > 0 ? price : undefined;
}

export function toPositionLine(
  item: OpenPosition,
  money?: AccountMoneyBasis,
  accountCurrency = money?.currency,
  currencyDigits = money?.currencyDigits,
): PositionLine | null {
  if (item.side !== 'buy' && item.side !== 'sell') {
    return null;
  }
  const side = item.side;
  const entry = Number(item.priceOpen);
  const quantity = Number(item.volume);
  if (!Number.isFinite(entry) || entry <= 0 || !Number.isFinite(quantity) || quantity <= 0) {
    return null;
  }
  const level = (raw?: string | null, profit?: string | null) => {
    const price = chartPrice(raw);
    if (price !== undefined && profit != null) {
      const amount = pnlMoneyText(profit, accountCurrency, currencyDigits);
      if (amount !== undefined) {
        return amount;
      }
    }
    return price !== undefined && money ? levelMoneyText(entry, price, quantity, side, money) : undefined;
  };
  return {
    id: item.positionId || item.ticket,
    side,
    volume: formatVolume(item.volume),
    entry,
    stopLoss: chartPrice(item.stopLoss),
    takeProfit: chartPrice(item.takeProfit),
    pnl: pnlMoneyText(item.profit, accountCurrency, currencyDigits),
    slMoney: level(item.stopLoss, item.stopLossProfit),
    tpMoney: level(item.takeProfit, item.takeProfitProfit),
  };
}
export function toOrderLine(
  item: PendingOrder,
  money?: AccountMoneyBasis,
  accountCurrency = money?.currency,
  currencyDigits = money?.currencyDigits,
): OrderLine | null {
  const match = ORDER_TYPE.exec(item.orderType);
  const price = Number(item.priceOpen);
  if (!match || !Number.isFinite(price) || price <= 0) {
    return null;
  }
  const quantity = item.volumeCurrent || item.volumeInitial;
  if (!Number.isFinite(Number(quantity)) || Number(quantity) <= 0) {
    return null;
  }
  const side = match[1] as PositionLine['side'];
  const volume = Number(quantity);
  let type: string;
  if (match[2] === 'limit') {
    type = 'LIMIT';
  } else if (match[2] === 'stop') {
    type = 'STOP';
  } else {
    type = 'STOP LIMIT';
  }
  const level = (raw?: string | null, profit?: string | null) => {
    const levelPrice = chartPrice(raw);
    if (levelPrice !== undefined && profit != null) {
      const amount = pnlMoneyText(profit, accountCurrency, currencyDigits);
      if (amount !== undefined) {
        return amount;
      }
    }
    return levelPrice !== undefined && money ? levelMoneyText(price, levelPrice, volume, side, money) : undefined;
  };
  return {
    id: item.orderId,
    side,
    price,
    quantity: formatVolume(quantity),
    label: type,
    stopLoss: chartPrice(item.stopLoss),
    takeProfit: chartPrice(item.takeProfit),
    slMoney: level(item.stopLoss, item.stopLossProfit),
    tpMoney: level(item.takeProfit, item.takeProfitProfit),
  };
}
/** Marks the line whose chip offers ▾ — the same capability + limits rule as the portfolio row. */
function withPartialClose(item: OpenPosition, line: PositionLine | null, available: boolean): PositionLine | null {
  return line && partialCloseLimits(item, available) ? { ...line, partialClose: true } : line;
}

/** The painted content of a position line: two lines are the same when every one of these matches. */
const POSITION_LINE_FIELD_MAP: Record<keyof PositionLine, true> = {
  id: true,
  side: true,
  volume: true,
  entry: true,
  stopLoss: true,
  takeProfit: true,
  pnl: true,
  kindLabel: true,
  slMoney: true,
  tpMoney: true,
  partialClose: true,
};
const POSITION_LINE_FIELDS = Object.keys(POSITION_LINE_FIELD_MAP) as (keyof PositionLine)[];

/** The painted content of an order line: two lines are the same when every one of these matches. */
const ORDER_LINE_FIELD_MAP: Record<keyof OrderLine, true> = {
  id: true,
  side: true,
  price: true,
  quantity: true,
  label: true,
  stopLoss: true,
  takeProfit: true,
  slMoney: true,
  tpMoney: true,
};
const ORDER_LINE_FIELDS = Object.keys(ORDER_LINE_FIELD_MAP) as (keyof OrderLine)[];

/** Whether two replace-style line lists paint the same content, row by row and field by field. */
function sameLines<T>(current: readonly T[], next: readonly T[], fields: readonly (keyof T)[]): boolean {
  return (
    current.length === next.length &&
    current.every((row, index) => fields.every((field) => row[field] === next[index][field]))
  );
}
// Source of truth: replace-style re-sync into OUR overlay (features/chart/engine/trading/positionOverlay.ts). The library's built-in trading overlay is deliberately NEVER fed — chart.setPositions()/setOrders() stay empty, so it paints nothing and its drag hit-testing falls through to pan. Returns true when the painted content changed (or a drag preview was dropped) so the caller can repaint.
export function syncPositionOverlay(
  state: PositionOverlayState,
  portfolio: PortfolioSnapshot | undefined,
  symbol: string | undefined,
  digits: number,
  money?: AccountMoneyBasis,
  accountCurrency = money?.currency,
  currencyDigits = money?.currencyDigits,
  partialCloseAvailable = false,
): boolean {
  const positions =
    !portfolio || !symbol
      ? []
      : portfolio.positions
          .filter((item) => item.symbol === symbol)
          .map((item) =>
            withPartialClose(item, toPositionLine(item, money, accountCurrency, currencyDigits), partialCloseAvailable),
          )
          .filter((item): item is PositionLine => item !== null);
  const orders =
    !portfolio || !symbol
      ? []
      : portfolio.orders
          .filter((item) => item.symbol === symbol)
          .map((item) => toOrderLine(item, money, accountCurrency, currencyDigits))
          .filter((item): item is OrderLine => item !== null);
  const changed =
    state.digits !== digits ||
    state.drag !== null ||
    !sameLines(state.positions, positions, POSITION_LINE_FIELDS) ||
    !sameLines(state.orders, orders, ORDER_LINE_FIELDS);
  state.positions = positions;
  state.orders = orders;
  state.digits = digits;
  state.money = money;
  // Drag preview policy: it SURVIVES syncs (the old snap-back to the snapshot
  // mid-drag was the SL/TP flicker) and settles INVISIBLY the moment the
  // synced level equals the dragged price (the modify payload rounded to the
  // instrument digits). A rejected modify drops it via runCloseCancel.
  const drag = state.drag;
  if (drag) {
    let level: number | undefined;
    if (drag.kind === 'order') {
      level = orders.find((item) => item.id === drag.id)?.price;
    } else {
      const position = positions.find((item) => item.id === drag.id);
      const order = orders.find((item) => orderOverlayId(item.id) === drag.id);
      level =
        drag.kind === 'sl' ? (position?.stopLoss ?? order?.stopLoss) : (position?.takeProfit ?? order?.takeProfit);
    }
    if (level !== undefined && level === Number(drag.price.toFixed(digits))) {
      state.drag = null;
    }
  }
  return changed;
}
