/**
 * Startup of the shared bridge state: `settled` answers whether that state could be read. A chart waits for it
 * before it reads the shared stores, so a chart mounted long after startup still reads the state the shared
 * startup applied.
 *
 * Settling hands each joined chart its state synchronously, before it returns: React flushes store updates in a
 * microtask, so an await between the shared writes and a chart's writes would let a render show a connected
 * bridge without candles, and the loading screen would flash over the chart.
 */
export interface BridgeStartup {
  readonly settled: Promise<boolean>;
  /**
   * `onReady` receives the chart's state once startup settled available and the read answered, synchronously
   * from `settle` when both already hold. The returned function leaves: `onReady` is then never called.
   */
  join<State>(read: Promise<State>, onReady: (state: State) => void): () => void;
  /** Resolves once every read joined so far answered or failed, so one failing chart never holds up the app. */
  joinedReads(): Promise<void>;
  /** Only the first call decides; unavailable hands nothing over. */
  settle(runtimeAvailable: boolean): void;
}

interface StartupJoin {
  readonly answered: Promise<void>;
  handOver(): void;
}

export function createBridgeStartup(): BridgeStartup {
  let resolveSettled: ((runtimeAvailable: boolean) => void) | undefined;
  const settled = new Promise<boolean>((resolve) => {
    resolveSettled = resolve;
  });
  let startupAvailable: boolean | undefined;
  const joins = new Set<StartupJoin>();

  return {
    settled,
    settle(runtimeAvailable) {
      if (startupAvailable !== undefined) {
        return;
      }
      startupAvailable = runtimeAvailable;
      resolveSettled?.(runtimeAvailable);
      // A copy, so a chart joining or leaving from a hand-over cannot change what this settle reaches.
      for (const joined of [...joins]) {
        joined.handOver();
      }
    },
    join<State>(read: Promise<State>, onReady: (state: State) => void) {
      // Wrapped, so a read that answered `undefined` still counts as answered.
      let readState: { value: State } | undefined;
      let handedOver = false;
      let left = false;

      const handOver = () => {
        if (left || handedOver || !readState || startupAvailable !== true) {
          return;
        }
        handedOver = true;
        onReady(readState.value);
      };

      const answered = read.then(
        (state) => {
          readState = { value: state };
          handOver();
        },
        () => {
          // A failed read hands over nothing: the chart that made it reports the failure itself.
        },
      );

      const startupJoin: StartupJoin = { answered, handOver };
      joins.add(startupJoin);
      return () => {
        joins.delete(startupJoin);
        left = true;
      };
    },
    joinedReads() {
      return Promise.all([...joins].map((joined) => joined.answered)).then(() => undefined);
    },
  };
}
