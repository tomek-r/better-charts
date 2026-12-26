import type { BrokerSymbol, QuoteSnapshot } from '../../src/shared/bridge/types';
import { brokerSymbolFixture } from './tauriStub';

/** The sizing a US100 spec states explicitly; each spec keeps its own defaults. */
export type Us100Sizes = {
  digits: number;
  tickSize: string;
  pointSize: string;
  stopsLevel: number;
};

export function us100Instrument(sizes: Us100Sizes): BrokerSymbol {
  return brokerSymbolFixture('US100', 'US Tech 100', {
    digits: sizes.digits,
    tickSize: sizes.tickSize,
    pointSize: sizes.pointSize,
    stopsLevel: sizes.stopsLevel,
  });
}

export function us100Quote(bid: string, ask: string): QuoteSnapshot {
  return { symbol: 'US100', timeMs: 0, bid, ask, last: bid, volume: 0, volumeReal: '0', flags: 0 };
}
