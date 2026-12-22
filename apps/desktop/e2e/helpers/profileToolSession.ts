import { expect } from '@playwright/test';
import { createFakeMarketDataPort } from './fakeMarketDataPort';
import { createFakeToolHost, oneMinuteBars } from './fakeToolHost';
import { FixedRangeProfileTool } from '../../src/features/tools/fixedRangeProfile/fixedRangeProfileTool';

/** The range kind a profile tool measures with. */
type ProfileRangeKind = ConstructorParameters<typeof FixedRangeProfileTool>[1];

/** The records a profile tool exports for its drawings. */
type ProfileToolRecords = ReturnType<FixedRangeProfileTool['drawings']['exportRecords']>;

/** A profile tool wired to a fake host and a fake market data port. */
export interface ProfileToolSession {
  market: ReturnType<typeof createFakeMarketDataPort>;
  fakeHost: ReturnType<typeof createFakeToolHost>;
  tool: FixedRangeProfileTool;
}

export function createProfileToolSession(kind: ProfileRangeKind): ProfileToolSession {
  const market = createFakeMarketDataPort();
  const fakeHost = createFakeToolHost(market.port);
  const tool = new FixedRangeProfileTool(fakeHost.host, kind);
  return { market, fakeHost, tool };
}

/**
 * Restores exported records into a session whose series has no bars yet and then loads the first
 * bars: nothing may be requested before the bars arrive, and one profile follows the first bar
 * change.
 */
export function importRecordsBeforeBars(session: ProfileToolSession, records: ProfileToolRecords): void {
  session.fakeHost.barSeries.bars = [];
  session.tool.drawings.importRecords(records);
  expect(session.market.requests).toEqual([]);

  session.fakeHost.barSeries.bars = oneMinuteBars();
  session.tool.barsChanged();
  expect(session.market.requests).toHaveLength(1);
}
