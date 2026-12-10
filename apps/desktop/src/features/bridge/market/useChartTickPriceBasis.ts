import { useEffect } from 'react';
import { useBridgeSessionHandles } from '../BridgeSessionProvider';
import type { ChartTickPriceBasis } from './chartTickBarsTransport';

/**
 * Keeps the price a run's tick reads build their bars from at `basis`, and rebuilds the interval on screen when it
 * changes. The choice lives in the session's ref rather than in a run's `ChartTickBars`, because a run may not have
 * published its source yet — and every read that source starts afterwards asks the ref.
 */
export function useChartTickPriceBasis(basis: ChartTickPriceBasis): void {
  const { chartPriceBasisRef, tickBarsRef } = useBridgeSessionHandles();
  useEffect(() => {
    if (chartPriceBasisRef.current === basis) {
      return;
    }
    chartPriceBasisRef.current = basis;
    // The bars on screen were built from the price before this one: the host reads that interval again.
    tickBarsRef.current?.restart();
  }, [basis, chartPriceBasisRef, tickBarsRef]);
}
