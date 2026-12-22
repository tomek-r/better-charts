import type { AccountSnapshot, BrokerSymbol } from '../../../shared/bridge/types';
import type { ChartToolAccountMoney } from '../engine/tools/toolContract';

/** The read side of a bridge store: the state it holds and a subscription to its changes. */
export interface MarketFieldStore<State> {
  getState(): State;
  subscribe(listener: () => void): () => void;
}

/** The two session stores a tool's market state comes from: the market's instrument and the account. */
export interface ToolMarketStores {
  market: MarketFieldStore<{ instrument: BrokerSymbol | undefined }>;
  account: MarketFieldStore<{ account: AccountSnapshot | undefined }>;
}

/** The account money a tool displays: the account's currency and the digits it is written with. */
export type AccountMoney = ChartToolAccountMoney;

/** What a tool reads of the market besides its quote, and the repaint it asks for when that changes. */
export interface ToolMarketState {
  /** The broker's description of the symbol on screen; undefined while the store holds another symbol's. */
  instrument(): BrokerSymbol | undefined;
  /** The account's currency and digits; undefined until an account snapshot arrives. */
  accountMoney(): AccountMoney | undefined;
  /**
   * Repaints whenever either reading starts answering something else, including while no quote arrives on a
   * closed market. Returns the stop that ends both store subscriptions.
   */
  watch(repaint: () => void): () => void;
}

/**
 * The instrument of the symbol on screen. Right after a symbol switch the store can still hold the previous
 * symbol's instrument, which describes nothing here and is refused until the shown symbol's own arrives.
 */
function instrumentOfShownSymbol(
  instrument: BrokerSymbol | undefined,
  shownSymbol: string | undefined,
): BrokerSymbol | undefined {
  return instrument?.symbol === shownSymbol ? instrument : undefined;
}

/** The account's currency and digits, as a tool displays them; no account yet leaves them unknown. */
function accountMoneyOf(account: AccountSnapshot | undefined): AccountMoney | undefined {
  if (account === undefined) {
    return undefined;
  }
  return { currency: account.currency, currencyDigits: account.currencyDigits };
}

/** Whether two account money readings write money in the same currency and the same digits. */
function sameAccountMoney(left: AccountMoney | undefined, right: AccountMoney | undefined): boolean {
  return left?.currency === right?.currency && left?.currencyDigits === right?.currencyDigits;
}

/**
 * The market state a tool reads off the session's stores: the shown symbol's instrument and the account's
 * money, both read afresh on every ask so no stale store reading outlives the switch that made it stale.
 */
export function createToolMarketState(
  stores: ToolMarketStores,
  shownSymbol: () => string | undefined,
): ToolMarketState {
  const readInstrument = () => instrumentOfShownSymbol(stores.market.getState().instrument, shownSymbol());
  const readAccountMoney = () => accountMoneyOf(stores.account.getState().account);
  return {
    instrument: readInstrument,
    accountMoney: readAccountMoney,
    watch(repaint: () => void): () => void {
      // What the chart was last told: a store change leaving both readings equal moves nothing on screen.
      let reportedInstrument = readInstrument();
      let reportedAccountMoney = readAccountMoney();
      const repaintOnChange = () => {
        const instrument = readInstrument();
        const accountMoney = readAccountMoney();
        if (instrument === reportedInstrument && sameAccountMoney(accountMoney, reportedAccountMoney)) {
          return;
        }
        reportedInstrument = instrument;
        reportedAccountMoney = accountMoney;
        repaint();
      };
      const stopWatchingMarket = stores.market.subscribe(repaintOnChange);
      const stopWatchingAccount = stores.account.subscribe(repaintOnChange);
      return () => {
        stopWatchingMarket();
        stopWatchingAccount();
      };
    },
  };
}
