import { useEffect, useRef, useState } from 'react';
import { ErrorNotification } from '../../shared/ui/notification/ErrorNotifications';
import { clearTickStore, loadTickStoreSize } from './appSettingsCommands';
import { formatByteSize } from './formatByteSize';

const READ_FAILURE_MESSAGE = 'Could not read the stored ticks.';
const CLEAR_FAILURE_MESSAGE = 'Could not clear the stored ticks.';
const EMPTY_TICK_STORE_BYTES = 0;

type StoredTicksSize = { phase: 'reading' } | { phase: 'failed' } | { phase: 'ready'; bytes: number };

function failureMessage(failure: unknown, fallback: string): string {
  return typeof failure === 'string' && failure.length > 0 ? failure : fallback;
}

function sizeLine(size: StoredTicksSize): string {
  if (size.phase === 'reading') {
    return 'Reading size…';
  }
  if (size.phase === 'failed') {
    return 'Size: unavailable';
  }
  return `Size: ${formatByteSize(size.bytes)}`;
}

/** App Settings -> MT5 setup: the disk space stored ticks take, with a button that clears them. */
export function StoredTicksSection() {
  const [size, setSize] = useState<StoredTicksSize>({ phase: 'reading' });
  const [clearing, setClearing] = useState(false);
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
    loadTickStoreSize().then(
      (bytes) => {
        if (!current) {
          return;
        }
        setSize({ phase: 'ready', bytes });
      },
      (failure: unknown) => {
        if (!current) {
          return;
        }
        setSize({ phase: 'failed' });
        setError(failureMessage(failure, READ_FAILURE_MESSAGE));
      },
    );
    return () => {
      current = false;
    };
  }, [readAttempt]);

  const canClear = size.phase === 'ready' && size.bytes > EMPTY_TICK_STORE_BYTES && !clearing;

  async function clearStoredTicks() {
    setClearing(true);
    setError(undefined);
    try {
      await clearTickStore();
      if (!mounted.current) {
        return;
      }
      setSize({ phase: 'reading' });
      setReadAttempt((attempt) => attempt + 1);
    } catch (failure) {
      if (mounted.current) {
        setError(failureMessage(failure, CLEAR_FAILURE_MESSAGE));
      }
    } finally {
      if (mounted.current) {
        setClearing(false);
      }
    }
  }

  function onClearClick() {
    if (!canClear) {
      return;
    }
    void clearStoredTicks();
  }

  return (
    <>
      <h3>Stored ticks</h3>
      <p aria-live="polite" className="settings-stored-ticks-size">
        {sizeLine(size)}
      </p>
      <button type="button" className="settings-clear-ticks-button" aria-disabled={!canClear} onClick={onClearClick}>
        {clearing ? 'Clearing…' : 'Clear stored ticks'}
      </button>
      <p className="settings-hint">
        Ticks of past days are kept on this device, so charts built from ticks open without downloading them again.
        Clearing them deletes no chart, drawing or setting.
      </p>
      {error && <ErrorNotification message={error} />}
    </>
  );
}
