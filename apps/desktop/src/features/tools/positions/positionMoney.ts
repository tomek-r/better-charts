import type { BrokerSymbol } from '../../../shared/bridge/types';
import { accountMoneyBasis, currencyFractionDigits, lossPerPriceUnitPerLot } from '../../../shared/money';
import { isPositiveNumber } from './positionLevels';
import type { PositionPrices } from './positionLevels';

/** The account currency a position's money is shown in, its rates per 1.0 of price per lot, and its volume step. */
export type PositionMoneyRates = {
  readonly currency: string;
  readonly currencyDigits: number;
  readonly profitRate: number;
  readonly lossRate: number;
  readonly volumeStep: number;
};

/** Whether a risk is a share of the account in percent or an amount of the account's money. */
export type PositionRiskBasis = 'percent' | 'money';

/** The risk a position is sized from: a share in percent, or an amount of account money. */
export type PositionRisk = {
  readonly basis: PositionRiskBasis;
  readonly value: number;
};

/** What a position is sized from: the prices bracketing it, the account behind it and the money it may lose. */
export type PositionSizing = {
  readonly entry: number;
  readonly stop: number;
  readonly accountSize: number;
  readonly leverage: number;
  readonly riskMoney: number;
};

/** Slack in whole volume steps: a quotient that is a whole number of steps keeps its step despite float noise. */
const STEP_ROUNDING_SLACK = 1e-9;

/** Digits a whole number of volume steps keeps: every broker step survives, the float noise does not. */
const VOLUME_SIGNIFICANT_DIGITS = 15;

/** The rates a position's money is priced at, from the broker symbol's tick values and its volume step. */
export function positionMoneyRates(
  instrument: BrokerSymbol | undefined,
  currency: string | undefined,
  currencyDigits = 2,
): PositionMoneyRates | undefined {
  const digits = currencyFractionDigits(currencyDigits);
  const basis = accountMoneyBasis(instrument, currency, digits);
  if (instrument === undefined || basis === undefined) {
    return undefined;
  }
  const rates: PositionMoneyRates = {
    currency: basis.currency,
    currencyDigits: digits,
    profitRate: basis.tickValueProfit / basis.tickSize,
    lossRate: lossPerPriceUnitPerLot(basis),
    volumeStep: Number(instrument.volumeStep),
  };
  return [rates.profitRate, rates.lossRate, rates.volumeStep].every(isPositiveNumber) ? rates : undefined;
}

/** The account money a position may lose: a share of the account in percent, or the money itself, never more. */
export function riskAmount(accountSize: number, risk: PositionRisk): number | undefined {
  if (!isPositiveNumber(accountSize) || !isPositiveNumber(risk.value)) {
    return undefined;
  }
  if (risk.basis !== 'percent' && risk.basis !== 'money') {
    return undefined;
  }
  const committed = risk.basis === 'percent' ? (accountSize * risk.value) / 100 : risk.value;
  return Math.min(accountSize, committed);
}

/** Whole volume steps a quantity fits into, a whole number of steps staying whole despite float noise. */
function volumeSteps(quantity: number, volumeStep: number): number | undefined {
  if (!isPositiveNumber(quantity)) {
    return undefined;
  }
  const steps = quantity / volumeStep;
  return Number.isFinite(steps) ? Math.floor(steps + Math.max(1, steps) * STEP_ROUNDING_SLACK) : undefined;
}

/** The lots a whole number of volume steps stands for, without the float noise of the product. */
function lotAmount(steps: number, volumeStep: number): number {
  return Number((steps * volumeStep).toPrecision(VOLUME_SIGNIFICANT_DIGITS));
}

/**
 * The lots a position opens: the smaller of the risk amount over the stop's loss per lot and the lots the
 * leverage affords, rounded down to the broker's volume step.
 */
export function positionQuantity(sizing: PositionSizing, rates: PositionMoneyRates): number | undefined {
  const { entry, stop, accountSize, leverage, riskMoney } = sizing;
  if (![entry, stop, accountSize, leverage, riskMoney].every(isPositiveNumber)) {
    return undefined;
  }
  if (![rates.lossRate, rates.volumeStep].every(isPositiveNumber)) {
    return undefined;
  }
  const priceDistance = Math.abs(entry - stop);
  if (!isPositiveNumber(priceDistance)) {
    return undefined;
  }
  const riskLimited = riskMoney / (priceDistance * rates.lossRate);
  const leverageLimited = (leverage * accountSize) / (entry * rates.lossRate);
  const steps = volumeSteps(Math.min(riskLimited, leverageLimited), rates.volumeStep);
  return steps === undefined || steps < 1 ? undefined : lotAmount(steps, rates.volumeStep);
}

/**
 * The account money a move from the entry to `level` makes: the distance the move covers in the position's
 * favour, priced at the profit rate for a gain and the loss rate for a loss.
 */
export function moveMoney(
  prices: PositionPrices,
  level: number,
  quantity: number,
  rates: PositionMoneyRates,
): number | undefined {
  if (![prices.entry, level, quantity, rates.profitRate, rates.lossRate].every(isPositiveNumber)) {
    return undefined;
  }
  const favourDistance = prices.side === 'long' ? level - prices.entry : prices.entry - level;
  const rate = favourDistance >= 0 ? rates.profitRate : rates.lossRate;
  const money = favourDistance * quantity * rate;
  return Number.isFinite(money) ? money : undefined;
}

/** The account size after the move from the entry to `level` settles its money. */
export function accountAfterLevel(
  accountSize: number,
  prices: PositionPrices,
  level: number,
  quantity: number,
  rates: PositionMoneyRates,
): number | undefined {
  if (!isPositiveNumber(accountSize)) {
    return undefined;
  }
  const money = moveMoney(prices, level, quantity, rates);
  if (money === undefined || !Number.isFinite(accountSize + money)) {
    return undefined;
  }
  return accountSize + money;
}
