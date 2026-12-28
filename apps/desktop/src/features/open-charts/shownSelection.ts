import type { BridgeSession } from '../bridge/bridgeSession';
import { accountIdentityKey } from '../bridge/lastChartSelection/lastChartSelection';
import type { OpenChart } from './openChart';

/** The symbol and interval a chart shows or waits for, and the account it shows them for. */
export interface ShownSelection {
  /** The symbol on screen or asked for; absent while the chart shows none. */
  readonly symbol: string | undefined;
  /** The tick interval the chart owes or is loading, else its market timeframe; absent while it shows none. */
  readonly timeframe: string | undefined;
  /** The account the selection is saved under; absent while nothing is shown or no account is known. */
  readonly accountKey: string | undefined;
}

/** Nothing shown: the selection a window whose active chart shows nothing passes. */
export const NOTHING_SHOWN: ShownSelection = {
  symbol: undefined,
  timeframe: undefined,
  accountKey: undefined,
};

/** `text` when it names something, absent for empty or missing text. */
function filledText(text: string | null | undefined): string | undefined {
  return typeof text === 'string' && text.length > 0 ? text : undefined;
}

/** The symbol `session` shows or waits for: the one picked last, else the one its snapshot holds. */
function shownSymbolOf(session: BridgeSession): string | undefined {
  return filledText(session.targetSymbol.current ?? session.stores.market.getState().snapshot.symbol);
}

/** The interval `session` shows or waits for: the tick interval it owes, the one loading, else its timeframe. */
function shownTimeframeOf(session: BridgeSession): string | undefined {
  const { requestedTickIntervalRef, loadingTimeframeRef } = session;
  return filledText(
    requestedTickIntervalRef.current ??
      loadingTimeframeRef.current ??
      session.stores.market.getState().snapshot.timeframe,
  );
}

/** The key `session`'s account saves selections under, absent while no account is known. */
function accountKeyOf(session: BridgeSession): string | undefined {
  const account = session.stores.account.getState().account;
  return accountIdentityKey(account?.accountLogin, account?.brokerServer);
}

/** The symbol and interval `chart` shows or waits for, and the account key it shows them for. */
export function shownSelectionOf(chart: OpenChart): ShownSelection {
  const session = chart.session;
  const symbol = shownSymbolOf(session);
  const timeframe = shownTimeframeOf(session);
  if (symbol === undefined) {
    return { symbol: undefined, timeframe, accountKey: undefined };
  }
  return { symbol, timeframe, accountKey: accountKeyOf(session) };
}
