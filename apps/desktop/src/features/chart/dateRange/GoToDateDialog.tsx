import { useId, useState, type SubmitEvent } from 'react';
import { ModalDialog, ModalDialogButton, ModalDialogCloseButton } from '../../../shared/ui/dialog/ModalDialog';
import { DatePicker } from '../../../shared/ui/datePicker/DatePicker';
import { TimePicker } from '../../../shared/ui/datePicker/TimePicker';
import type { ShownRange } from '../engine/viewport/syncedView';
import {
  formatDateTimeInputsInZone,
  parseWallDateTimeToBarSeconds,
  timeZoneSummaryLabel,
  validateCustomRange,
} from './dateRangeModel';

/** The two ways the dialog can go somewhere: a whole range of bars, or one date to jump to. */
type GoToMode = 'range' | 'date';

/** The dialog's tabs, in the order the tablist shows them: the single-date tab opens first. */
const GO_TO_TABS: readonly { readonly mode: GoToMode; readonly label: string }[] = [
  { mode: 'date', label: 'Date' },
  { mode: 'range', label: 'Custom range' },
];

/** What the date tab says when its date field names no day, as an empty date field does. */
const INVALID_DATE = 'Enter a valid date.';

export interface GoToDateDialogProps {
  /** The range the chart shows when the dialog opens, which both tabs start from. */
  readonly initialRange: ShownRange;
  /** The zone the chart draws in, whose wall clock every field of the dialog is written in. */
  readonly zone: string;
  readonly brokerUtcOffsetMinutes: number | null;
  readonly onApplyRange: (range: ShownRange) => void;
  readonly onGoToDate: (timeSeconds: number) => void;
  readonly onClose: () => void;
}

interface DateTimeFieldProps {
  readonly label: string;
  readonly kind: 'date' | 'time';
  readonly value: string;
  readonly onChange: (value: string) => void;
}

/** One labelled date or time field, taking one cell of the dialog's two-column field grid. */
function DateTimeField({ label, kind, value, onChange }: DateTimeFieldProps) {
  const fieldId = useId();
  const toggleLabel = `Choose ${label.toLowerCase()}`;
  return (
    <div className="go-to-date-field">
      <label className="go-to-date-label" htmlFor={fieldId}>
        {label}
      </label>
      {kind === 'date' ? (
        <DatePicker id={fieldId} value={value} toggleLabel={toggleLabel} onChange={onChange} />
      ) : (
        <TimePicker id={fieldId} value={value} toggleLabel={toggleLabel} onChange={onChange} />
      )}
    </div>
  );
}

/**
 * The footer's "Go to" dialog: a custom range of dates to frame, which leaves the timeframe on screen as it is,
 * or one date to jump to. Every field is written in the chart's own zone, the one its axis and footer clock read.
 */
export function GoToDateDialog({
  initialRange,
  zone,
  brokerUtcOffsetMinutes,
  onApplyRange,
  onGoToDate,
  onClose,
}: GoToDateDialogProps) {
  const from = formatDateTimeInputsInZone(initialRange.fromSeconds, zone, brokerUtcOffsetMinutes);
  const to = formatDateTimeInputsInZone(initialRange.toSeconds, zone, brokerUtcOffsetMinutes);
  const panelId = useId();
  const [mode, setMode] = useState<GoToMode>('date');
  const [fromDate, setFromDate] = useState(from.date);
  const [fromTime, setFromTime] = useState(from.time);
  const [toDate, setToDate] = useState(to.date);
  const [toTime, setToTime] = useState(to.time);
  const [targetDate, setTargetDate] = useState(to.date);
  const [targetTime, setTargetTime] = useState(to.time);
  const [error, setError] = useState<string | null>(null);

  const selectMode = (next: GoToMode) => {
    setMode(next);
    setError(null);
  };
  const tabIdOf = (tabMode: GoToMode) => `${panelId}-tab-${tabMode}`;

  const submitRange = () => {
    const fromSeconds = parseWallDateTimeToBarSeconds(fromDate, fromTime, zone, brokerUtcOffsetMinutes, false);
    const toSeconds = parseWallDateTimeToBarSeconds(toDate, toTime, zone, brokerUtcOffsetMinutes, true);
    const check = validateCustomRange(fromSeconds, toSeconds);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    onApplyRange(check.range);
    onClose();
  };

  const submitDate = () => {
    const timeSeconds = parseWallDateTimeToBarSeconds(targetDate, targetTime, zone, brokerUtcOffsetMinutes, false);
    if (timeSeconds === null) {
      setError(INVALID_DATE);
      return;
    }
    onGoToDate(timeSeconds);
    onClose();
  };

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (mode === 'date') {
      submitDate();
      return;
    }
    submitRange();
  };

  return (
    <ModalDialog
      title="Go to"
      size="compact"
      backdropClassName="go-to-date-backdrop"
      onDismiss={onClose}
      onSubmit={submit}
      headerActions={<ModalDialogCloseButton label="Close Go to dialog" onClick={onClose} />}
      footerNote={`Times in ${timeZoneSummaryLabel(zone, brokerUtcOffsetMinutes)}`}
      actions={
        <>
          <ModalDialogButton variant="secondary" type="button" onClick={onClose}>
            Cancel
          </ModalDialogButton>
          <ModalDialogButton variant="primary" type="submit">
            Go to
          </ModalDialogButton>
        </>
      }
    >
      <div className="go-to-date-tabs" role="tablist" aria-label="Go to mode">
        {GO_TO_TABS.map((tab) => (
          <button
            key={tab.mode}
            id={tabIdOf(tab.mode)}
            type="button"
            role="tab"
            className="go-to-date-tab"
            aria-selected={mode === tab.mode}
            aria-controls={panelId}
            onClick={() => selectMode(tab.mode)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div className="go-to-date-body">
        <div id={panelId} className="go-to-date-fields" role="tabpanel" aria-labelledby={tabIdOf(mode)}>
          {mode === 'range' ? (
            <>
              <DateTimeField label="From date" kind="date" value={fromDate} onChange={setFromDate} />
              <DateTimeField label="From time" kind="time" value={fromTime} onChange={setFromTime} />
              <DateTimeField label="To date" kind="date" value={toDate} onChange={setToDate} />
              <DateTimeField label="To time" kind="time" value={toTime} onChange={setToTime} />
            </>
          ) : (
            <>
              <DateTimeField label="Target date" kind="date" value={targetDate} onChange={setTargetDate} />
              <DateTimeField label="Target time" kind="time" value={targetTime} onChange={setTargetTime} />
            </>
          )}
        </div>
        {error !== null ? (
          <p className="go-to-date-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </ModalDialog>
  );
}
