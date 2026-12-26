import type {
  AccountSnapshot,
  BrokerSymbol,
  MarketSnapshot,
  OrderKind,
  RiskPreview,
  RiskSide,
} from '../../../shared/bridge/types';
import { isPositiveFinite } from '../../../shared/finiteNumber';
import { formatSignedMoney } from '../../../shared/format';
import { accountMoneyBasis, estimateLevelMoney } from '../../../shared/money';
import { riskRewardRatio } from '../../../shared/trading/riskReward';
import { orderEntryPrice } from '../pricing/orderEntryPrice';
import type { UnitsMode } from '../sizing/unitsMode';

export interface StagedOrderDisplayInput {
  instrument: BrokerSymbol | undefined;
  account: Pick<AccountSnapshot, 'currency' | 'currencyDigits'> | undefined;
  snapshot: Pick<MarketSnapshot, 'symbol'>;
  riskSide: RiskSide;
  entry: string;
  limitPrice: string;
  orderKind: OrderKind;
  stopLoss: string;
  takeProfit: string;
  slOn: boolean;
  tpOn: boolean;
  effectiveVolume: string;
  unitsMode: UnitsMode;
  riskPreview: RiskPreview | undefined;
  draftVersion: number;
  lastPreview?: RiskPreview;
  /** Auto-sized (risk) volume only: a typed volume is the user's own. */
  volumeManual?: boolean;
  /** Sizing rejected the current draft (e.g. risk below the minimum volume). */
  sizingFailed?: boolean;
}

/** Display estimates only: the chart and ticket share these values, while
 * broker sizing and submission keep their own freshness and execution gates. */
export function deriveStagedOrderDisplay(input: StagedOrderDisplayInput) {
  const currency = input.account?.currency;
  const currencyDigits = input.account?.currencyDigits;
  const entry = orderEntryPrice(input.orderKind, input.entry, input.limitPrice);
  const volume = Number(input.effectiveVolume);
  const money = accountMoneyBasis(input.instrument, currency, currencyDigits);
  const current = input.riskPreview;
  const currentMatches =
    input.unitsMode !== 'units' &&
    current &&
    current.draftVersion === input.draftVersion &&
    current.symbol === input.snapshot.symbol &&
    current.side === input.riskSide &&
    current.volume === input.effectiveVolume &&
    current.currency === currency;
  const preview = currentMatches ? current : input.lastPreview;
  const previewMatches =
    preview &&
    preview.symbol === input.snapshot.symbol &&
    preview.side === input.riskSide &&
    preview.currency === currency;

  // Project the last broker amount onto the edited price and current units.
  // This is a local display estimate; only a new broker response sizes orders.
  const previewAmount = (kind: 'sl' | 'tp'): number | undefined => {
    if (!previewMatches || !preview) {
      return undefined;
    }
    const amount = kind === 'sl' ? -Number(preview.estimatedRisk) : Number(preview.estimatedReward);
    const previousLevel = kind === 'sl' ? preview.stopLoss : preview.takeProfit;
    if (previousLevel == null || (kind === 'tp' && preview.estimatedReward == null)) {
      return undefined;
    }
    const oldDistance = Number(previousLevel) - Number(preview.entry);
    const newDistance = Number(kind === 'sl' ? input.stopLoss : input.takeProfit) - Number(entry);
    const previousVolume = Number(preview.volume);
    // A zero distance divides to a non-finite projection, which the check below rejects.
    if (!Number.isFinite(amount) || !Number.isFinite(oldDistance) || !isPositiveFinite(previousVolume)) {
      return undefined;
    }
    const projected = amount * (newDistance / oldDistance) * (volume / previousVolume);
    return Number.isFinite(projected) ? projected : undefined;
  };

  // In risk modes the volume field only mirrors a successful sizing; after a
  // failure it keeps the default or an older draft's volume, so money priced
  // from it would be unrelated to the user's risk. Show prices only then.
  const sizedVolumeTrusted =
    input.unitsMode === 'units' ||
    input.volumeManual === true ||
    (input.sizingFailed !== true && Boolean(previewMatches && preview && preview.volume === input.effectiveVolume));

  const levelAmount = (price: string, enabled: boolean): number | undefined => {
    if (!enabled || !money) {
      return undefined;
    }
    return estimateLevelMoney(Number(entry), Number(price), volume, input.riskSide, money);
  };
  // A blank level reads as zero, so the positive check already excludes it.
  const stopSet = input.slOn && isPositiveFinite(Number(input.stopLoss));
  const targetSet = input.tpOn && isPositiveFinite(Number(input.takeProfit));
  let loss: number | undefined;
  if (stopSet && sizedVolumeTrusted) {
    const projected = previewAmount('sl');
    if (projected !== undefined) {
      loss = projected;
    } else {
      loss = levelAmount(input.stopLoss, input.slOn);
    }
  }
  let reward: number | undefined;
  if (targetSet && sizedVolumeTrusted) {
    reward = previewAmount('tp') ?? levelAmount(input.takeProfit, input.tpOn);
  }
  // Risk budget is a ceiling, not the loss for the effective volume. Margin
  // caps can reduce actual exposure well below that ceiling. riskRewardRatio
  // ignores amounts that are missing (NaN), not a loss, or below zero, so the
  // pair is offered as it is.
  const estimate = { estimatedRisk: String(-(loss ?? NaN)), estimatedReward: String(reward ?? NaN) };
  return {
    slMoney: currency && loss !== undefined ? formatSignedMoney(loss, currency, currencyDigits) : undefined,
    tpMoney: currency && reward !== undefined ? formatSignedMoney(reward, currency, currencyDigits) : undefined,
    riskRewardLabel:
      stopSet && targetSet
        ? riskRewardRatio(input.riskSide, entry, input.stopLoss, input.takeProfit, estimate)
        : undefined,
  };
}
