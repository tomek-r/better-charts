import { useEffect, useLayoutEffect, useRef } from 'react';
import { HISTORY_BARS } from '../../../shared/bridge/config';
import type { Candle } from '../../../shared/bridge/types';
import type { ChartWorkspaceState } from '../../chart/workspace/useChartWorkspace';
import type { BridgeSessionHandles } from '../BridgeSessionProvider';
import { accountIdentityKey, isSameChartSelection } from '../lastChartSelection/lastChartSelection';
import { saveChartBars, type SavedBarsTarget } from './savedBarsTransport';

type SavedBarsWorkspace = Pick<ChartWorkspaceState, 'chart' | 'chartBridge'>;

const SAVE_PACE_MS = 10_000;

interface BarsToSave {
  target: SavedBarsTarget;
  candles: readonly Candle[];
  newestMs: number;
}

/** The identity of one saved picture: the account, symbol and interval its bars are cached under. */
function savedPictureKeyOf(target: SavedBarsTarget): string {
  return `${target.accountKey}|${target.symbol}|${target.interval}`;
}

function barsToSaveOf(chartRef: ChartWorkspaceState['chart'], session: BridgeSessionHandles): BarsToSave | undefined {
  const symbol = session.currentSymbol.current;
  const interval = session.currentTimeframe.current;
  const chart = chartRef.current;
  if (!symbol || !interval || !chart) {
    return undefined;
  }
  const account = session.stores.account.getState().account;
  const accountKey = accountIdentityKey(account?.accountLogin, account?.brokerServer);
  if (accountKey === undefined) {
    return undefined;
  }
  // At app start the terminal can push the window of its own chart before the
  // saved window is asked for; bars saved under that one would replace the bars
  // the picture is drawn from.
  if (!isSameChartSelection(session.selection.load(accountKey), { symbol, timeframe: interval })) {
    return undefined;
  }
  const candles = chart.newestCandles(HISTORY_BARS);
  const newest = candles[candles.length - 1];
  if (newest === undefined) {
    return undefined;
  }
  return { target: { accountKey, symbol, interval }, candles, newestMs: newest.timeMs };
}

/**
 * Saves the chart's newest bars as a disposable picture, so a reopened chart has something to show at once.
 */
export function useSavedBarsWriter(workspace: SavedBarsWorkspace, session: BridgeSessionHandles, hidden = false): void {
  const { chart, chartBridge } = workspace;
  const warnedRef = useRef(false);
  const lastSavedKeyRef = useRef<string | undefined>(undefined);
  const lastSavedNewestMsRef = useRef<number | undefined>(undefined);
  const lastSavedCountRef = useRef<number | undefined>(undefined);
  const wasHiddenRef = useRef(hidden);
  const saveNowRef = useRef<() => void>(() => undefined);

  useLayoutEffect(() => {
    const reportSaveFailure = (error: unknown): void => {
      if (warnedRef.current) {
        return;
      }
      warnedRef.current = true;
      console.warn('Chart bars could not be saved to the cache:', error);
    };

    const saveBars = (bars: BarsToSave): void => {
      lastSavedKeyRef.current = savedPictureKeyOf(bars.target);
      lastSavedNewestMsRef.current = bars.newestMs;
      lastSavedCountRef.current = bars.candles.length;
      saveChartBars(chartBridge, bars.target, bars.candles).catch(reportSaveFailure);
    };

    // A range scroll republishes the snapshot with the same window, so only bars that differ from the last
    // save are worth the round trip and the cache write.
    const sameSavedPicture = (bars: BarsToSave): boolean =>
      savedPictureKeyOf(bars.target) === lastSavedKeyRef.current &&
      bars.newestMs === lastSavedNewestMsRef.current &&
      bars.candles.length === lastSavedCountRef.current;

    const saveNow = (): void => {
      const bars = barsToSaveOf(chart, session);
      if (bars !== undefined) {
        saveBars(bars);
      }
    };
    saveNowRef.current = saveNow;

    const saveIfChanged = (): void => {
      const bars = barsToSaveOf(chart, session);
      if (bars === undefined || sameSavedPicture(bars)) {
        return;
      }
      saveBars(bars);
    };

    const unsubscribe = session.stores.market.subscribe((state, previous) => {
      if (state.snapshot !== previous.snapshot) {
        saveIfChanged();
      }
    });
    const timer = window.setInterval(saveIfChanged, SAVE_PACE_MS);
    return () => {
      window.clearInterval(timer);
      unsubscribe();
      saveNow();
      saveNowRef.current = () => undefined;
    };
  }, [chart, chartBridge, session]);

  // Flush the newest bars as soon as the tab moves behind another tab, even though it stays mounted.
  useEffect(() => {
    if (hidden && !wasHiddenRef.current) {
      saveNowRef.current();
    }
    wasHiddenRef.current = hidden;
  }, [hidden]);
}
