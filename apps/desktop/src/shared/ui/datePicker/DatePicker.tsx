import { CalendarIcon } from '../icons/CalendarIcon';
import { DatePickerCalendar } from './DatePickerCalendar';
import { PickerField, type PickerFieldOwnProps, type PickerPopup } from './PickerField';

const DEFAULT_TOGGLE_LABEL = 'Choose date';
const PLACEHOLDER = 'YYYY-MM-DD';

/** The popup a date field opens: a calendar on the day the field's text names. */
function DateCalendarPopup({ anchorRef, value, onChoose, onClose }: PickerPopup) {
  return <DatePickerCalendar value={value} anchorRef={anchorRef} onChoose={onChoose} onClose={onClose} />;
}

/**
 * An app-styled date field, in place of the native `<input type="date">` whose calendar popup the operating system
 * draws. The text is the value: every keystroke reaches `onChange` exactly as typed, so the owner keeps its own
 * validation. The toggle, or Alt+ArrowDown in the field, opens a calendar on the value's day; picking a day writes
 * its ISO date through `onChange`.
 */
export function DatePicker({ toggleLabel = DEFAULT_TOGGLE_LABEL, ...field }: PickerFieldOwnProps) {
  return (
    <PickerField
      {...field}
      placeholder={PLACEHOLDER}
      toggleLabel={toggleLabel}
      popupKind="dialog"
      icon={<CalendarIcon className="date-picker-toggle-icon" />}
      Popup={DateCalendarPopup}
    />
  );
}
