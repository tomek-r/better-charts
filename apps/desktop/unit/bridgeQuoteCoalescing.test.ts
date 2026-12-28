import { describe, expect, it } from 'vitest';
import { QUOTE_FRAME_MS, QuoteGate } from '../src/features/bridge/market/quoteFrameGate';

interface QuoteArrival {
  readonly atMs: number;
  readonly quote: string;
}

interface QuoteDriveResult {
  /** Quotes written to the store the moment they arrived. */
  readonly immediateWrites: readonly string[];
  /** Trailing frames requested, one per burst that arrived inside the window. */
  readonly frameRequests: number;
  /** The newest quote the pending trailing frame carries, if any. */
  readonly trailingQuote: string | undefined;
}

/** The runtime's quote path in miniature: the gate decides, one pending frame absorbs a burst. */
function driveQuotes(arrivals: readonly QuoteArrival[]): QuoteDriveResult {
  const gate = new QuoteGate();
  const immediateWrites: string[] = [];
  let frameRequests = 0;
  let framePending = false;
  let trailingQuote: string | undefined;
  for (const arrival of arrivals) {
    if (framePending) {
      trailingQuote = arrival.quote;
      continue;
    }
    if (!gate.allowsWrite(arrival.atMs)) {
      framePending = true;
      trailingQuote = arrival.quote;
      frameRequests += 1;
      continue;
    }
    gate.wrote(arrival.atMs);
    immediateWrites.push(arrival.quote);
  }
  return { immediateWrites, frameRequests, trailingQuote };
}

describe('quote coalescing', () => {
  it('writes quotes arriving at least one window apart without scheduling a trailing frame', () => {
    const result = driveQuotes([
      { atMs: 0, quote: 'a' },
      { atMs: QUOTE_FRAME_MS, quote: 'b' },
      { atMs: QUOTE_FRAME_MS * 2 + 1, quote: 'c' },
      { atMs: 1_000, quote: 'd' },
    ]);
    expect(result.frameRequests).toBe(0);
    expect(result.immediateWrites).toEqual(['a', 'b', 'c', 'd']);
    expect(result.trailingQuote).toBeUndefined();
  });

  it('coalesces a burst inside the window into one trailing frame carrying the newest quote', () => {
    const result = driveQuotes([
      { atMs: 1_000, quote: 'a' },
      { atMs: 1_004, quote: 'b' },
      { atMs: 1_008, quote: 'c' },
      { atMs: 1_012, quote: 'd' },
    ]);
    expect(result.frameRequests).toBe(1);
    expect(result.immediateWrites).toEqual(['a']);
    expect(result.trailingQuote).toBe('d');
  });

  it('opens the window at the leading write, so a tick just inside it still coalesces', () => {
    const gate = new QuoteGate();
    expect(gate.allowsWrite(1_000)).toBe(true);
    gate.wrote(1_000);
    expect(gate.allowsWrite(1_000 + QUOTE_FRAME_MS - 1)).toBe(false);
    expect(gate.allowsWrite(1_000 + QUOTE_FRAME_MS)).toBe(true);
  });

  it('writes the first quote of another window at once after a reset', () => {
    const gate = new QuoteGate();
    gate.wrote(1_000);
    gate.reset();
    expect(gate.allowsWrite(1_001)).toBe(true);
  });
});
