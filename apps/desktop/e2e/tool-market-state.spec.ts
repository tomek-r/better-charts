import { expect, test } from '@playwright/test';
import { createStore } from 'zustand/vanilla';
import { createToolMarketState } from '../src/features/chart/workspace/toolMarketState';
import type { AccountSnapshot, BrokerSymbol } from '../src/shared/bridge/types';

/**
 * The market state the workspace makes for a chart's tools: the broker's description of the symbol on
 * screen and the account's currency, read off the session's stores, and the repaint that keeps what a
 * tool paints in step with them while no quote arrives.
 */

const SHOWN_SYMBOL = 'EURUSD';
const OTHER_SYMBOL = 'GBPUSD';

/** A broker symbol carrying only the symbol it describes, the one field these cases read. */
function symbolOf(symbol: string): BrokerSymbol {
  return { symbol } as unknown as BrokerSymbol;
}

/** An account snapshot carrying only the currency and the digits money is written with. */
function accountOf(currency: string, currencyDigits: number | undefined): AccountSnapshot {
  return { currency, currencyDigits } as unknown as AccountSnapshot;
}

/** The two plain stores of a session that has reported no instrument and no account yet. */
function storesOf() {
  return {
    market: createStore<{ instrument: BrokerSymbol | undefined }>(() => ({ instrument: undefined })),
    account: createStore<{ account: AccountSnapshot | undefined }>(() => ({ account: undefined })),
  };
}

test('a tool reads the instrument of the symbol on screen', () => {
  const stores = storesOf();
  const market = createToolMarketState(stores, () => SHOWN_SYMBOL);
  expect(market.instrument()).toBeUndefined();
  const shownInstrument = symbolOf(SHOWN_SYMBOL);
  stores.market.setState({ instrument: shownInstrument });
  expect(market.instrument()).toBe(shownInstrument);
});

test("another symbol's instrument is refused until the shown symbol's own arrives", () => {
  const stores = storesOf();
  let shownSymbol = SHOWN_SYMBOL;
  const market = createToolMarketState(stores, () => shownSymbol);
  stores.market.setState({ instrument: symbolOf(SHOWN_SYMBOL) });
  shownSymbol = OTHER_SYMBOL;
  expect(market.instrument()).toBeUndefined();
  const shownInstrument = symbolOf(OTHER_SYMBOL);
  stores.market.setState({ instrument: shownInstrument });
  expect(market.instrument()).toBe(shownInstrument);
});

test('a tool reads no account money until an account arrives', () => {
  const stores = storesOf();
  const market = createToolMarketState(stores, () => SHOWN_SYMBOL);
  expect(market.accountMoney()).toBeUndefined();
  stores.account.setState({ account: accountOf('USD', 2) });
  expect(market.accountMoney()).toEqual({ currency: 'USD', currencyDigits: 2 });
  stores.account.setState({ account: accountOf('EUR', undefined) });
  expect(market.accountMoney()).toEqual({ currency: 'EUR', currencyDigits: undefined });
});

test('the chart repaints when the instrument or the account money changes', () => {
  const stores = storesOf();
  const market = createToolMarketState(stores, () => SHOWN_SYMBOL);
  let repaints = 0;
  market.watch(() => {
    repaints += 1;
  });
  // Another symbol's instrument describes nothing on screen, so there is nothing to repaint for.
  stores.market.setState({ instrument: symbolOf(OTHER_SYMBOL) });
  expect(repaints).toBe(0);
  stores.market.setState({ instrument: symbolOf(SHOWN_SYMBOL) });
  expect(repaints).toBe(1);
  // A refreshed description of the same symbol can carry other digits, so it repaints too.
  stores.market.setState({ instrument: symbolOf(SHOWN_SYMBOL) });
  expect(repaints).toBe(2);
  stores.account.setState({ account: accountOf('USD', 2) });
  expect(repaints).toBe(3);
  stores.account.setState({ account: accountOf('USD', 2) });
  expect(repaints).toBe(3);
  stores.account.setState({ account: accountOf('USD', 3) });
  expect(repaints).toBe(4);
  stores.account.setState({ account: accountOf('EUR', 3) });
  expect(repaints).toBe(5);
});

test('the chart stops repainting once the subscription stops', () => {
  const stores = storesOf();
  const market = createToolMarketState(stores, () => SHOWN_SYMBOL);
  let repaints = 0;
  const stop = market.watch(() => {
    repaints += 1;
  });
  stores.market.setState({ instrument: symbolOf(SHOWN_SYMBOL) });
  expect(repaints).toBe(1);
  stop();
  stores.market.setState({ instrument: symbolOf(SHOWN_SYMBOL) });
  stores.account.setState({ account: accountOf('USD', 2) });
  expect(repaints).toBe(1);
});
