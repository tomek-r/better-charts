import { invoke } from '@tauri-apps/api/core';
import type {
  AccountSnapshot,
  BridgeStatus,
  MarketSnapshot,
  PortfolioSnapshot,
  QuoteSnapshot,
} from '../../shared/bridge/types';
import type { ChartBridge } from './chartBridge';

/** What the bridge already holds when the app starts, as the backend sent it; callers normalize. */
export async function fetchSharedBridgeState() {
  const [status, account, portfolio] = await Promise.all([
    invoke<BridgeStatus>('get_bridge_status'),
    invoke<AccountSnapshot | null>('get_account_snapshot'),
    invoke<PortfolioSnapshot | null>('get_portfolio_snapshot'),
  ]);
  return { status, account, portfolio };
}

/**
 * The chart's share of what the bridge holds at startup: the market snapshot and the quote of the
 * symbol it shows, both through the chart's bridge, since each chart owns its market and its quote.
 */
export async function fetchChartBridgeState(chartBridge: ChartBridge) {
  const [market, quote] = await Promise.all([
    chartBridge.invoke<MarketSnapshot>('get_market_snapshot'),
    chartBridge.invoke<QuoteSnapshot | null>('get_quote_snapshot'),
  ]);
  return { market, quote };
}
