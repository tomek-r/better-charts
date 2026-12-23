import type { ProfileResult } from '../../../../shared/bridge/types';
import type { MarketDataPort, ProfileRequestParams } from '../../../bridge/marketDataPort';
import type { ChartToolHost } from '../../../chart/engine/tools/toolContract';
import type { ExpectedFixedRangeProfile, FixedRangeProfileState } from '../profileState';
import { currentQuoteTimeMs } from '../currentQuoteTimeMs';
import type { FixedRangeProfileRange } from '../fixedRangeProfileRange';
import { DEFAULT_TICKS_PER_ROW, DEFAULT_VALUE_AREA_PERCENT, IN_FLIGHT_SAFETY_MS } from './profileRequestLimits';
import { sameProfileWindow, type ProfileWindow } from './profileWindow';

/** The histogram settings of a profile whose owner supplies none: 1 tick per row and a 70% value area. */
export const DEFAULT_PROFILE_REQUEST_PARAMS: ProfileRequestParams = {
  rowsLayout: { kind: 'ticksPerRow', ticks: DEFAULT_TICKS_PER_ROW },
  valueAreaPercent: DEFAULT_VALUE_AREA_PERCENT,
};
const LIVE_PROFILE_REFRESH_MS = 2000;
/** Two refresh periods: the host's live results replace the reload while they keep coming. */
const LIVE_RESULT_FRESH_MS = 4000;
/** How long the awaited request may stay unanswered before the chart shows a loading spinner. */
export const SLOW_PROFILE_SPINNER_DELAY_MS = 6000;
/** Repaint period of the visible spinner (about 30 fps); no repaints are scheduled while it is hidden. */
const SPINNER_REPAINT_MS = 33;

/**
 * The newest instant the feed has reached: the newest quote, else the newest bar, else `fallbackMs`.
 * Tick and quote times are broker server time. Ticks older than the newest quote are final, but the backend
 * caches a completed raw tick page by its requested end, so a request reaching past the newest tick would be
 * cached as complete and later open-range refreshes would be served that stale page. Historical ranges are unaffected.
 */
function liveEdgeMs(host: ChartToolHost, fallbackMs: number): number {
  const newestBarMs = (host.barSeries.bars.at(-1)?.time ?? 0) * 1000;
  const quoteMs = currentQuoteTimeMs(host) ?? 0;
  return [quoteMs, newestBarMs].find((ms) => ms > 0) ?? fallbackMs;
}

/**
 * The request side of the profile: it asks the market-data port for the ticks
 * behind a committed range, keeps an open range fresh and drops every result that
 * does not belong to the request still awaited. `expected` is the stale guard: every
 * path that abandons a request clears it, and a new request replaces it.
 *
 * `port` is the port of the one drawing this requester belongs to: it may be the bridge
 * itself or the turn-taking queue every drawing shares, which is what keeps the backend
 * to one load at a time.
 *
 * `requestParams` is how the owner supplies the histogram settings (rows layout, value area percent); it is read on
 * every request, so a setting changed between two requests reaches the next one.
 */
export class FixedRangeProfileRequester {
  private expected: ExpectedFixedRangeProfile | undefined;
  private lastSentAt = 0;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private refreshRange: FixedRangeProfileRange | undefined;
  /** When the newest live result arrived; while they keep coming the throttled reload stays away. */
  private lastLiveResultAtMs: number | undefined;
  /** Counts down the slow-load delay of the awaited request, then drives the spinner's repaints. */
  private spinnerTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly unsubscribe: Array<() => void>;

  constructor(
    private readonly host: ChartToolHost,
    private readonly port: MarketDataPort,
    private readonly state: FixedRangeProfileState,
    private readonly committedRange: () => FixedRangeProfileRange | null,
    private readonly requestParams: () => ProfileRequestParams = () => DEFAULT_PROFILE_REQUEST_PARAMS,
  ) {
    this.unsubscribe = [
      port.onTickProfile((profile) => this.acceptProfileResult(profile)),
      port.onTickProfileLive((profile) => this.acceptLiveResult(profile)),
      port.onTickProfileCancelled((event) => {
        if (this.isAwaitedRequest(event)) {
          this.abandonPendingRequest();
        }
      }),
      port.onTickProfileError((event) => {
        if (this.isAwaitedRequest(event)) {
          host.notifyError(event.message);
          this.abandonPendingRequest();
        }
      }),
    ];
  }

  /** Abandons the request in flight: a late result for it is stale from here on. */
  abandonPendingRequest(): void {
    this.expected = undefined;
    this.hideSpinner();
  }

  /**
   * The drawing was hidden: abandon the request in flight and stop refreshing, so nothing reaches
   * the backend until the drawing is shown again.
   */
  suspendRequests(): void {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = undefined;
    this.refreshRange = undefined;
    this.abandonPendingRequest();
  }

  /** The range was deleted: abandon the request and stop the backend work behind it. */
  cancelRequest(): void {
    this.abandonPendingRequest();
    this.port.cancelTickProfile();
  }

  dispose(): void {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = undefined;
    this.hideSpinner();
    for (const release of this.unsubscribe) {
      release();
    }
  }

  requestProfile(range: FixedRangeProfileRange, options: { keepProfile?: boolean } = {}): void {
    const symbol = this.host.currentMarket.symbol();
    if (!symbol) {
      return;
    }
    const { fromMs } = range;
    const requestEnd = Math.min(range.endMs, liveEdgeMs(this.host, range.endMs));
    const nothingToRequest = requestEnd <= fromMs;
    if (nothingToRequest) {
      // Invalidate any in-flight result for the previous range so it cannot be painted for this one.
      this.abandonPendingRequest();
    } else {
      this.registerExpected(symbol, fromMs, requestEnd);
    }
    this.state.range = { fromMs, toMs: nothingToRequest ? range.endMs : requestEnd };
    if (!options.keepProfile) {
      this.state.profile = undefined;
    }
    this.host.requestRepaint();
    if (!nothingToRequest) {
      // A range the live edge cut short is still open, so the host keeps that window live up to the range's end.
      const stillOpen = requestEnd < range.endMs;
      this.port.requestTickProfile({
        symbol,
        fromMs,
        endMs: requestEnd,
        ...(stillOpen ? { liveUntilMs: range.endMs } : {}),
        ...this.requestParams(),
      });
    }
  }

  /**
   * Safety net after a timeframe switch: a request that never settled (its terminal event was lost or came while
   * the old timeframe's data was swapped) is sent again instead of waited for. A loaded profile is left alone.
   */
  renewUnsettledRequest(range: FixedRangeProfileRange): void {
    if (this.expected?.settled) {
      return;
    }
    this.requestProfile(range, { keepProfile: true });
  }

  // Trailing throttle: a range being refreshed changes on every tick, so refreshes coalesce into one request per
  // interval. Always deferred so symbol-change effects run first. The range the chart reported last is remembered;
  // when it runs the chain ends unless the chart still holds that very range (its final refresh arrives after a bar passed the range end), so a deleted or re-placed range is dropped.
  requestThrottledRefresh(reported: FixedRangeProfileRange): void {
    this.refreshRange = reported;
    if (this.refreshTimer !== undefined) {
      return;
    }
    const scheduleRefresh = (delayMs: number) => {
      this.refreshTimer = setTimeout(() => {
        this.refreshTimer = undefined;
        const range = this.committedRange();
        const latest = this.refreshRange;
        if (!range || !latest || range.fromMs !== latest.fromMs || range.endMs !== latest.endMs) {
          return;
        }
        const expected = this.expected;
        const loadInFlight =
          expected !== undefined && !expected.settled && Date.now() - expected.sentAt < IN_FLIGHT_SAFETY_MS;
        if (loadInFlight || this.liveResultsArriving()) {
          scheduleRefresh(LIVE_PROFILE_REFRESH_MS);
          return;
        }
        this.requestProfile(range, { keepProfile: true });
      }, delayMs);
    };
    scheduleRefresh(Math.max(0, this.lastSentAt + LIVE_PROFILE_REFRESH_MS - Date.now()));
  }

  /**
   * Makes this request the awaited one. A request for another range replaces the awaited one, so its slow-load
   * countdown starts from zero; a request for the same placed range (the live edge advanced) continues the
   * unsettled load and keeps the original countdown or spinner.
   */
  private registerExpected(symbol: string, fromMs: number, endMs: number): void {
    const sentAt = Date.now();
    this.lastSentAt = sentAt;
    const previous = this.expected;
    const continuesUnsettledLoad =
      previous !== undefined && !previous.settled && previous.symbol === symbol && previous.fromMs === fromMs;
    this.expected = { symbol, fromMs, endMs, sentAt, settled: false };
    if (!continuesUnsettledLoad) {
      this.startSpinnerCountdown();
    }
  }

  private startSpinnerCountdown(): void {
    this.hideSpinner();
    this.spinnerTimer = setTimeout(() => {
      if (!this.expected || this.expected.settled) {
        return;
      }
      this.state.loadingIndicator = true;
      this.repaintSpinner();
    }, SLOW_PROFILE_SPINNER_DELAY_MS);
  }

  private repaintSpinner(): void {
    this.host.requestRepaint();
    this.spinnerTimer = setTimeout(() => this.repaintSpinner(), SPINNER_REPAINT_MS);
  }

  /** Stops the countdown and the repaint loop, and repaints once if the spinner was showing. */
  private hideSpinner(): void {
    clearTimeout(this.spinnerTimer);
    this.spinnerTimer = undefined;
    if (this.state.loadingIndicator) {
      this.state.loadingIndicator = false;
      this.host.requestRepaint();
    }
  }

  /** The event belongs to the profile request still awaited. */
  private isAwaitedRequest(payload: ProfileWindow): boolean {
    return this.expected !== undefined && sameProfileWindow(payload, this.expected);
  }

  private acceptProfileResult(profile: ProfileResult): void {
    const expected = this.expected;
    if (
      expected === undefined ||
      !this.isAwaitedRequest(profile) ||
      profile.symbol !== this.host.currentMarket.symbol() ||
      profile.complete === undefined
    ) {
      return;
    }
    const painted = this.state.profile;
    // A live result painted while the reload waited or ran may end past its result: the newer painted profile stays,
    // and the settled request ends where the profile now painted ends.
    const paintedEndMs = painted !== undefined && painted.endMs > profile.endMs ? painted.endMs : undefined;
    if (paintedEndMs === undefined) {
      this.state.profile = profile;
    }
    this.expected = { ...expected, endMs: paintedEndMs ?? profile.endMs, settled: true };
    this.hideSpinner();
    this.host.requestRepaint();
  }

  /**
   * A live result continues the window the host holds open: it names the newest tick instant the host folded, so it
   * replaces the painted profile at once. A request that must not show the old profile clears it, so a painted
   * profile is one the live window keeps painting, also while a reload of that window waits or loads; the result must
   * belong to the awaited request's window and stay inside the committed range that requested the live window.
   * Only a settled request's end moves with the paint, so an unsettled reload keeps its own end to match its result.
   */
  private acceptLiveResult(profile: ProfileResult): void {
    const expected = this.expected;
    const range = this.committedRange();
    const painted = this.state.profile;
    if (expected === undefined || painted === undefined || range === null) {
      return;
    }
    if (profile.symbol !== expected.symbol || profile.symbol !== this.host.currentMarket.symbol()) {
      return;
    }
    if (profile.fromMs !== expected.fromMs || profile.endMs <= painted.endMs || profile.endMs > range.endMs) {
      return;
    }
    this.state.profile = profile;
    this.state.range = { fromMs: profile.fromMs, toMs: profile.endMs };
    this.host.requestRepaint();
    // A settled request's end moves with the paint, so the full result of the older window is stale from here on;
    // an unsettled reload keeps its own end, or its result would no longer match.
    if (expected.settled) {
      this.expected = { ...expected, endMs: profile.endMs };
    }
    this.lastLiveResultAtMs = Date.now();
  }

  /** Whether the host is still folding quotes: while it is, the throttled reload waits another period. */
  private liveResultsArriving(): boolean {
    return this.lastLiveResultAtMs !== undefined && Date.now() - this.lastLiveResultAtMs < LIVE_RESULT_FRESH_MS;
  }
}
