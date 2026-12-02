import type { ReactNode } from 'react';
import {
  SETTING_INPUT_SOURCES,
  type SettingInputDefinition,
  type SettingValue,
} from '../../engine/settings/settingInputs';
import { timeframeOptions } from '../../../../shared/bridge/timeframes';
import { ColorPickerButton } from '../../../../shared/ui/colorPicker/ColorPickerButton';
import { Select, type SelectOption } from '../../../../shared/ui/select/Select';

/** What one field is given: its definition, the draft value, and the ids its label needs. */
export interface SettingInputFieldProps<Kind extends SettingInputDefinition['kind']> {
  readonly definition: Extract<SettingInputDefinition, { kind: Kind }>;
  readonly value: SettingValue;
  readonly onChange: (value: SettingValue) => void;
  /** The control's id, which the field's own label points at. */
  readonly controlId: string;
  /** The id of the tooltip text, when the definition carries one. */
  readonly tooltipId: string | undefined;
  /** Whether the draft value still fails its own kind's rule. */
  readonly invalid: boolean;
  /** Whether the definition's `activeWhen` currently locks the control; its value is kept. */
  readonly disabled: boolean;
}

/**
 * The props of a control that serves several kinds: a union of the per-kind props, which a single kind's
 * own props fit, unlike one props type instantiated with the union of those kinds.
 */
type FieldPropsFor<Kinds extends SettingInputDefinition['kind']> = Kinds extends SettingInputDefinition['kind']
  ? SettingInputFieldProps<Kinds>
  : never;

/** The kinds a drop-down shows: a string with options, plus the three kinds that always list them. */
type ChoiceKind = 'string' | 'enum' | 'source' | 'timeframe';

/** Characters of the `YYYY-MM-DDTHH:mm` a `datetime-local` input shows. */
const DATETIME_LOCAL_LENGTH = 16;
/** Visible lines of a multi-line text input. */
const TEXT_AREA_ROWS = 3;

/** The open list is portalled out of the dialog, so it takes the dialog's size from this class. */
export const SETTINGS_SELECT_LIST_CLASS = 'drawing-settings-select-list';

/** The text a number input shows: empty while the draft holds no number. */
export function numberText(value: SettingValue): string {
  return typeof value === 'number' ? String(value) : '';
}

/** The draft a number input's text makes: an emptied input holds no number. */
export function numberFromInput(text: string): number | '' {
  return text === '' ? '' : Number(text);
}

/** The drop-down choices of options that carry a value and a title, and a reason while one cannot be picked. */
export function titledOptions(
  options: readonly { readonly value: string; readonly title: string; readonly disabledReason?: string }[],
): SelectOption[] {
  return options.map(({ value, title, disabledReason }) => ({
    value,
    label: title,
    disabled: disabledReason !== undefined,
    title: disabledReason,
  }));
}

/** The text a text-like control shows: empty while the draft holds no string. */
export function stringText(value: SettingValue): string {
  return typeof value === 'string' ? value : '';
}

/** The `datetime-local` text of an instant, in UTC: the input shows wall-clock text, the draft keeps ms. */
function timeText(value: SettingValue): string {
  return typeof value === 'number' && Number.isFinite(value)
    ? new Date(value).toISOString().slice(0, DATETIME_LOCAL_LENGTH)
    : '';
}

/** The instant a `datetime-local` text names, read in UTC; an empty or impossible text stays invalid (''). */
function epochMilliseconds(text: string): number | '' {
  const parsed = Date.parse(`${text}Z`);
  return text === '' || Number.isNaN(parsed) ? '' : parsed;
}

/** The choices one drop-down lists, named per kind: the usual chart names for sources and timeframes. */
function choiceOptions(definition: Extract<SettingInputDefinition, { kind: ChoiceKind }>): readonly SelectOption[] {
  if (definition.kind === 'enum') {
    return titledOptions(definition.options);
  }
  if (definition.kind === 'source') {
    return SETTING_INPUT_SOURCES.map((source) => ({ value: source, label: source }));
  }
  if (definition.kind === 'timeframe') {
    return timeframeOptions.map((option) => ({ value: option.wire, label: option.label }));
  }
  return (definition.options ?? []).map((option) => ({ value: option, label: option }));
}

/** The attributes every control carries: its label link, its tooltip and its validity. */
function controlAttributes(props: FieldPropsFor<SettingInputDefinition['kind']>) {
  return {
    id: props.controlId,
    title: props.definition.tooltip,
    'aria-describedby': props.tooltipId,
    'aria-invalid': props.invalid,
    disabled: props.disabled,
  };
}

/**
 * A whole number, a decimal, or a display-only price: bounded and stepped as its definition says. An `int`
 * that lists `options` offers them in a drop-down, which is the only way to pick one of them.
 */
function NumberControl(props: FieldPropsFor<'int' | 'float' | 'price'>) {
  const { definition } = props;
  if (definition.kind === 'int' && definition.options !== undefined) {
    return (
      <Select
        id={props.controlId}
        listClassName={SETTINGS_SELECT_LIST_CLASS}
        title={definition.tooltip}
        describedBy={props.tooltipId}
        invalid={props.invalid}
        disabled={props.disabled}
        options={definition.options.map((option) => ({ value: String(option.value), label: option.title }))}
        value={numberText(props.value)}
        onChange={(next) => props.onChange(Number(next))}
      />
    );
  }
  const bounds = 'minValue' in definition ? definition : undefined;
  return (
    <input
      {...controlAttributes(props)}
      className="drawing-settings-control"
      type="number"
      min={bounds?.minValue}
      max={bounds?.maxValue}
      step={bounds?.step ?? 'any'}
      value={numberText(props.value)}
      onChange={(event) => props.onChange(numberFromInput(event.target.value))}
    />
  );
}

function BoolControl(props: SettingInputFieldProps<'bool'>) {
  return (
    <input
      {...controlAttributes(props)}
      className="drawing-settings-checkbox"
      type="checkbox"
      checked={props.value === true}
      onChange={(event) => props.onChange(event.target.checked)}
    />
  );
}

function TextControl(props: FieldPropsFor<'string' | 'symbol' | 'session'>) {
  return (
    <input
      {...controlAttributes(props)}
      className="drawing-settings-control"
      type="text"
      autoComplete="off"
      spellCheck={false}
      value={stringText(props.value)}
      onChange={(event) => props.onChange(event.target.value)}
    />
  );
}

function TextAreaControl(props: SettingInputFieldProps<'textArea'>) {
  return (
    <textarea
      {...controlAttributes(props)}
      className="drawing-settings-control"
      rows={TEXT_AREA_ROWS}
      value={stringText(props.value)}
      onChange={(event) => props.onChange(event.target.value)}
    />
  );
}

function SelectControl(props: FieldPropsFor<ChoiceKind>) {
  return (
    <Select
      id={props.controlId}
      listClassName={SETTINGS_SELECT_LIST_CLASS}
      title={props.definition.tooltip}
      describedBy={props.tooltipId}
      invalid={props.invalid}
      disabled={props.disabled}
      options={choiceOptions(props.definition)}
      value={stringText(props.value)}
      onChange={props.onChange}
    />
  );
}

/** A `string` input lists its options as a drop-down and is a plain text field without any. */
function StringControl(props: SettingInputFieldProps<'string'>) {
  return props.definition.options === undefined ? <TextControl {...props} /> : <SelectControl {...props} />;
}

/** A colour: the shared swatch button, whose picker also sets its opacity, so a stored alpha suffix survives. */
function ColorControl(props: SettingInputFieldProps<'color'>) {
  return (
    <ColorPickerButton
      id={props.controlId}
      label={props.definition.title}
      describedBy={props.tooltipId}
      color={stringText(props.value)}
      disabled={props.disabled}
      onColorChange={props.onChange}
    />
  );
}

function TimeControl(props: SettingInputFieldProps<'time'>) {
  return (
    <input
      {...controlAttributes(props)}
      className="drawing-settings-control"
      type="datetime-local"
      value={timeText(props.value)}
      onChange={(event) => props.onChange(epochMilliseconds(event.target.value))}
    />
  );
}

/** One field per kind: a new kind is one entry here, and TypeScript refuses a table that misses one. */
export const SETTING_INPUT_FIELDS: {
  readonly [Kind in SettingInputDefinition['kind']]: (props: SettingInputFieldProps<Kind>) => ReactNode;
} = {
  int: NumberControl,
  float: NumberControl,
  price: NumberControl,
  bool: BoolControl,
  string: StringControl,
  textArea: TextAreaControl,
  color: ColorControl,
  source: SelectControl,
  timeframe: SelectControl,
  enum: SelectControl,
  symbol: TextControl,
  session: TextControl,
  time: TimeControl,
};
