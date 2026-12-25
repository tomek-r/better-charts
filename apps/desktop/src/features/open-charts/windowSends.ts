/** The queue a window's sends take their turns in, and the chart the backend last accepted. */
export interface WindowSends {
  /**
   * The chart the backend last accepted, which a refused show goes back to. A layout change and a tab change
   * take their turns in this queue and set this key alike, so neither can overtake the other.
   */
  acceptedKey: string;
  /** Runs `turn` once every turn queued before it has settled. */
  queue(turn: () => Promise<void>): void;
}

/** One window's sends: one turn at a time, in the order the window asked for them. */
export function createWindowSends(acceptedKey: string): WindowSends {
  let sends: Promise<void> = Promise.resolve();
  return {
    acceptedKey,
    queue: (turn) => {
      sends = sends.then(turn);
    },
  };
}

/**
 * Awaits one send and reports a refusal through `onFailed` instead of letting it throw: the answer is what
 * the send gave, or none when it refused.
 */
export async function attemptSend<T>(
  send: () => Promise<T>,
  onFailed: (error: unknown) => void,
): Promise<T | undefined> {
  try {
    return await send();
  } catch (error: unknown) {
    onFailed(error);
    return undefined;
  }
}
