import type { MarketDataPort } from '../../../bridge/marketDataPort';
import { TickProfileRequestQueue } from './tickProfileRequestQueue';

/** The queue of one market data port, and the number of tools that hold it. */
interface HeldPortQueue {
  readonly queue: TickProfileRequestQueue;
  holders: number;
}

/** One tool's hold on the queue of its port: the queue it asks through, and the way to give the hold back. */
export interface TickProfileQueueHold {
  readonly queue: TickProfileRequestQueue;
  /** Gives the hold back; the release of the last holder disposes the queue. */
  release(): void;
}

/**
 * Every port has one queue, because the backend computes a single tick profile at a time: two tools with a
 * queue each would cancel one another's loads.
 */
const heldPortQueues = new WeakMap<MarketDataPort, HeldPortQueue>();

/**
 * The queue every tool of that port shares. The first holder creates it and the last one to let go disposes
 * it, so the next holder starts on a fresh queue. Releasing a hold twice releases it once.
 */
export function holdSharedTickProfileQueue(port: MarketDataPort): TickProfileQueueHold {
  const held = takeHold(port);
  let holding = true;
  return {
    queue: held.queue,
    release: () => {
      if (!holding) {
        return;
      }
      holding = false;
      giveBackHold(port, held);
    },
  };
}

function takeHold(port: MarketDataPort): HeldPortQueue {
  const held = heldPortQueues.get(port);
  if (held !== undefined) {
    held.holders += 1;
    return held;
  }
  const created: HeldPortQueue = { queue: new TickProfileRequestQueue(port), holders: 1 };
  heldPortQueues.set(port, created);
  return created;
}

function giveBackHold(port: MarketDataPort, held: HeldPortQueue): void {
  held.holders -= 1;
  if (held.holders > 0) {
    return;
  }
  heldPortQueues.delete(port);
  held.queue.dispose();
}
