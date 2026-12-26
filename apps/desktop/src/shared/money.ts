import type { BrokerSymbol, RiskSide } from './bridge/types';

export type AccountMoneyBasis = {
  currency: string;
  currencyDigits?: number;
  tickSize: number;
  tickValueProfit: number;
  tickValueLoss: number;
};

/** Display estimates only; broker quotes remain authoritative for sizing. */
export function accountMoneyBasis(
  instrument: BrokerSymbol | undefined,
  currency: string | undefined,
  currencyDigits = 2,
): AccountMoneyBasis | undefined {
  if (!instrument || !currency?.trim() || instrument.tickValueCurrency !== currency) {
    return undefined;
  }
  const tickSize = Number(instrument.tickSize);
  const tickValueProfit = Number(instrument.tickValueProfit);
  const tickValueLoss = Number(instrument.tickValueLoss);
  if (![tickSize, tickValueProfit, tickValueLoss].every((value) => Number.isFinite(value) && value > 0)) {
    return undefined;
  }
  return { currency, currencyDigits, tickSize, tickValueProfit, tickValueLoss };
}

/** Account-currency loss per 1.0 of price movement per lot: the rate `estimateLevelMoney` applies to losing levels. */
export function lossPerPriceUnitPerLot(money: AccountMoneyBasis): number {
  return money.tickValueLoss / money.tickSize;
}

export function estimateLevelMoney(
  entry: number,
  level: number,
  volume: number,
  side: RiskSide,
  money: AccountMoneyBasis,
): number | undefined {
  if (
    ![entry, level, volume, money.tickSize, money.tickValueProfit, money.tickValueLoss].every(
      (value) => Number.isFinite(value) && value > 0,
    ) ||
    (side !== 'buy' && side !== 'sell')
  ) {
    return undefined;
  }
  const move = level - entry;
  const ticks = (side === 'buy' ? move : -move) / money.tickSize;
  // A losing move is priced by the loss tick value, a winning one by the profit tick value.
  const amount = (Math.min(ticks, 0) * money.tickValueLoss + Math.max(ticks, 0) * money.tickValueProfit) * volume;
  return Number.isFinite(amount) ? amount : undefined;
}

export function currencyFractionDigits(digits: number | undefined): number {
  const requested = digits ?? 2;
  return Number.isInteger(requested) && requested >= 0 && requested <= 8 ? requested : 2;
}
