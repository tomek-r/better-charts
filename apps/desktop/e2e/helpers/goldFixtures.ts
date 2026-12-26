import type { BrokerSymbol } from '../../src/shared/bridge/types';

/** The fields the gold money-label specs vary; every other field is the shared gold sizing. */
type GoldSymbolFields = Pick<
  BrokerSymbol,
  'symbol' | 'tickSize' | 'pointSize' | 'contractSize' | 'tickValueProfit' | 'tickValueLoss'
>;

/** A gold symbol quoted in PLN. The caller states the fields that differ between specs. */
export function goldBrokerSymbol(fields: GoldSymbolFields): BrokerSymbol {
  return {
    description: 'Gold',
    digits: 2,
    volumeMin: '0.01',
    volumeMax: '100',
    volumeStep: '0.01',
    tradeMode: 4,
    stopsLevel: 0,
    freezeLevel: 0,
    fillingMode: 1,
    orderMode: 127,
    expirationMode: 15,
    tradeExecution: 2,
    tickValueCurrency: 'PLN',
    ...fields,
  };
}
