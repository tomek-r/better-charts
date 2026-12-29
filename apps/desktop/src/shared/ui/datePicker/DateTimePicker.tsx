import { DatePicker } from './DatePicker';
import { TimePicker } from './TimePicker';
import { joinDateTime, splitDateTime } from './timeOfDay';

const DATE_NAME_SUFFIX = ' date';
const TIME_NAME_SUFFIX = ' time';

interface DateTimePickerProps {
  readonly value: string;
  /** The value's raw text, `YYYY-MM-DDTHH:MM` once both parts are filled in. */
  readonly onChange: (value: string) => void;
  /** The date field's id, which a `<label htmlFor>` points at. */
  readonly id?: string;
  /** The name the two fields go by, which each of them takes as "… date" and "… time". */
  readonly ariaLabel?: string;
  /** The time field's name where a visible `<label>` names the date field instead. */
  readonly timeAriaLabel?: string;
  /** The id of the text that describes the pair, such as its setting's tooltip. */
  readonly describedBy?: string;
  /** The tooltip both fields show. */
  readonly title?: string;
  readonly className?: string;
  readonly invalid?: boolean;
  /** Whether the fields take no input; their toggles are disabled with them. */
  readonly disabled?: boolean;
}

/**
 * A date field and a time field side by side, in place of the native `<input type="datetime-local">` whose popups
 * the operating system draws. The value is `YYYY-MM-DDTHH:MM`; each edit reports the two parts joined again, so raw
 * text, partial values included, reaches the owner exactly as typed.
 */
export function DateTimePicker({
  value,
  onChange,
  id,
  ariaLabel,
  timeAriaLabel,
  describedBy,
  title,
  className,
  invalid,
  disabled,
}: DateTimePickerProps) {
  const { date, time } = splitDateTime(value);
  const report = (nextDate: string, nextTime: string) => onChange(joinDateTime(nextDate, nextTime));
  const dateName = ariaLabel === undefined ? undefined : `${ariaLabel}${DATE_NAME_SUFFIX}`;
  const timeName = timeAriaLabel ?? (ariaLabel === undefined ? undefined : `${ariaLabel}${TIME_NAME_SUFFIX}`);

  return (
    <div className={`date-time-picker${className ? ` ${className}` : ''}`}>
      <DatePicker
        id={id}
        value={date}
        ariaLabel={dateName}
        describedBy={describedBy}
        title={title}
        invalid={invalid}
        disabled={disabled}
        onChange={(nextDate) => report(nextDate, time)}
      />
      <TimePicker
        value={time}
        ariaLabel={timeName}
        describedBy={describedBy}
        title={title}
        invalid={invalid}
        disabled={disabled}
        onChange={(nextTime) => report(date, nextTime)}
      />
    </div>
  );
}
