import { formatSignedMoney, MINUS_SIGN } from '../../../../shared/format';
import { estimateLevelMoney, type AccountMoneyBasis } from '../../../../shared/money';
import type { RiskSide } from '../../../../shared/bridge/types';
import type { PnlDisplayUnit } from './tradingDisplayOptions';

/** A points P&L that is this close to a whole point prints without decimals. */
const POINTS_ROUNDING_TOLERANCE = 0.05;

/** Account-currency display estimates shared by live and staged labels. */
export function levelMoneyText(
  entry: number,
  level: number,
  volume: number,
  side: RiskSide,
  money: AccountMoneyBasis,
): string | undefined {
  const value = estimateLevelMoney(entry, level, volume, side, money);
  return value === undefined ? undefined : formatSignedMoney(value, money.currency, money.currencyDigits);
}
/** Signed money P&L in the ACCOUNT currency, the levelMoneyText format
 *  ("−6.63 USD" / "+1.04 USD") so the P&L box reads exactly like SL/TP money. */
export function pnlMoneyText(
  profit: string | undefined,
  currency: string | undefined,
  currencyDigits?: number,
): string | undefined {
  if (profit === undefined || profit.trim() === '' || !currency) {
    return undefined;
  }
  const value = Number(profit);
  if (!Number.isFinite(value)) {
    return undefined;
  }
  return formatSignedMoney(value, currency, currencyDigits);
}

/** '+', MINUS_SIGN or nothing in front of a signed P&L body. */
function signedValue(value: number, body: string): string {
  if (value < 0) {
    return `${MINUS_SIGN}${body}`;
  }
  if (value > 0) {
    return `+${body}`;
  }
  return body;
}

/** Distance from the entry to `target` in points, e.g. "+12 pts" / "−4.5 pts". */
export function signedPointsText(entry: number, target: number, side: RiskSide, pointSize: number): string | undefined {
  if (!Number.isFinite(entry) || !Number.isFinite(target) || !Number.isFinite(pointSize) || pointSize <= 0) {
    return undefined;
  }
  const raw = (side === 'buy' ? target - entry : entry - target) / pointSize;
  const magnitude = Math.abs(raw);
  const whole = Math.round(magnitude);
  const body = Math.abs(magnitude - whole) < POINTS_ROUNDING_TOLERANCE ? String(whole) : magnitude.toFixed(1);
  return `${signedValue(raw, body)} pts`;
}

/** Distance from the entry to `target` in percent of the entry, e.g. "−0.05%". */
export function signedPercentText(entry: number, target: number, side: RiskSide): string | undefined {
  if (!Number.isFinite(entry) || entry <= 0 || !Number.isFinite(target)) {
    return undefined;
  }
  const percent = ((side === 'buy' ? target - entry : entry - target) / entry) * 100;
  return `${signedValue(percent, Math.abs(percent).toFixed(2))}%`;
}

/** The P&L text for the unit the display options ask for; money text passes through untouched. */
export function formatPnlByUnit(
  unit: PnlDisplayUnit,
  moneyText: string | undefined,
  entry: number,
  target: number | undefined,
  side: RiskSide,
  pointSize: number,
): string | undefined {
  if (unit === 'points') {
    return target === undefined ? undefined : signedPointsText(entry, target, side, pointSize);
  }
  if (unit === 'percent') {
    return target === undefined ? undefined : signedPercentText(entry, target, side);
  }
  return moneyText;
}
