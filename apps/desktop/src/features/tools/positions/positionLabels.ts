import { levelPercent, rewardRiskRatio } from './positionLevels';
import type { PositionPrices } from './positionLevels';
import { accountAfterLevel, moveMoney, positionQuantity, riskAmount } from './positionMoney';
import type { PositionMoneyRates, PositionRisk } from './positionMoney';
import type { PositionOutcome } from './positionOutcome';

/** The shape a position's labels are written in: the full sentences or the shorter form of the same numbers. */
export type PositionLabelForm = 'normal' | 'compact';

/** What a position's labels are sized from: the account behind it, the risk it may lose and its leverage. */
export type PositionLabelSizing = {
  readonly accountSize: number;
  readonly risk: PositionRisk;
  readonly leverage: number;
};

/** Everything a position's three labels are written from. */
export type PositionLabelInput = {
  readonly prices: PositionPrices;
  readonly priceDigits: number;
  readonly sizing: PositionLabelSizing;
  readonly rates: PositionMoneyRates | undefined;
  readonly outcome: PositionOutcome | undefined;
  readonly currentPrice: number | undefined;
  readonly form: PositionLabelForm;
};

/** Whether the middle label's money is a gain, a loss, or none while it shows no money. */
export type PositionMoneySign = 'gain' | 'loss' | 'none';

/** A position's three labels: its target, its stop and the two lines of its middle label. */
export type PositionLabels = {
  readonly target: string;
  readonly stop: string;
  readonly middleLines: readonly [string, string];
  readonly middleMoney: PositionMoneySign;
};

/** Decimals a level's percent of the entry reads with. */
const PERCENT_DECIMALS = 3;

/** Decimals the risk/reward ratio reads with. */
const RATIO_DECIMALS = 2;

/** The sign a loss is written with, a typographic minus, so a loss never carries a hyphen. */
const LOSS_SIGN = '\u2212';

/** What the middle label says while the broker's tick value is unknown. */
const UNKNOWN_RATES_TEXT = 'Quantity unknown: no broker tick value yet';

/** What the middle label says while the position is too small for one volume step. */
const BELOW_SMALLEST_LOT_TEXT = 'Quantity below the smallest lot';

/** What the middle label says while the position is open before any price arrives to value it at. */
const UNKNOWN_PRICE_TEXT = 'P&L unknown: no price yet';

/** Account money in the currency's own digits, a loss carrying the typographic minus. */
function moneyText(amount: number, currencyDigits: number): string {
  const magnitude = Math.abs(amount).toFixed(currencyDigits);
  return amount < 0 && Number(magnitude) !== 0 ? `${LOSS_SIGN}${magnitude}` : magnitude;
}

/** The lots a label writes, always in lots. */
function lotsText(lots: number): string {
  return `${lots} lots`;
}

/** A middle line that carries the quantity and no money. */
function lotsOnlyLine(lots: number): string {
  return `Qty: ${lotsText(lots)}`;
}

/** The lots a position opens, or undefined while the rates or the sizing leave no quantity to tell. */
function positionLots(input: PositionLabelInput): number | undefined {
  const { prices, sizing, rates } = input;
  if (rates === undefined) {
    return undefined;
  }
  const riskMoney = riskAmount(sizing.accountSize, sizing.risk);
  if (riskMoney === undefined) {
    return undefined;
  }
  return positionQuantity(
    {
      entry: prices.entry,
      stop: prices.stop,
      accountSize: sizing.accountSize,
      leverage: sizing.leverage,
      riskMoney,
    },
    rates,
  );
}

/** The account after a level settles, written in the account's currency, or undefined while it is unknown. */
function accountAmountText(input: PositionLabelInput, level: number, lots: number | undefined): string | undefined {
  const { prices, sizing, rates } = input;
  if (rates === undefined || lots === undefined) {
    return undefined;
  }
  const account = accountAfterLevel(sizing.accountSize, prices, level, lots, rates);
  if (account === undefined) {
    return undefined;
  }
  return `${moneyText(account, rates.currencyDigits)} ${rates.currency}`;
}

/** A target's or a stop's text: its distance and percent, and in normal form the account after it settles. */
function levelText(
  name: 'Target' | 'Stop',
  level: number,
  input: PositionLabelInput,
  lots: number | undefined,
): string | undefined {
  const { prices, priceDigits, form } = input;
  const percent = levelPercent(prices.entry, level);
  if (percent === undefined) {
    return undefined;
  }
  const distance = Math.abs(level - prices.entry).toFixed(priceDigits);
  const measured = `${distance} (${percent.toFixed(PERCENT_DECIMALS)}%)`;
  if (form === 'compact') {
    return measured;
  }
  const amount = accountAmountText(input, level, lots);
  return amount === undefined ? `${name}: ${measured}` : `${name}: ${measured}, Amount: ${amount}`;
}

/** A middle label's first line and the sign of the money it shows, or none while it shows no money. */
interface MiddleFirstLine {
  readonly text: string;
  readonly money: PositionMoneySign;
}

/** A middle line that shows no money, and so takes the no-money card colour. */
function noMoneyLine(text: string): MiddleFirstLine {
  return { text, money: 'none' };
}

/** Whether a money amount is a gain or a loss; zero counts as a gain. */
function moneySignOf(money: number): PositionMoneySign {
  return money < 0 ? 'loss' : 'gain';
}

/** The first middle line once the size is known: its money and lots, or the lots alone before the fill. */
function middleMoneyLine(input: PositionLabelInput, lots: number, rates: PositionMoneyRates): MiddleFirstLine {
  const { prices, outcome, currentPrice, form } = input;
  if (outcome === undefined) {
    return noMoneyLine(lotsOnlyLine(lots));
  }
  const close = outcome.close;
  const exitPrice = close?.price ?? currentPrice;
  if (exitPrice === undefined) {
    return noMoneyLine(`${UNKNOWN_PRICE_TEXT}, ${lotsOnlyLine(lots)}`);
  }
  const money = moveMoney(prices, exitPrice, lots, rates);
  if (money === undefined) {
    return noMoneyLine(lotsOnlyLine(lots));
  }
  const moneyAmount = `${moneyText(money, rates.currencyDigits)} ${rates.currency}`;
  if (form === 'compact') {
    return { text: `${moneyAmount}, ${lotsText(lots)}`, money: moneySignOf(money) };
  }
  const state = close === undefined ? 'Open' : 'Closed';
  return { text: `${state} P&L: ${moneyAmount}, Qty: ${lotsText(lots)}`, money: moneySignOf(money) };
}

/** The middle label's first line: the P&L and quantity, or why the quantity or the price is unknown. */
function middleFirstLine(input: PositionLabelInput, lots: number | undefined): MiddleFirstLine {
  const { rates } = input;
  if (rates === undefined) {
    return noMoneyLine(UNKNOWN_RATES_TEXT);
  }
  if (lots === undefined) {
    return noMoneyLine(BELOW_SMALLEST_LOT_TEXT);
  }
  return middleMoneyLine(input, lots, rates);
}

/** The middle label's second line: the risk/reward ratio, named in normal form and bare in compact form. */
function middleRatioLine(ratio: number, form: PositionLabelForm): string {
  const ratioText = ratio.toFixed(RATIO_DECIMALS);
  return form === 'compact' ? ratioText : `Risk/reward ratio: ${ratioText}`;
}

/**
 * A position's three labels, from its prices, the sizing behind it, the broker's money rates, its outcome and
 * the price it shows while open. Undefined while the prices cannot carry a label.
 */
export function positionLabels(input: PositionLabelInput): PositionLabels | undefined {
  const { prices, form } = input;
  const ratio = rewardRiskRatio(prices.entry, prices.stop, prices.target);
  if (ratio === undefined) {
    return undefined;
  }
  const lots = positionLots(input);
  const target = levelText('Target', prices.target, input, lots);
  const stop = levelText('Stop', prices.stop, input, lots);
  if (target === undefined || stop === undefined) {
    return undefined;
  }
  const middle = middleFirstLine(input, lots);
  return {
    target,
    stop,
    middleLines: [middle.text, middleRatioLine(ratio, form)],
    middleMoney: middle.money,
  };
}
