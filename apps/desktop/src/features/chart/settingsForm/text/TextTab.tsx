import { useId } from 'react';
import { palette } from '../../../../shared/theme/palette';
import { ColorPickerButton } from '../../../../shared/ui/colorPicker/ColorPickerButton';
import { Select, type SelectOption } from '../../../../shared/ui/select/Select';
import type { SettingInputDefinition, SettingValue, SettingValues } from '../../engine/settings/settingInputs';
import {
  DEFAULT_TEXT_FONT_SIZE,
  TEXT_FONT_SIZE_OPTIONS,
  TEXT_HORIZONTAL_ALIGNMENTS,
  TEXT_VERTICAL_ALIGNMENTS,
  type TextHorizontalAlign,
  type TextVerticalAlign,
} from '../../../tools/geometry/lineSettingsSchemas';
import { readTextBold, readTextHAlign, readTextItalic, readTextVAlign } from '../../../tools/lines/lineSettings';
import { SETTINGS_SELECT_LIST_CLASS } from '../inputs/settingInputFields';

/** The names the vertical choices are listed under, in the order the schema declares them. */
const V_ALIGN_LABELS: Readonly<Record<TextVerticalAlign, string>> = {
  top: 'Top',
  middle: 'Middle',
  bottom: 'Bottom',
};

/** The names the horizontal choices are listed under, in the order the schema declares them. */
const H_ALIGN_LABELS: Readonly<Record<TextHorizontalAlign, string>> = {
  left: 'Left',
  center: 'Center',
  right: 'Right',
};

/** The sizes the drop-down offers, built like the schema's own choices: the pixel size is its own label. */
const FONT_SIZE_OPTIONS: readonly SelectOption[] = TEXT_FONT_SIZE_OPTIONS.map((size) => ({
  value: String(size),
  label: `${size}px`,
}));

/** One drop-down option per value, named with the label the table gives it, in the order the values come. */
function labelledOptions<Value extends string>(
  values: readonly Value[],
  labels: Readonly<Record<Value, string>>,
): readonly SelectOption[] {
  return values.map((value) => ({ value, label: labels[value] }));
}

/**
 * The vertical choices when the tool declares no choices of its own: the shared three, named as the
 * schema names them.
 */
const V_ALIGN_OPTIONS: readonly SelectOption[] = labelledOptions(TEXT_VERTICAL_ALIGNMENTS, V_ALIGN_LABELS);

const H_ALIGN_OPTIONS: readonly SelectOption[] = labelledOptions(TEXT_HORIZONTAL_ALIGNMENTS, H_ALIGN_LABELS);

/** Visible lines of the text area: enough for a short label without making the dialog tall. */
const TEXT_AREA_ROWS = 4;

/** The tool's own enum choices for one input id, or undefined when its text declares none. */
function enumOptionsOf(
  definitions: readonly SettingInputDefinition[] | undefined,
  id: string,
): readonly SelectOption[] | undefined {
  const definition = definitions?.find((input) => input.id === id && input.kind === 'enum');
  return definition?.kind === 'enum'
    ? definition.options.map(({ value, title }) => ({ value, label: title }))
    : undefined;
}

/** Whether the tool declares an input with one id, which decides whether the Text tab offers its row. */
function declaresInput(definitions: readonly SettingInputDefinition[] | undefined, id: string): boolean {
  return definitions?.some((definition) => definition.id === id) ?? false;
}

interface AlignmentMenuProps {
  readonly id: string;
  readonly label: string;
  readonly options: readonly SelectOption[];
  readonly value: string;
  readonly onChange: (next: string) => void;
}

/** One alignment drop-down with the label a screen reader announces it by. */
function AlignmentMenu({ id, label, options, value, onChange }: AlignmentMenuProps) {
  return (
    <>
      <label className="visually-hidden" htmlFor={id}>
        {label}
      </label>
      <Select id={id} listClassName={SETTINGS_SELECT_LIST_CLASS} options={options} value={value} onChange={onChange} />
    </>
  );
}

interface TextTabProps {
  /** The tool's own Inputs, read for the names the Text tab offers; the shared ones stand in for any it lacks. */
  readonly definitions?: readonly SettingInputDefinition[];
  readonly values: SettingValues;
  readonly onChange: (key: string, value: SettingValue) => void;
}

/**
 * The Text tab of a drawing that carries a label: its colour, size and weight in one row over the text
 * itself, then where the text sits against the drawing's anchor. Every control writes the input id the
 * tool's schema declares, so the painters read one set of keys.
 */
export function TextTab({ definitions, values, onChange }: TextTabProps) {
  // A prefix per tab keeps two open forms from handing their controls the same ids.
  const idPrefix = useId();
  const fontSizeId = `${idPrefix}-fontSize`;
  const vAlignId = `${idPrefix}-textVAlign`;
  const hAlignId = `${idPrefix}-textHAlign`;
  const orientationId = `${idPrefix}-textOrientation`;
  // The tool's own text orientation choices, or none when its text has only one way to sit.
  const orientationOptions = enumOptionsOf(definitions, 'textOrientation') ?? [];
  const text = typeof values.text === 'string' ? values.text : '';
  const fontSize = typeof values.fontSize === 'number' ? values.fontSize : DEFAULT_TEXT_FONT_SIZE;
  const bold = readTextBold(values);
  const italic = readTextItalic(values);
  // The tool's own vertical choices when it declares them, so a drawing that renames its middle is listed
  // as it names it, and the shared three when the declaration gives no choices.
  const vAlignOptions = enumOptionsOf(definitions, 'textVAlign') ?? V_ALIGN_OPTIONS;
  const showsVAlign = declaresInput(definitions, 'textVAlign');
  const showsHAlign = declaresInput(definitions, 'textHAlign');
  return (
    <div className="drawing-settings-text-tab">
      <div className="drawing-settings-text-toolbar">
        <ColorPickerButton
          label="Text Color"
          color={typeof values.textColor === 'string' ? values.textColor : palette.text}
          onColorChange={(color) => onChange('textColor', color)}
        />
        <label className="visually-hidden" htmlFor={fontSizeId}>
          Font Size
        </label>
        <Select
          id={fontSizeId}
          listClassName={SETTINGS_SELECT_LIST_CLASS}
          options={FONT_SIZE_OPTIONS}
          value={String(fontSize)}
          onChange={(next) => onChange('fontSize', Number(next))}
        />
        <button
          type="button"
          className="drawing-settings-text-toggle"
          aria-label="Bold"
          aria-pressed={bold}
          onClick={() => onChange('textBold', !bold)}
        >
          <strong>B</strong>
        </button>
        <button
          type="button"
          className="drawing-settings-text-toggle"
          aria-label="Italic"
          aria-pressed={italic}
          onClick={() => onChange('textItalic', !italic)}
        >
          <em>I</em>
        </button>
      </div>
      <textarea
        className="drawing-settings-control drawing-settings-text-area"
        rows={TEXT_AREA_ROWS}
        aria-label="Text"
        placeholder="Add text"
        value={text}
        onChange={(event) => onChange('text', event.target.value)}
      />
      {(showsVAlign || showsHAlign) && (
        <div className="drawing-settings-text-align">
          <span className="drawing-settings-label">Text alignment</span>
          {showsVAlign && (
            <AlignmentMenu
              id={vAlignId}
              label="Vertical Alignment"
              options={vAlignOptions}
              value={readTextVAlign(values)}
              onChange={(next) => onChange('textVAlign', next)}
            />
          )}
          {showsHAlign && (
            <AlignmentMenu
              id={hAlignId}
              label="Horizontal Alignment"
              options={H_ALIGN_OPTIONS}
              value={readTextHAlign(values)}
              onChange={(next) => onChange('textHAlign', next)}
            />
          )}
        </div>
      )}
      {orientationOptions.length > 0 && (
        <div className="drawing-settings-text-align">
          <label className="drawing-settings-label" htmlFor={orientationId}>
            Text orientation
          </label>
          <Select
            id={orientationId}
            listClassName={SETTINGS_SELECT_LIST_CLASS}
            options={orientationOptions}
            value={typeof values.textOrientation === 'string' ? values.textOrientation : orientationOptions[0].value}
            onChange={(next) => onChange('textOrientation', next)}
          />
        </div>
      )}
    </div>
  );
}
