import { isPositiveFinite, parsePositiveNumber } from '../../../shared/finiteNumber';
import { currencyFractionDigits } from '../../../shared/money';
import type { RiskUnitsMode, UnitsMode } from './unitsMode';

export const MAX_RISK_PERCENT = 100;

export function equityAllocationIssue(value: string): string | undefined {
  const percent = parsePositiveNumber(value);
  return percent === undefined || percent > MAX_RISK_PERCENT
    ? 'Equity allocation must be greater than 0 and at most 100%.'
    : undefined;
}

export function clampRiskPercentInput(value: string): string {
  const percent = Number(value);
  if (!Number.isFinite(percent)) {
    return '';
  }
  return percent < 0 || percent > MAX_RISK_PERCENT ? String(Math.min(MAX_RISK_PERCENT, Math.max(0, percent))) : value;
}

export type OrderRiskBasis = {
  riskMode: RiskUnitsMode;
  /** Display budget, rounded to the currency digits in percent mode. */
  effectiveRiskAmount: string;
  /** Unrounded budget for sizing-derived guides such as the SL band. */
  sizingRiskAmount: string;
  equityValue: number | undefined;
  riskModeHint: string | undefined;
};

export function deriveOrderRiskBasis({
  unitsMode,
  riskAmount,
  equity,
  equityAllocationPercent = '100',
  currency,
  currencyDigits,
  stagedOnChart,
}: {
  unitsMode: UnitsMode;
  riskAmount: string;
  equity: string | undefined;
  equityAllocationPercent?: string;
  currency: string | undefined;
  currencyDigits?: number;
  stagedOnChart: boolean;
}): OrderRiskBasis {
  const riskMode = unitsMode === 'equity' ? 'equity' : 'money';
  const equityValue = parsePositiveNumber(equity);
  const parsedRisk = Number(riskAmount);
  // Display hint only: native sizing receives the raw percentage and uses Decimal. Only the equity-mode results
  // below surface this estimate; money mode keeps the typed amount.
  const percentRiskValue =
    equityValue !== undefined &&
    equityAllocationIssue(equityAllocationPercent) === undefined &&
    isPositiveFinite(parsedRisk) &&
    parsedRisk <= MAX_RISK_PERCENT
      ? (parsedRisk / 100) * equityValue * (Number(equityAllocationPercent) / 100)
      : undefined;
  const percentRiskAmount = percentRiskValue?.toFixed(currencyFractionDigits(currencyDigits)) ?? '';
  const effectiveRiskAmount = riskMode === 'money' ? riskAmount : percentRiskAmount;
  // Rounding the display estimate can round the budget up (3.7488 -> 3.75); the band must use the unrounded
  // budget the native sizing receives, otherwise its far edge lies beyond the last affordable SL.
  const percentSizingAmount = percentRiskValue === undefined ? '' : String(percentRiskValue);
  const sizingRiskAmount = riskMode === 'money' ? riskAmount : percentSizingAmount;
  let riskModeHint: string | undefined;
  if (riskMode === 'equity' && equityValue === undefined) {
    riskModeHint = stagedOnChart ? 'Account data required' : undefined;
  } else if (riskMode === 'equity' && percentRiskAmount) {
    riskModeHint = `≈ ${percentRiskAmount} ${currency ?? ''}`.trimEnd();
  }
  return { riskMode, effectiveRiskAmount, sizingRiskAmount, equityValue, riskModeHint };
}
