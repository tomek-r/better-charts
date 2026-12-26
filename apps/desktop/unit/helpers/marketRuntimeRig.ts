import type { BrokerSymbol } from '../../src/shared/bridge/types';
import { brokerSymbolOf } from './tradingData';

/**
 * The metadata the host sends for `symbol` ahead of its window. Every field is stated here, so a case that
 * compares it reads each value; `changes` names only what a case sets apart from these EURUSD-like values.
 */
export function hostSymbolOf(symbol: string, changes: Partial<BrokerSymbol> = {}): BrokerSymbol {
  return brokerSymbolOf({
    symbol,
    description: `${symbol} instrument`,
    volumeMin: '0.01',
    volumeMax: '100',
    volumeStep: '0.01',
    digits: 5,
    tickSize: '0.00001',
    pointSize: '0.00001',
    contractSize: '100000',
    tickValueProfit: undefined,
    tickValueLoss: undefined,
    tickValueCurrency: undefined,
    stopsLevel: 0,
    freezeLevel: 0,
    tradeMode: 4,
    fillingMode: 1,
    expirationMode: 1,
    orderMode: 1,
    tradeExecution: 1,
    ...changes,
  });
}
