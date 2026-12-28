import { useCallback, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ShownRange } from '../engine/viewport/syncedView';
import { DATE_RANGE_PRESETS } from './dateRangeModel';
import { GoToDateDialog, type GoToDateDialogProps } from './GoToDateDialog';
import { useChartDateRange } from './useChartDateRange';

/** The class of a preset button: its own, plus the pressed look while it frames the chart. */
function presetClassName(isActive: boolean): string {
  return isActive ? 'chart-date-range-preset active' : 'chart-date-range-preset';
}

/** A calendar with an arrow out of it: the day the footer's "Go to" button opens. */
function GoToDateIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2" y="3.5" width="9" height="9.5" rx="1.5" />
      <path d="M4.75 2v2.4M8.25 2v2.4M2 7h9" />
      <path d="M11.5 10.5h3M13.1 8.9l1.6 1.6-1.6 1.6" />
    </svg>
  );
}

/** The "Go to" dialog, portalled to the page body so the footer around it can never clip or stack over it. */
function GoToDatePortal(props: GoToDateDialogProps) {
  return createPortal(<GoToDateDialog {...props} />, document.body);
}

/**
 * The left end of the chart footer: the quick ranges that frame a span of the chart under the timeframe that
 * shows it well, and the calendar that opens the "Go to" dialog for a custom range or a single date.
 */
export function ChartDateRangeBar() {
  const {
    activePreset,
    disabled,
    zone,
    brokerUtcOffsetMinutes,
    selectPreset,
    applyCustomRange,
    goToDate,
    currentRangeDefaults,
  } = useChartDateRange();
  // The range the dialog opens on, captured when it opens so the fields stay as they were handed over.
  const [initialRange, setInitialRange] = useState<ShownRange | null>(null);
  const openDialog = useCallback(() => setInitialRange(currentRangeDefaults()), [currentRangeDefaults]);
  const closeDialog = useCallback(() => setInitialRange(null), []);

  return (
    <div className="chart-date-range">
      <div className="chart-date-range-presets" role="group" aria-label="Date range">
        {DATE_RANGE_PRESETS.map((preset) => {
          const isActive = preset.id === activePreset;
          return (
            <button
              key={preset.id}
              type="button"
              className={presetClassName(isActive)}
              aria-pressed={isActive}
              title={preset.title}
              disabled={disabled}
              onClick={() => selectPreset(preset)}
            >
              {preset.label}
            </button>
          );
        })}
      </div>
      <span className="chart-date-range-divider" aria-hidden="true" />
      <button
        type="button"
        className="chart-date-range-goto"
        aria-label="Go to date"
        title="Go to date or custom range"
        disabled={disabled}
        onClick={openDialog}
      >
        <GoToDateIcon />
      </button>
      {initialRange !== null && (
        <GoToDatePortal
          initialRange={initialRange}
          zone={zone}
          brokerUtcOffsetMinutes={brokerUtcOffsetMinutes}
          onApplyRange={applyCustomRange}
          onGoToDate={goToDate}
          onClose={closeDialog}
        />
      )}
    </div>
  );
}
