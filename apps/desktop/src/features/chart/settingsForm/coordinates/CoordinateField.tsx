import type { HTMLInputTypeAttribute } from 'react';
import type { CoordinateFieldName } from './coordinateText';

/** The keyboard a field asks for on a touch device: decimals for a price, digits for a bar slot. */
type FieldInputMode = 'decimal' | 'numeric';

/** How each field of an anchor is shown: its name in the accessible label and the input it uses. */
const FIELD_INPUTS: Readonly<
  Record<
    CoordinateFieldName,
    {
      readonly title: string;
      readonly type: HTMLInputTypeAttribute;
      readonly step?: number;
      readonly inputMode?: FieldInputMode;
    }
  >
> = {
  date: { title: 'date', type: 'date' },
  // One-minute steps and no seconds: MT5's lowest timeframe is M1, so an anchor is a whole minute.
  time: { title: 'time', type: 'time', step: 60 },
  price: { title: 'price', type: 'text', inputMode: 'decimal' },
  // A bar slot is a whole number of bars from the oldest loaded one, so its field takes only digits.
  bar: { title: 'bar', type: 'number', step: 1, inputMode: 'numeric' },
};

export interface CoordinateFieldProps {
  /** The anchor the field belongs to, e.g. `#2`; it prefixes the accessible label. */
  readonly rowLabel: string;
  readonly name: CoordinateFieldName;
  readonly value: string;
  readonly invalid: boolean;
  readonly onChange: (text: string) => void;
}

/** One field of an anchor: a date, a time of day (both UTC), a decimal price or a whole bar slot. */
export function CoordinateField({ rowLabel, name, value, invalid, onChange }: CoordinateFieldProps) {
  const { title, type, step, inputMode } = FIELD_INPUTS[name];
  return (
    <input
      className={
        name === 'bar' ? 'drawing-settings-control drawing-settings-coordinate-bar' : 'drawing-settings-control'
      }
      type={type}
      step={step}
      inputMode={inputMode}
      autoComplete="off"
      aria-label={`${rowLabel} ${title}`}
      aria-invalid={invalid}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
