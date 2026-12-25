import type { TickStoreBroker } from './appSettingsCommands';
import { formatByteSize } from './formatByteSize';
import type { ClearingTarget } from './useStoredTicks';

type StoredTicksBrokerListProps = {
  readonly brokers: readonly TickStoreBroker[];
  readonly clearing: ClearingTarget | null;
  readonly onClearBroker: (server: string) => void;
  readonly onFocusBroker: (server: string) => void;
};

/** The stored ticks of every broker server, each row clearable on its own. */
export function StoredTicksBrokerList({ brokers, clearing, onClearBroker, onFocusBroker }: StoredTicksBrokerListProps) {
  const clearInFlight = clearing !== null;
  return (
    <ul aria-label="Stored ticks by broker" className="settings-stored-ticks-brokers">
      {brokers.map((broker) => {
        const clearingBroker = clearing?.kind === 'broker' && clearing.server === broker.server;
        return (
          <li key={broker.server} className="settings-stored-ticks-broker">
            <span className="settings-stored-ticks-server" title={broker.server}>
              {broker.server}
            </span>
            <span className="settings-stored-ticks-broker-size">{formatByteSize(broker.bytes)}</span>
            <button
              type="button"
              className="settings-clear-ticks-button"
              aria-label={`Clear stored ticks of ${broker.server}`}
              aria-disabled={clearInFlight}
              onClick={() => onClearBroker(broker.server)}
              onFocus={() => onFocusBroker(broker.server)}
            >
              {clearingBroker ? 'Clearing…' : 'Clear'}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
