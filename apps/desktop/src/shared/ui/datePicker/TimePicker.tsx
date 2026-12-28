import { useId } from 'react';
import { ClockIcon } from '../icons/ClockIcon';
import { SelectList, type SelectOption } from '../select/SelectList';
import { PickerField, type PickerFieldOwnProps, type PickerPopup } from './PickerField';
import { timeSlots } from './timeOfDay';

const DEFAULT_TOGGLE_LABEL = 'Choose time';
const PLACEHOLDER = 'HH:MM';
/** The list offers every half hour, which covers the clock times fields read and stays short enough to scan. */
const SLOT_MINUTES = 30;

/** Every slot of the list, built once because the list never changes. */
const TIME_SLOTS: readonly SelectOption[] = timeSlots(SLOT_MINUTES).map((slot) => ({
  value: slot,
  label: slot,
}));

/** The popup a time field opens: the half-hour list, marked on the field's text and named by the field's toggle. */
function TimeSlotsPopup({ anchorRef, value, onChoose, onClose, toggleId }: PickerPopup) {
  const listId = useId();

  return (
    <SelectList
      id={listId}
      buttonId={toggleId}
      options={TIME_SLOTS}
      value={value}
      anchorRef={anchorRef}
      onChoose={onChoose}
      onClose={onClose}
      listClassName="time-picker-list"
    />
  );
}

/**
 * An app-styled time field, in place of the native `<input type="time">` whose clock popup the operating system
 * draws. The text is the value: every keystroke reaches `onChange` exactly as typed, so the owner keeps its own
 * validation. The toggle, or Alt+ArrowDown in the field, opens a list of every half hour on the typed time; choosing
 * a slot writes its `HH:MM` text through `onChange`.
 */
export function TimePicker({ toggleLabel = DEFAULT_TOGGLE_LABEL, className, ...field }: PickerFieldOwnProps) {
  return (
    <PickerField
      {...field}
      className={className ? `time-picker-input ${className}` : 'time-picker-input'}
      placeholder={PLACEHOLDER}
      toggleLabel={toggleLabel}
      popupKind="listbox"
      icon={<ClockIcon className="date-picker-toggle-icon" />}
      Popup={TimeSlotsPopup}
    />
  );
}
