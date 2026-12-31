import { useEffect, useState } from 'react';
import { loadTickStoreLimit, saveTickStoreLimit } from './appSettingsCommands';
import { formatLimitGigabytes, parseLimitGigabytes, type LimitEntry } from './storedTicksLimit';
import { useMounted } from './useMounted';
import { failureMessage } from './useStoredTicks';

const READ_FAILURE_MESSAGE = 'Could not read the size limit of the stored ticks.';
const SAVE_FAILURE_MESSAGE = 'Could not save the size limit of the stored ticks.';

export type StoredTicksLimitPhase = 'reading' | 'failed' | 'ready';

export type StoredTicksLimit = {
  readonly phase: StoredTicksLimitPhase;
  readonly text: string;
  readonly setText: (text: string) => void;
  readonly invalid: boolean;
  readonly canApply: boolean;
  readonly applying: boolean;
  readonly error: string | undefined;
  readonly apply: () => void;
};

function parsedBytes(entry: LimitEntry): number | null {
  return entry.kind === 'limit' ? entry.maxBytes : null;
}

/** Reads the stored-ticks size limit, holds the edited text and saves it when the user applies it. */
export function useStoredTicksLimit(onApplied: () => void): StoredTicksLimit {
  const [phase, setPhase] = useState<StoredTicksLimitPhase>('reading');
  const [text, setText] = useState('');
  const [applied, setApplied] = useState<number | null>(null);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string>();
  const mounted = useMounted();

  useEffect(() => {
    let current = true;
    loadTickStoreLimit().then(
      (maxBytes) => {
        if (!current) {
          return;
        }
        setApplied(maxBytes);
        setText(formatLimitGigabytes(maxBytes));
        setPhase('ready');
      },
      (failure: unknown) => {
        if (!current) {
          return;
        }
        setPhase('failed');
        setError(failureMessage(failure, READ_FAILURE_MESSAGE));
      },
    );
    return () => {
      current = false;
    };
  }, []);

  async function applyLimit(maxBytes: number | null): Promise<void> {
    setApplying(true);
    setError(undefined);
    try {
      await saveTickStoreLimit(maxBytes);
      if (!mounted.current) {
        return;
      }
      setApplied(maxBytes);
      setText(formatLimitGigabytes(maxBytes));
      onApplied();
    } catch (failure) {
      if (mounted.current) {
        setError(failureMessage(failure, SAVE_FAILURE_MESSAGE));
      }
    } finally {
      if (mounted.current) {
        setApplying(false);
      }
    }
  }

  const parsedText = parseLimitGigabytes(text);
  const invalid = parsedText.kind === 'invalid';
  const textLimit = parsedBytes(parsedText);
  const appliedLimit = parsedBytes(parseLimitGigabytes(formatLimitGigabytes(applied)));
  const canApply = phase === 'ready' && !applying && !invalid && textLimit !== appliedLimit;

  function apply(): void {
    if (!canApply) {
      return;
    }
    void applyLimit(textLimit);
  }

  return { phase, text, setText, invalid, canApply, applying, error, apply };
}
