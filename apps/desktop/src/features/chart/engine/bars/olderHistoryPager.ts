import type { Candle } from '../../../../shared/bridge/types';

/** What the pager reads from and writes to the chart; each member is a live accessor. */
export interface OlderHistoryHost {
  isDestroyed(): boolean;
  /** The pane shows empty space before the oldest bar. */
  isBeforeHistory(): boolean;
  /** Open time of the oldest cached bar in epoch seconds; undefined while there are no bars. */
  oldestBarTimeSeconds(): number | undefined;
  visibleRange(): { from: number; to: number } | null;
  /** The bars the attached indicators need before the first visible bar; 0 when none. */
  warmupBars(): number;
  /** Prepends the page to the bar cache and answers how many bars were added. */
  prependBars(candles: readonly Candle[]): number;
  /** Shifts the pane by the bars added so the visible bars do not move. */
  anchorAfterPrepend(previous: { from: number; to: number } | null, added: number): void;
  /** Told once a page added bars, so whatever reads the whole series catches up. */
  olderBarsAdded(): void;
  /**
   * Told at the very end of every page taken on a living chart, including one that added nothing, so whatever
   * follows this pane reads the history as this page and its answer left it.
   */
  pageTaken(): void;
}

/**
 * Decides when the chart asks for a page of older bars and takes the page in. An indicator's warm-up is
 * history the pane needs as much as the space it shows, so the pane asks while too few bars lie before
 * the first visible one as well as while it shows empty space. Exhaustion is latched here because it is a
 * property of the loaded history, not of the request in flight; a new window is a new history and
 * `resumePaging` clears the latch.
 */
export class OlderHistoryPager {
  /**
   * Set by the session hook: request a page of bars strictly older than this
   * epoch-millisecond boundary. The hook owns the request; the chart only
   * decides that the user revealed a gap worth filling.
   */
  onNeeded?: (beforeMs: number) => void;
  // Set once the broker's page came back short, or a page held nothing older than the cache.
  private exhausted = false;

  constructor(private readonly host: OlderHistoryHost) {}

  /** True once a page came back short or held nothing older, so no page is left to ask for. */
  get ended(): boolean {
    return this.exhausted;
  }

  /**
   * Asks for a page once the pane shows empty space before the oldest bar or holds fewer bars there than
   * the attached indicators warm up over: the warm-up is history the pane needs as much as the space it
   * shows, so a long indicator draws across the whole pane.
   */
  requestIfNeeded(): void {
    if (this.host.isBeforeHistory() || this.warmupBarsMissing()) {
      this.prefetch();
    }
  }

  /** Whether fewer bars lie before the first visible bar than the attached indicators warm up over. */
  private warmupBarsMissing(): boolean {
    const range = this.host.visibleRange();
    return range !== null && this.warmupGapBefore(range) > 0;
  }

  /**
   * The bars the pane lacks before its first visible bar: the empty space it shows plus the warm-up the
   * bars before that bar do not cover. 0 when the pane lacks none or has no visible range.
   */
  olderBarsMissing(): number {
    const range = this.host.visibleRange();
    if (range === null) {
      return 0;
    }
    const firstVisible = Math.floor(range.from);
    const emptySpace = Math.max(0, -firstVisible);
    return emptySpace + this.warmupGapBefore(range);
  }

  /** How many warm-up bars lie before the first visible bar beyond those the pane already holds. */
  private warmupGapBefore(range: { from: number; to: number }): number {
    // Negative means empty space before the oldest bar, which holds no bars at all.
    const barsBeforeView = Math.max(0, Math.floor(range.from));
    return Math.max(0, this.host.warmupBars() - barsBeforeView);
  }

  /**
   * Asks for one older page. The scroll path gates it on a revealed gap or an
   * uncovered warm-up; the idle prefetch calls it directly. Both share the
   * exhaustion latch and the callback's in-flight guard, so they can never
   * double-request.
   */
  prefetch(): void {
    if (this.host.isDestroyed() || this.exhausted) {
      return;
    }
    const oldestTime = this.host.oldestBarTimeSeconds();
    if (oldestTime !== undefined) {
      this.onNeeded?.(oldestTime * 1000);
    }
  }

  /**
   * Prepends a page of older bars and re-anchors the pane so the visible bars do
   * not move. `complete` is the broker's own end-of-history signal.
   */
  append(candles: readonly Candle[], complete: boolean): void {
    if (this.host.isDestroyed()) {
      return;
    }
    const previous = this.host.visibleRange();
    const added = this.host.prependBars(candles);
    if (added > 0) {
      this.host.anchorAfterPrepend(previous, added);
      this.host.olderBarsAdded();
    }
    // A short page ends this history, and so does a page that held nothing
    // older — which is also how a peer that ignored the anchor answers.
    if (!complete || added === 0) {
      this.exhausted = true;
    }
    // Last, so a listener reads the history with this page in it and the latch it may have just set.
    this.host.pageTaken();
  }

  /** A replaced window is a new history: paging may resume where the last series had reached its end. */
  resumePaging(): void {
    this.exhausted = false;
  }
}
