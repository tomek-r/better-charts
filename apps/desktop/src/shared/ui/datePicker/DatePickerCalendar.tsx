import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { CaretIcon } from '../icons/CaretIcon';
import { useOutsidePress } from '../popup/useOutsidePress';
import { usePopupPlacement } from '../popup/usePopupPlacement';
import {
  monthOfIso,
  monthWeeks,
  parseIsoDate,
  shiftMonth,
  todayIso,
  type CalendarDay,
  type CalendarMonth,
} from './calendarDates';
import { dayInMonth, initialDayIso, monthTitle, movedIso } from './calendarNavigation';

/** The weekday headings, shortened as a calendar prints them and spelled out for whoever needs the full name. */
const WEEKDAYS = [
  { short: 'Mo', full: 'Monday' },
  { short: 'Tu', full: 'Tuesday' },
  { short: 'We', full: 'Wednesday' },
  { short: 'Th', full: 'Thursday' },
  { short: 'Fr', full: 'Friday' },
  { short: 'Sa', full: 'Saturday' },
  { short: 'Su', full: 'Sunday' },
] as const;

const CALENDAR_LABEL = 'Choose date';
const PREVIOUS_MONTH_LABEL = 'Previous month';
const NEXT_MONTH_LABEL = 'Next month';

/** A week's row key: its dates in order, which no other row of the six repeats. */
function weekKey(week: readonly CalendarDay[]): string {
  return week.map((day) => day.iso).join(' ');
}

interface DatePickerCalendarProps {
  readonly value: string;
  /** The field the calendar hangs under. */
  readonly anchorRef: RefObject<HTMLElement | null>;
  readonly onChoose: (iso: string) => void;
  /** Closes the calendar; `returnFocus` is false when the user pressed elsewhere and focus should stay there. */
  readonly onClose: (returnFocus: boolean) => void;
}

/**
 * The open calendar of a `DatePicker`. It is portalled to the page body and fixed to the window, so no ancestor's
 * overflow clips it. One day button carries the grid's focus: the arrows move a day or a week, Home and End reach
 * the week's ends, the page keys change the shown month with the day kept, and Enter or Space pick the focused day.
 * Escape closes the calendar and hands the focus back to the toggle.
 */
export function DatePickerCalendar({ value, anchorRef, onChoose, onClose }: DatePickerCalendarProps) {
  const calendarRef = useRef<HTMLDivElement>(null);
  const [focusedIso, setFocusedIso] = useState(() => initialDayIso(value));
  const [shownMonth, setShownMonth] = useState<CalendarMonth>(() => monthOfIso(focusedIso));
  // Set by the moves that own the focus; the month arrows leave it on the arrow the user pressed.
  const focusPending = useRef(true);
  usePopupPlacement(anchorRef, calendarRef, { alignment: 'start' });
  useOutsidePress(calendarRef, anchorRef, () => onClose(false));

  useEffect(() => {
    if (!focusPending.current) {
      return;
    }
    focusPending.current = false;
    calendarRef.current?.querySelector<HTMLButtonElement>('[data-focused="true"]')?.focus();
  }, [focusedIso, shownMonth]);

  const moveTo = (iso: string) => {
    focusPending.current = true;
    setFocusedIso(iso);
    setShownMonth(monthOfIso(iso));
  };
  const showMonth = (month: CalendarMonth) => {
    setShownMonth(month);
    setFocusedIso(dayInMonth(month, focusedIso));
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const moved = movedIso(event.key, focusedIso);
    if (moved !== null) {
      event.preventDefault();
      moveTo(moved);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onClose(true);
    } else if (event.key === 'Tab') {
      onClose(false);
    }
  };

  const selectedIso = parseIsoDate(value) === null ? null : value;
  const today = todayIso(new Date());
  const title = monthTitle(shownMonth);

  return createPortal(
    <div
      ref={calendarRef}
      className="date-picker-calendar popup-surface"
      role="dialog"
      aria-label={CALENDAR_LABEL}
      onKeyDown={handleKeyDown}
    >
      <div className="date-picker-calendar-header">
        <button
          type="button"
          className="date-picker-month-button"
          aria-label={PREVIOUS_MONTH_LABEL}
          onClick={() => showMonth(shiftMonth(shownMonth, -1))}
        >
          <CaretIcon className="date-picker-month-icon is-previous" />
        </button>
        <h2 className="date-picker-calendar-title" aria-live="polite">
          {title}
        </h2>
        <button
          type="button"
          className="date-picker-month-button"
          aria-label={NEXT_MONTH_LABEL}
          onClick={() => showMonth(shiftMonth(shownMonth, 1))}
        >
          <CaretIcon className="date-picker-month-icon is-next" />
        </button>
      </div>
      <table className="date-picker-grid" role="grid" aria-label={title}>
        <thead>
          <tr>
            {WEEKDAYS.map((weekday) => (
              <th key={weekday.short} scope="col" abbr={weekday.full} title={weekday.full}>
                {weekday.short}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthWeeks(shownMonth).map((week) => (
            <tr key={weekKey(week)}>
              {week.map((day) => (
                <td
                  key={day.iso}
                  className="date-picker-cell"
                  role="gridcell"
                  aria-selected={day.iso === selectedIso}
                  aria-label={day.iso}
                >
                  <button
                    type="button"
                    className="date-picker-day"
                    aria-label={day.iso}
                    tabIndex={day.iso === focusedIso ? 0 : -1}
                    data-focused={day.iso === focusedIso ? true : undefined}
                    data-today={day.iso === today ? true : undefined}
                    data-outside={day.inMonth ? undefined : true}
                    onClick={() => onChoose(day.iso)}
                  >
                    {day.day}
                  </button>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>,
    document.body,
  );
}
