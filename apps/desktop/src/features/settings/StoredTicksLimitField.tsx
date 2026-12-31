import { useId } from 'react';
import { ErrorNotification } from '../../shared/ui/notification/ErrorNotifications';
import { useStoredTicksLimit, type StoredTicksLimitPhase } from './useStoredTicksLimit';

type StoredTicksLimitFieldProps = {
  readonly onApplied: () => void;
};

const PLACEHOLDER_BY_PHASE: Record<StoredTicksLimitPhase, string> = {
  reading: 'Reading…',
  failed: 'Unavailable',
  ready: 'No limit',
};

const LIMIT_HINT = 'Leave empty for no limit. Over the limit, the oldest ticks are deleted first.';
const INVALID_HINT = 'Enter a size above 0, or leave it empty for no limit.';

/** App Settings -> Stored ticks: the maximum size the ticks stored on this device may take. */
export function StoredTicksLimitField({ onApplied }: StoredTicksLimitFieldProps) {
  const { phase, text, setText, invalid, canApply, applying, error, apply } = useStoredTicksLimit(onApplied);
  const hintId = useId();
  const ready = phase === 'ready';

  return (
    <>
      <div className="settings-stored-ticks-limit">
        <label className="settings-field">
          <span>Maximum size (GB)</span>
          <input
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder={PLACEHOLDER_BY_PHASE[phase]}
            disabled={!ready}
            readOnly={applying}
            aria-invalid={invalid}
            aria-describedby={hintId}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                apply();
              }
            }}
          />
        </label>
        <button type="button" className="settings-clear-ticks-button" aria-disabled={!canApply} onClick={apply}>
          {applying ? 'Applying…' : 'Apply'}
        </button>
      </div>
      <p id={hintId} className={invalid ? 'settings-error' : 'settings-hint'}>
        {invalid ? INVALID_HINT : LIMIT_HINT}
      </p>
      {error && <ErrorNotification message={error} />}
    </>
  );
}
