/** Minimum gap between two quote writes to the store: a feed slower than this never queues a frame. */
export const QUOTE_FRAME_MS = 16;

/**
 * The leading edge of the quote coalescing window: a quote arriving at least `QUOTE_FRAME_MS` after the
 * last write goes to the store at once, so a feed at or under the window writes straight through instead
 * of scheduling a trailing frame that flushes nothing. A faster burst defers to the one trailing frame
 * the caller schedules for it.
 */
export class QuoteGate {
  private lastWriteAt = -Infinity;

  /** Whether a quote arriving at `now` (ms) is written now instead of waiting for the trailing frame. */
  allowsWrite(now: number): boolean {
    return now - this.lastWriteAt >= QUOTE_FRAME_MS;
  }

  /** Records a write at `now` (ms), opening the window the next quote has to wait out. */
  wrote(now: number): void {
    this.lastWriteAt = now;
  }

  /** Forgets the last write, so the first quote of another window writes at once. */
  reset(): void {
    this.lastWriteAt = -Infinity;
  }
}
