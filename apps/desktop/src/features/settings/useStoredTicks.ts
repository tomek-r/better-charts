import { useEffect, useRef, useState } from 'react';
import { clearBrokerTicks, clearTickStore, loadTickStoreBrokers, type TickStoreBroker } from './appSettingsCommands';

const READ_FAILURE_MESSAGE = 'Could not read the stored ticks.';
const CLEAR_FAILURE_MESSAGE = 'Could not clear the stored ticks.';
export const EMPTY_TICK_STORE_BYTES = 0;

export type ClearingTarget = { readonly kind: 'broker'; readonly server: string } | { readonly kind: 'all' };

export type StoredTicksState =
  | { readonly phase: 'reading' }
  | { readonly phase: 'failed' }
  | { readonly phase: 'ready'; readonly brokers: readonly TickStoreBroker[] };

type StoredTicks = {
  readonly state: StoredTicksState;
  readonly totalBytes: number;
  readonly clearing: ClearingTarget | null;
  readonly error: string | undefined;
  readonly clearBroker: (server: string) => void;
  readonly clearAll: () => void;
};

function failureMessage(failure: unknown, fallback: string): string {
  return typeof failure === 'string' && failure.length > 0 ? failure : fallback;
}

function totalBytesOf(brokers: readonly TickStoreBroker[]): number {
  return brokers.reduce((total, broker) => total + broker.bytes, EMPTY_TICK_STORE_BYTES);
}

/** Reads the stored ticks of every broker and clears one broker or all of them, reading them again after a clear. */
export function useStoredTicks(): StoredTicks {
  const [state, setState] = useState<StoredTicksState>({ phase: 'reading' });
  const [clearing, setClearing] = useState<ClearingTarget | null>(null);
  const [error, setError] = useState<string>();
  const [readAttempt, setReadAttempt] = useState(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let current = true;
    loadTickStoreBrokers().then(
      (brokers) => {
        if (!current) {
          return;
        }
        setState({ phase: 'ready', brokers });
      },
      (failure: unknown) => {
        if (!current) {
          return;
        }
        setState({ phase: 'failed' });
        setError(failureMessage(failure, READ_FAILURE_MESSAGE));
      },
    );
    return () => {
      current = false;
    };
  }, [readAttempt]);

  const totalBytes = state.phase === 'ready' ? totalBytesOf(state.brokers) : EMPTY_TICK_STORE_BYTES;

  async function clearThenReload(target: ClearingTarget, command: () => Promise<void>): Promise<void> {
    setClearing(target);
    setError(undefined);
    try {
      await command();
      if (!mounted.current) {
        return;
      }
      setState({ phase: 'reading' });
      setReadAttempt((attempt) => attempt + 1);
    } catch (failure) {
      if (mounted.current) {
        setError(failureMessage(failure, CLEAR_FAILURE_MESSAGE));
      }
    } finally {
      if (mounted.current) {
        setClearing(null);
      }
    }
  }

  function clearBroker(server: string): void {
    if (clearing !== null) {
      return;
    }
    void clearThenReload({ kind: 'broker', server }, () => clearBrokerTicks(server));
  }

  function clearAll(): void {
    if (totalBytes === EMPTY_TICK_STORE_BYTES || clearing !== null) {
      return;
    }
    void clearThenReload({ kind: 'all' }, clearTickStore);
  }

  return { state, totalBytes, clearing, error, clearBroker, clearAll };
}
