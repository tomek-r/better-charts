/**
 * Whether the shared bridge state could be read at startup. A chart waits for it before it reads the
 * shared stores, so a chart mounted long after startup still reads the state the shared startup applied.
 *
 * Settling hands each joined chart its state synchronously, before it returns: React flushes store updates
 * in a microtask, so an await between the shared writes and a chart's writes would let a render show a
 * connected bridge without candles, and the loading screen would flash over the chart.
 */
export interface BridgeStartup {
  /** Answers whether the shared state could be read; the first settle decides and later ones change nothing. */
  readonly settled: Promise<boolean>;
  /**
   * Joins a chart with the read of its own state. `onReady` receives that state once startup settled
   * available and the read answered, called synchronously from `settle` when both already hold. The
   * returned function leaves: `onReady` is then never called.
   */
  join<State>(read: Promise<State>, onReady: (state: State) => void): () => void;
  /** Resolves once every read joined so far answered or failed, so one failing chart never holds up the app. */
  joinedReads(): Promise<void>;
  /** Settles startup available or unavailable; only the first call decides, and unavailable hands nothing over. */
  settle(runtimeAvailable: boolean): void;
}

/** One chart's part in startup, from the read it joined with until it leaves or receives its state. */
interface StartupJoin {
  /** Resolves once the read answered or failed; a failed read counts as answered and hands nothing over. */
  readonly answered: Promise<void>;
  /** Hands the chart its state once startup settled available and the read answered, at most once. */
  handOver(): void;
  /** Takes the chart out of startup, so no state reaches it afterwards. */
  leave(): void;
}

function createStartupJoin<State>(
  read: Promise<State>,
  onReady: (state: State) => void,
  isSettledAvailable: () => boolean,
): StartupJoin {
  /** What the read answered with; absent until it answers and after it fails. */
  let readState: { value: State } | undefined;
  let handedOver = false;
  let left = false;

  const handOver = () => {
    if (left || handedOver || !readState || !isSettledAvailable()) {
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

  return {
    answered,
    handOver,
    leave() {
      left = true;
    },
  };
}

export function createBridgeStartup(): BridgeStartup {
  let decide: ((runtimeAvailable: boolean) => void) | undefined;
  const settled = new Promise<boolean>((resolve) => {
    decide = resolve;
  });
  let startupAvailable: boolean | undefined;
  let joins: StartupJoin[] = [];

  return {
    settled,
    settle(runtimeAvailable) {
      if (startupAvailable !== undefined) {
        return;
      }
      startupAvailable = runtimeAvailable;
      decide?.(runtimeAvailable);
      decide = undefined;
      // A copy, so a chart joining or leaving from a hand-over cannot change what this settle reaches.
      for (const join of [...joins]) {
        join.handOver();
      }
    },
    join(read, onReady) {
      const join = createStartupJoin(read, onReady, () => startupAvailable === true);
      joins.push(join);
      return () => {
        joins = joins.filter((joined) => joined !== join);
        join.leave();
      };
    },
    joinedReads() {
      return Promise.all(joins.map((join) => join.answered)).then(() => undefined);
    },
  };
}
