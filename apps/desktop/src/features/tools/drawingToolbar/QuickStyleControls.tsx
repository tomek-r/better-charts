import type { ReactNode } from 'react';
import { LinePreview } from '../../../shared/ui/colorPicker/LinePreview';
import { palette } from '../../../shared/theme/palette';
import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import {
  SETTING_STYLE_LINE_STYLES,
  SETTING_STYLE_LINE_WIDTHS,
  settingStyleKey,
  type SettingStyleLineStyle,
} from '../../chart/engine/settings/settingStyles';
import type { ChartToolPlugin } from '../chartToolPlugin';
import { DEFAULT_TEXT_FONT_SIZE, readLineStyle, TEXT_FONT_SIZE_OPTIONS } from '../geometry/lineSettingsSchemas';
import {
  FILL_COLOR_LABEL,
  LINE_COLOR_LABEL,
  LINE_STYLE_LABEL,
  LINE_WIDTH_LABEL,
  TEXT_COLOR_LABEL,
  TEXT_SIZE_LABEL,
} from './drawingCommandLabels';
import {
  DrawingToolbarColorButton,
  DrawingToolbarPopupButton,
  DrawingToolbarPopupRow,
  type CloseToolbarPopup,
} from './DrawingToolbarPopup';
import { fillButtonShown, type DrawingToolbarButtonId, type ToolbarTabStop } from './drawingToolbarButtons';
import { FillColorIcon, LineColorIcon, TextColorIcon } from './drawingToolbarIcons';

/** The quick-style settings a tool's toolbar edits, by the ids it declares for them. */
type QuickStyleIds = NonNullable<ChartToolPlugin['toolbarStyle']>;

/** What each dash pattern is called in the line-style menu. */
const LINE_STYLE_LABELS: Readonly<Record<SettingStyleLineStyle, string>> = {
  solid: 'Solid',
  dashed: 'Dashed',
  dotted: 'Dotted',
};

/** The widths the line-style row offers, as plain numbers the drawing's own width compares against. */
const LINE_WIDTH_OPTIONS: readonly number[] = SETTING_STYLE_LINE_WIDTHS;

/** The dash patterns the quick-style menu offers. */
const LINE_STYLE_OPTIONS: readonly SettingStyleLineStyle[] = SETTING_STYLE_LINE_STYLES;

/** The stroke width the line-style button's face samples a dash pattern at, in px. */
const DASH_SAMPLE_WIDTH_PX = 2;

/** How long the sample of a line or a dash pattern is in a menu row, in px. */
const MENU_SAMPLE_LENGTH_PX = 24;

/** How long the sample of a dash pattern is on the line-style button's face, in px. */
const FACE_SAMPLE_LENGTH_PX = 20;

/** The widest stroke a menu row samples in full, in px: a wider one would stretch the row it sits in. */
const SAMPLE_WIDTH_LIMIT_PX = 4;

/** The settings key the text size is stored under: the id of the text label's font-size input. */
const TEXT_SIZE_INPUT_ID = 'fontSize';

/** A colour the settings store under one key; a key that holds none falls back to the chart's label colour. */
function colorAt(settings: SettingValues, key: string): string {
  const color = settings[key];
  return typeof color === 'string' ? color : palette.text;
}

interface ChoiceMenuProps<Value extends string | number> {
  readonly options: readonly Value[];
  /** The value the drawing holds now, marked in the menu. */
  readonly current: Value;
  readonly labelOf: (value: Value) => string;
  readonly previewOf: (value: Value) => ReactNode;
  readonly onPick: (value: Value) => void;
  readonly close: CloseToolbarPopup;
}

/** The rows of a quick-style menu: every value sampled beside its name, the one in use marked. */
function ChoiceMenu<Value extends string | number>({
  options,
  current,
  labelOf,
  previewOf,
  onPick,
  close,
}: ChoiceMenuProps<Value>) {
  const pick = (value: Value) => {
    onPick(value);
    close(true);
  };
  return options.map((value) => (
    <DrawingToolbarPopupRow key={value} label={labelOf(value)} checked={value === current} onSelect={() => pick(value)}>
      {previewOf(value)}
    </DrawingToolbarPopupRow>
  ));
}

interface QuickChoiceButtonProps<Value extends string | number>
  extends Omit<ChoiceMenuProps<Value>, 'close'>, ToolbarTabStop {
  readonly label: string;
  /** What the button shows; the label names it for assistive tech either way. */
  readonly face: ReactNode;
}

/** A quick-style menu button: its face on the toolbar, one row per value beside a sample of it. */
function QuickChoiceButton<Value extends string | number>({
  label,
  face,
  options,
  current,
  labelOf,
  previewOf,
  onPick,
  ...tabStop
}: QuickChoiceButtonProps<Value>) {
  return (
    <DrawingToolbarPopupButton
      label={label}
      face={face}
      renderMenu={(close) => (
        <ChoiceMenu
          options={options}
          current={current}
          labelOf={labelOf}
          previewOf={previewOf}
          onPick={onPick}
          close={close}
        />
      )}
      {...tabStop}
    />
  );
}

/** What one colour button shows and writes. */
interface ColorControl {
  readonly activeColor: string;
  readonly updatesOf: (picked: string) => SettingValues;
}

/** What the line width button shows and writes. */
interface WidthControl {
  readonly options: readonly number[];
  readonly current: number;
  readonly updatesOf: (picked: number) => SettingValues;
}

/** What the line style button shows and writes. */
interface StyleControl {
  readonly current: SettingStyleLineStyle;
  readonly updatesOf: (picked: SettingStyleLineStyle) => SettingValues;
}

/**
 * What the line colour button shows and writes, or null for a tool whose lines carry no colour of their own.
 * A tool with a line row edits that row; a tool whose line is a colour row of its own edits that row's colour.
 */
function lineColorControl(settings: SettingValues, ids: QuickStyleIds): ColorControl | null {
  const { lineStyleId, oneColorStyleId, strokeColorId } = ids;
  if (lineStyleId !== undefined) {
    return lineRowColorControl(settings, lineStyleId, oneColorStyleId);
  }
  if (strokeColorId === undefined) {
    return null;
  }
  const strokeColorKey = settingStyleKey(strokeColorId, 'color');
  return {
    activeColor: colorAt(settings, strokeColorKey),
    updatesOf: (picked) => ({ [strokeColorKey]: picked }),
  };
}

/**
 * The line colour button of a tool with a line row. A tool with a one-colour row paints every line from that
 * row, so the button reads its colour while the row is on and a pick turns the row on and sets it, which
 * carries the chosen colour and its alpha to the median, the tines and the bands alike.
 */
function lineRowColorControl(
  settings: SettingValues,
  lineStyleId: string,
  oneColorStyleId: string | undefined,
): ColorControl {
  if (oneColorStyleId === undefined) {
    const lineColorKey = settingStyleKey(lineStyleId, 'color');
    return {
      activeColor: readLineStyle(settings, lineStyleId).color,
      updatesOf: (picked) => ({ [lineColorKey]: picked }),
    };
  }
  const visibleKey = settingStyleKey(oneColorStyleId, 'visible');
  const oneColorKey = settingStyleKey(oneColorStyleId, 'color');
  return {
    activeColor:
      settings[visibleKey] === true ? colorAt(settings, oneColorKey) : readLineStyle(settings, lineStyleId).color,
    updatesOf: (picked) => ({ [visibleKey]: true, [oneColorKey]: picked }),
  };
}

/** The colour key the fill button edits, or null for a tool that shows no fill button now. */
function fillColorKeyOf(ids: QuickStyleIds, settings: SettingValues): string | null {
  if (ids.fillColorId === undefined || !fillButtonShown(ids, settings)) {
    return null;
  }
  return settingStyleKey(ids.fillColorId, 'color');
}

/**
 * What the line width button shows and writes, or null for a tool whose line carries no width. A tool with a
 * line row picks one of the widths that row offers; a tool whose width is an input of its own picks one of the
 * widths that input declares, so the widths are listed in one place only.
 */
function lineWidthControl(
  ids: QuickStyleIds,
  inputs: readonly SettingInputDefinition[],
  settings: SettingValues,
): WidthControl | null {
  const { lineStyleId, widthInputId } = ids;
  if (lineStyleId !== undefined) {
    return {
      options: LINE_WIDTH_OPTIONS,
      current: readLineStyle(settings, lineStyleId).width,
      updatesOf: (picked) => ({ [settingStyleKey(lineStyleId, 'width')]: picked }),
    };
  }
  if (widthInputId === undefined) {
    return null;
  }
  const widthInput = inputs.find((input) => input.id === widthInputId);
  if (widthInput === undefined || widthInput.kind !== 'int') {
    return null;
  }
  const stored = settings[widthInputId];
  return {
    options: (widthInput.options ?? []).map((option) => option.value),
    current: typeof stored === 'number' ? stored : widthInput.defaultValue,
    updatesOf: (picked) => ({ [widthInputId]: picked }),
  };
}

/** What the line style button shows and writes, or null for a tool whose lines are always solid. */
function lineStyleControl(ids: QuickStyleIds, settings: SettingValues): StyleControl | null {
  const { lineStyleId } = ids;
  if (lineStyleId === undefined) {
    return null;
  }
  return {
    current: readLineStyle(settings, lineStyleId).style,
    updatesOf: (picked) => ({ [settingStyleKey(lineStyleId, 'style')]: picked }),
  };
}

/** What one size reads as in a menu and on a button: its pixels. */
function sizeLabelOf(size: number): string {
  return size + 'px';
}

/** A sample of one width beside its name: a width the row has no room for shows its name alone. */
function widthPreviewOf(width: number): ReactNode {
  if (width > SAMPLE_WIDTH_LIMIT_PX) {
    return null;
  }
  return <LinePreview color="currentColor" width={width} dash="solid" pixelWidth={MENU_SAMPLE_LENGTH_PX} />;
}

export interface QuickStyleControlsProps {
  /** The quick styles the drawing's tool declares; only the ids it names get a button. */
  readonly ids: QuickStyleIds;
  /** The inputs the drawing's tool declares, which the line width button takes the widths it offers from. */
  readonly inputs: readonly SettingInputDefinition[];
  /** The settings the drawing is shown with, resolved against the tool's schema. */
  readonly settings: SettingValues;
  /** Applies one setting change to the drawing. */
  readonly onChange: (updates: SettingValues) => void;
  /** The tab stop of each button, which the toolbar hands out around its own walk. */
  readonly tabStop: (button: DrawingToolbarButtonId) => ToolbarTabStop;
}

/**
 * The quick-style buttons of one drawing, between the toolbar's grip and its settings button: the line, fill
 * and text colours on the colour picker, and the text's size together with the line's width and dash pattern
 * on small menus. Each button is there only for the ids its tool declares, and only while the styles it
 * depends on are on.
 */
export function QuickStyleControls({ ids, inputs, settings, onChange, tabStop }: QuickStyleControlsProps) {
  const { textColorId } = ids;
  const lineColor = lineColorControl(settings, ids);
  const fillColorKey = fillColorKeyOf(ids, settings);
  const lineWidth = lineWidthControl(ids, inputs, settings);
  const lineStyle = lineStyleControl(ids, settings);
  const rawTextSize = settings[TEXT_SIZE_INPUT_ID];
  const textSize = typeof rawTextSize === 'number' ? rawTextSize : DEFAULT_TEXT_FONT_SIZE;
  return (
    <>
      {lineColor === null ? null : (
        <DrawingToolbarColorButton
          label={LINE_COLOR_LABEL}
          color={lineColor.activeColor}
          onColorChange={(picked) => onChange(lineColor.updatesOf(picked))}
          {...tabStop('lineColor')}
        >
          <LineColorIcon />
        </DrawingToolbarColorButton>
      )}
      {fillColorKey === null ? null : (
        <DrawingToolbarColorButton
          label={FILL_COLOR_LABEL}
          color={colorAt(settings, fillColorKey)}
          onColorChange={(picked) => onChange({ [fillColorKey]: picked })}
          {...tabStop('fillColor')}
        >
          <FillColorIcon />
        </DrawingToolbarColorButton>
      )}
      {textColorId === undefined ? null : (
        <>
          <DrawingToolbarColorButton
            label={TEXT_COLOR_LABEL}
            color={colorAt(settings, textColorId)}
            onColorChange={(picked) => onChange({ [textColorId]: picked })}
            {...tabStop('textColor')}
          >
            <TextColorIcon />
          </DrawingToolbarColorButton>
          <QuickChoiceButton
            label={TEXT_SIZE_LABEL}
            face={<span className="drawing-toolbar-line-width">{textSize + 'px'}</span>}
            options={TEXT_FONT_SIZE_OPTIONS}
            current={textSize}
            labelOf={sizeLabelOf}
            previewOf={() => null}
            onPick={(picked) => onChange({ [TEXT_SIZE_INPUT_ID]: picked })}
            {...tabStop('textSize')}
          />
        </>
      )}
      {lineWidth === null ? null : (
        <QuickChoiceButton
          label={LINE_WIDTH_LABEL}
          face={<span className="drawing-toolbar-line-width">{'— ' + sizeLabelOf(lineWidth.current)}</span>}
          options={lineWidth.options}
          current={lineWidth.current}
          labelOf={sizeLabelOf}
          previewOf={widthPreviewOf}
          onPick={(picked) => onChange(lineWidth.updatesOf(picked))}
          {...tabStop('lineWidth')}
        />
      )}
      {lineStyle === null ? null : (
        <QuickChoiceButton
          label={LINE_STYLE_LABEL}
          face={
            <LinePreview
              color="currentColor"
              width={DASH_SAMPLE_WIDTH_PX}
              dash={lineStyle.current}
              pixelWidth={FACE_SAMPLE_LENGTH_PX}
            />
          }
          options={LINE_STYLE_OPTIONS}
          current={lineStyle.current}
          labelOf={(option) => LINE_STYLE_LABELS[option]}
          previewOf={(option) => (
            <LinePreview
              color="currentColor"
              width={DASH_SAMPLE_WIDTH_PX}
              dash={option}
              pixelWidth={MENU_SAMPLE_LENGTH_PX}
            />
          )}
          onPick={(picked) => onChange(lineStyle.updatesOf(picked))}
          {...tabStop('lineStyle')}
        />
      )}
    </>
  );
}
