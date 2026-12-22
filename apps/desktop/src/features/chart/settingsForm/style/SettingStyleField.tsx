import { createElement, useId, type ReactNode } from 'react';
import type { SettingValue, SettingValues } from '../../engine/settings/settingInputs';
import {
  SETTING_STYLE_LINE_STYLES,
  SETTING_STYLE_LINE_WIDTHS,
  settingStyleKey,
  type SettingStyleDefinition,
} from '../../engine/settings/settingStyles';
import { ColorPickerButton } from '../../../../shared/ui/colorPicker/ColorPickerButton';
import type { LineOptions } from '../../../../shared/ui/colorPicker/LineOptionsSection';
import { Select } from '../../../../shared/ui/select/Select';
import { LabelledCheckbox } from '../LabelledCheckbox';
import {
  numberFromInput,
  numberText,
  SETTINGS_SELECT_LIST_CLASS,
  stringText,
  titledOptions,
} from '../inputs/settingInputFields';
import { PlotTypeStyleField } from './PlotTypeStyleField';
import type { SettingStyleFieldProps } from './settingStyleFieldProps';

interface VisibleCheckboxProps {
  readonly title: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (checked: boolean) => void;
}

/** The visible checkbox of a style row, labelled by the style's title. */
function VisibleCheckbox({ title, checked, disabled, onChange }: VisibleCheckboxProps) {
  return (
    <LabelledCheckbox
      className="drawing-settings-style-title"
      checked={checked}
      disabled={disabled}
      onChange={onChange}
    >
      <span>{title}</span>
    </LabelledCheckbox>
  );
}

/** The thickness and dash pattern a line's picker edits; an invalid draft reads as a plain thin solid line. */
function lineOptionsOf(
  id: string,
  values: SettingValues,
  onChange: (key: string, value: SettingValue) => void,
): LineOptions {
  const width = values[settingStyleKey(id, 'width')];
  return {
    dashStyles: SETTING_STYLE_LINE_STYLES,
    dashStyle: SETTING_STYLE_LINE_STYLES.find((style) => style === values[settingStyleKey(id, 'style')]) ?? 'solid',
    onDashStyleChange: (next) => onChange(settingStyleKey(id, 'style'), next),
    thickness: {
      widths: SETTING_STYLE_LINE_WIDTHS,
      width: typeof width === 'number' ? width : SETTING_STYLE_LINE_WIDTHS[0],
      onWidthChange: (next) => onChange(settingStyleKey(id, 'width'), next),
    },
  };
}

type StyleFieldEditing = Pick<
  SettingStyleFieldProps<SettingStyleDefinition['kind']>,
  'values' | 'onChange' | 'disabled'
>;

interface ColorRowProps extends StyleFieldEditing {
  readonly id: string;
  readonly title: string;
  /** The thickness and dash pickers of a line; a plain colour has none. */
  readonly line?: LineOptions;
}

/** A style's visible checkbox and its colour picker, which the checkbox switches off. */
function VisibleColorRow({ id, title, values, onChange, disabled, line }: ColorRowProps) {
  const visible = values[settingStyleKey(id, 'visible')] === true;
  return (
    <>
      <VisibleCheckbox
        title={title}
        checked={visible}
        disabled={disabled}
        onChange={(checked) => onChange(settingStyleKey(id, 'visible'), checked)}
      />
      <ColorPickerButton
        label={`${title} colour`}
        color={stringText(values[settingStyleKey(id, 'color')])}
        disabled={disabled || !visible}
        onColorChange={(color) => onChange(settingStyleKey(id, 'color'), color)}
        line={line}
      />
    </>
  );
}

/** A colour that cannot be hidden: the title stands in for the checkbox and names the picker. */
function TitledColorRow({ id, title, values, onChange, disabled, line }: ColorRowProps) {
  return (
    <>
      <span className="drawing-settings-style-title">{title}</span>
      <ColorPickerButton
        label={title}
        color={stringText(values[settingStyleKey(id, 'color')])}
        disabled={disabled}
        onColorChange={(color) => onChange(settingStyleKey(id, 'color'), color)}
        line={line}
      />
    </>
  );
}

/** A line: a checkbox with its colour picker, or a plain title for the line a drawing always paints. */
function LineStyleField({ definition, values, onChange, disabled }: SettingStyleFieldProps<'line'>) {
  const { id, title } = definition;
  const Row = definition.alwaysVisible === true ? TitledColorRow : VisibleColorRow;
  return (
    <Row
      id={id}
      title={title}
      values={values}
      onChange={onChange}
      disabled={disabled}
      line={lineOptionsOf(id, values, onChange)}
    />
  );
}

interface LevelTextInputProps {
  readonly title: string;
  readonly value: string;
  readonly disabled: boolean;
  readonly onChange: (text: string) => void;
}

/** A level's own text: one single-line input after its value, blank until written. */
function LevelTextInput({ title, value, disabled, onChange }: LevelTextInputProps) {
  return (
    <input
      type="text"
      className="drawing-settings-control drawing-settings-style-level-text"
      aria-label={`${title} text`}
      placeholder="Add text"
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

/**
 * A level: its visible checkbox beside the value its line sits at and the text it carries, then the colour
 * picker — with the thickness and dash pattern of a stroke of its own, when it draws one.
 */
function LevelStyleField({ definition, values, onChange, disabled }: SettingStyleFieldProps<'level'>) {
  const visibleKey = settingStyleKey(definition.id, 'visible');
  const valueKey = settingStyleKey(definition.id, 'value');
  const textKey = settingStyleKey(definition.id, 'text');
  const visible = values[visibleKey] === true;
  const value = values[valueKey];
  const invalid = typeof value !== 'number' || !Number.isFinite(value);
  const line = definition.defaults.width === undefined ? undefined : lineOptionsOf(definition.id, values, onChange);
  return (
    <>
      <span className="drawing-settings-style-title">
        <input
          type="checkbox"
          className="drawing-settings-checkbox"
          checked={visible}
          disabled={disabled}
          aria-label={`Show ${definition.title}`}
          onChange={(e) => onChange(visibleKey, e.target.checked)}
        />
        <input
          type="number"
          className="drawing-settings-control drawing-settings-style-level-value"
          min={definition.minValue}
          max={definition.maxValue}
          step={definition.step ?? 'any'}
          aria-label={definition.title}
          value={numberText(value)}
          disabled={disabled || !visible}
          aria-invalid={invalid}
          onChange={(e) => onChange(valueKey, numberFromInput(e.target.value))}
        />
        {definition.defaults.text === undefined ? null : (
          <LevelTextInput
            title={definition.title}
            value={stringText(values[textKey])}
            disabled={disabled || !visible}
            onChange={(text) => onChange(textKey, text)}
          />
        )}
      </span>
      <ColorPickerButton
        label={`${definition.title} colour`}
        color={stringText(values[settingStyleKey(definition.id, 'color')])}
        disabled={disabled || !visible}
        onColorChange={(color) => onChange(settingStyleKey(definition.id, 'color'), color)}
        line={line}
      />
    </>
  );
}

/** An opacity: its visible checkbox, then the slider its whole percentage is dragged on. */
function OpacityStyleField({ definition, values, onChange, disabled }: SettingStyleFieldProps<'opacity'>) {
  const visibleKey = settingStyleKey(definition.id, 'visible');
  const opacityKey = settingStyleKey(definition.id, 'opacity');
  const rawOpacity = values[opacityKey];
  const visible = values[visibleKey] === true;
  return (
    <>
      <VisibleCheckbox
        title={definition.title}
        checked={visible}
        disabled={disabled}
        onChange={(checked) => onChange(visibleKey, checked)}
      />
      <input
        type="range"
        className="drawing-settings-style-opacity"
        min={0}
        max={100}
        step={1}
        aria-label={`${definition.title} opacity`}
        value={typeof rawOpacity === 'number' ? rawOpacity : definition.defaults.opacity}
        disabled={disabled || !visible}
        onChange={(e) => onChange(opacityKey, Number(e.target.value))}
      />
    </>
  );
}

/** A colour row: with a checkbox when the style can be hidden, a plain title otherwise. */
function ColorStyleField({ definition, values, onChange, disabled }: SettingStyleFieldProps<'color'>) {
  const { id, title } = definition;
  const Row = definition.defaults.visible === undefined ? TitledColorRow : VisibleColorRow;
  return <Row id={id} title={title} values={values} onChange={onChange} disabled={disabled} />;
}

function ToggleStyleField({ definition, values, onChange, disabled }: SettingStyleFieldProps<'toggle'>) {
  const visibleKey = settingStyleKey(definition.id, 'visible');
  return (
    <VisibleCheckbox
      title={definition.title}
      checked={values[visibleKey] === true}
      disabled={disabled}
      onChange={(checked) => onChange(visibleKey, checked)}
    />
  );
}

function NumberStyleField({ definition, values, onChange, disabled }: SettingStyleFieldProps<'number'>) {
  const controlId = useId();
  const value = values[definition.id];
  const invalid = typeof value !== 'number' || !Number.isFinite(value);
  return (
    <>
      <label className="drawing-settings-style-title" htmlFor={controlId}>
        {definition.title}
      </label>
      <input
        id={controlId}
        className="drawing-settings-control drawing-settings-style-number"
        type="number"
        min={definition.minValue}
        max={definition.maxValue}
        step={definition.step ?? 'any'}
        value={numberText(value)}
        disabled={disabled}
        aria-invalid={invalid}
        onChange={(event) => onChange(definition.id, numberFromInput(event.target.value))}
      />
    </>
  );
}

function ChoiceStyleField({ definition, values, onChange, disabled }: SettingStyleFieldProps<'choice'>) {
  const controlId = useId();
  return (
    <>
      <label className="drawing-settings-style-title" htmlFor={controlId}>
        {definition.title}
      </label>
      <Select
        id={controlId}
        listClassName={SETTINGS_SELECT_LIST_CLASS}
        options={titledOptions(definition.options)}
        value={stringText(values[definition.id])}
        disabled={disabled}
        onChange={(value) => onChange(definition.id, value)}
      />
    </>
  );
}

/**
 * One field per style kind: a new kind is one entry here, and TypeScript refuses a table that misses one.
 * A field is always rendered as its own element, never called as a plain function: a call would keep the
 * field's hooks in this row, where the compiler plugin may reuse the call's output for unchanged props, so
 * the field's own state would never reach the screen.
 */
const SETTING_STYLE_FIELDS: {
  readonly [Kind in SettingStyleDefinition['kind']]: (props: SettingStyleFieldProps<Kind>) => ReactNode;
} = {
  line: LineStyleField,
  level: LevelStyleField,
  opacity: OpacityStyleField,
  color: ColorStyleField,
  toggle: ToggleStyleField,
  number: NumberStyleField,
  choice: ChoiceStyleField,
  plotType: PlotTypeStyleField,
};

/** The table indexed by one kind is the union of its entries; this names the one `createElement` call. */
type RenderSettingStyleField = (props: SettingStyleFieldProps<SettingStyleDefinition['kind']>) => ReactNode;

interface SettingStyleRowProps extends SettingStyleFieldProps<SettingStyleDefinition['kind']> {
  /** Drawn last inside the row, for a style that puts a control on another style's row: a Plot type button. */
  readonly trailing?: ReactNode;
}

/** One row of the Style tab; a child row is marked so the stylesheet indents it under its parent. */
export function SettingStyleField({ trailing, ...props }: SettingStyleRowProps) {
  const Field = SETTING_STYLE_FIELDS[props.definition.kind] as RenderSettingStyleField;
  return (
    <div className="drawing-settings-style-row" data-child={props.definition.parentId !== undefined}>
      {createElement(Field, props)}
      {trailing}
    </div>
  );
}
