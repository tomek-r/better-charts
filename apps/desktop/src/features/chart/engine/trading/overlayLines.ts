import { formatVolume, normalizedPrice } from '../../../../shared/format';
import type { AccountMoneyBasis } from '../../../../shared/money';
import type { OpenPosition, PendingOrder, PortfolioSnapshot } from '../../../../shared/bridge/types';
import { partialCloseLimits } from '../../../../shared/trading/partialCloseVolume';
import { samePlainValue } from '../../../../shared/samePlainValue';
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

/**
 * The money label of one exit level of a position or an order: the broker profit text when the level
 * carries one, otherwise the level money at the entry price and quantity the line was built with.
 */
function levelMoneyFor(
  entryPrice: number,
  quantity: number,
  side: PositionLine['side'],
  money: AccountMoneyBasis | undefined,
  accountCurrency: string | undefined,
  currencyDigits: number | undefined,
): (raw?: string | null, profit?: string | null) => string | undefined {
  return (raw?: string | null, profit?: string | null) => {
    const price = chartPrice(raw);
    if (price !== undefined && profit != null) {
      const amount = pnlMoneyText(profit, accountCurrency, currencyDigits);
      if (amount !== undefined) {
        return amount;
      }
    }
    return price !== undefined && money ? levelMoneyText(entryPrice, price, quantity, side, money) : undefined;
  };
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
  const level = levelMoneyFor(entry, quantity, side, money, accountCurrency, currencyDigits);
  return {
    id: item.positionId || item.ticket,
    side,
    volume: formatVolume(item.volume),
    entry,
    currentPrice: chartPrice(item.priceCurrent),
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
  const level = levelMoneyFor(price, volume, side, money, accountCurrency, currencyDigits);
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

/** Whether two replace-style line lists paint the same content, row by row and field by field. */
function sameLines(current: readonly unknown[], next: readonly unknown[]): boolean {
  return samePlainValue(current, next);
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
  pointSize?: number,
): boolean {
  const nextPointSize = pointSize !== undefined && Number.isFinite(pointSize) && pointSize > 0 ? pointSize : undefined;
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
    state.pointSize !== nextPointSize ||
    state.drag !== null ||
    !sameLines(state.positions, positions) ||
    !sameLines(state.orders, orders);
  state.positions = positions;
  state.orders = orders;
  state.digits = digits;
  state.pointSize = nextPointSize;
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
