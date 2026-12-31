import { useEffect, useRef } from 'react';
import { ErrorNotification } from '../../shared/ui/notification/ErrorNotifications';
import type { TickStoreBroker } from './appSettingsCommands';
import { formatByteSize } from './formatByteSize';
import { StoredTicksBrokerList } from './StoredTicksBrokerList';
import { StoredTicksLimitField } from './StoredTicksLimitField';
import { EMPTY_TICK_STORE_BYTES, useStoredTicks, type StoredTicksState } from './useStoredTicks';

const NO_BROKERS: readonly TickStoreBroker[] = [];

function sizeLine(state: StoredTicksState, totalBytes: number): string {
  if (state.phase === 'reading') {
    return 'Reading size…';
  }
  if (state.phase === 'failed') {
    return 'Size: unavailable';
  }
  return `Size: ${formatByteSize(totalBytes)}`;
}

/** App Settings -> MT5 setup: the disk space stored ticks take per broker, with buttons that clear them. */
export function StoredTicksSection() {
  const { state, totalBytes, clearing, error, clearBroker, clearAll, reload } = useStoredTicks();
  const clearAllButton = useRef<HTMLButtonElement>(null);
  const focusedBroker = useRef<string | null>(null);

  useEffect(() => {
    const focusedServer = focusedBroker.current;
    if (focusedServer === null) {
      return;
    }
    if (state.phase === 'ready' && state.brokers.some((broker) => broker.server === focusedServer)) {
      return;
    }
    focusedBroker.current = null;
    if (document.activeElement === document.body) {
      clearAllButton.current?.focus();
    }
  }, [state]);

  const canClearAll = totalBytes > EMPTY_TICK_STORE_BYTES && clearing === null;
  const clearingAll = clearing?.kind === 'all';
  const brokers = state.phase === 'ready' ? state.brokers : NO_BROKERS;

  return (
    <>
      <h3>Stored ticks</h3>
      <p aria-live="polite" className="settings-stored-ticks-size">
        {sizeLine(state, totalBytes)}
      </p>
      {brokers.length > 0 && (
        <StoredTicksBrokerList
          brokers={brokers}
          clearing={clearing}
          onClearBroker={clearBroker}
          onFocusBroker={(server) => {
            focusedBroker.current = server;
          }}
        />
      )}
      <button
        ref={clearAllButton}
        type="button"
        className="settings-clear-ticks-button"
        aria-disabled={!canClearAll}
        onClick={clearAll}
      >
        {clearingAll ? 'Clearing…' : 'Clear all stored ticks'}
      </button>
      <p className="settings-hint">
        Ticks of past days are kept on this device, so charts built from ticks open without downloading them again. A
        broker lists all of its accounts together. Clearing deletes no chart, drawing or setting.
      </p>
      <StoredTicksLimitField onApplied={reload} />
      {error && <ErrorNotification message={error} />}
    </>
  );
}
