import { useCallback, useEffect, useState } from 'react';

/** How long a picked interval may take to reach the chart before its button shows that it is loading. */
export const SLOW_INTERVAL_MS = 3000;

/** One pick of an interval, with what the chart showed when it was made. */
interface IntervalRequest {
  readonly wire: string;
  readonly symbol: string | undefined;
  /** The chart error at the pick: a new one means the pick failed and nothing is loading any more. */
  readonly chartError: string | undefined;
}

/** What the chart shows now, which settles or abandons a pick. */
interface ShownChart {
  readonly timeframe: string | undefined;
  readonly symbol: string | undefined;
  readonly chartError: string | undefined;
}

/**
 * The interval the user picked that the chart has not drawn yet (`pendingInterval`), and the one it has
 * still not drawn after `SLOW_INTERVAL_MS` (`slowInterval`), with the way to record a pick. The chart's
 * interval only changes once its bars are drawn, so a pick is loading until the shown interval matches
 * it; another symbol or a new chart error abandons it.
 */
export function useSlowIntervalRequest(shown: ShownChart): {
  pendingInterval: string | undefined;
  slowInterval: string | undefined;
  trackRequest: (wire: string) => void;
} {
  const [request, setRequest] = useState<IntervalRequest | null>(null);
  const [slowRequest, setSlowRequest] = useState<IntervalRequest | null>(null);
  const loading =
    request !== null &&
    request.wire !== shown.timeframe &&
    request.symbol === shown.symbol &&
    request.chartError === shown.chartError;

  useEffect(() => {
    if (!loading) {
      return;
    }
    const timer = setTimeout(() => setSlowRequest(request), SLOW_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [loading, request]);

  const { symbol, chartError } = shown;
  const trackRequest = useCallback((wire: string) => setRequest({ wire, symbol, chartError }), [symbol, chartError]);
  return {
    pendingInterval: loading ? request.wire : undefined,
    slowInterval: loading && slowRequest === request ? request.wire : undefined,
    trackRequest,
  };
}
