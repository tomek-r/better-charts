import type { ReactNode } from 'react';
import { LinePreview } from '../../../shared/ui/colorPicker/LinePreview';
import { palette } from '../../../shared/theme/palette';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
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
import type { DrawingToolbarButtonId, ToolbarTabStop } from './drawingToolbarButtons';
import { FillColorIcon, LineColorIcon, TextColorIcon } from './drawingToolbarIcons';

/** The quick-style settings a tool's toolbar edits, by the ids it declares for them. */
type QuickStyleIds = NonNullable<ChartToolPlugin['toolbarStyle']>;

/** What each dash pattern is called in the line-style menu. */
const LINE_STYLE_LABELS: Readonly<Record<SettingStyleLineStyle, string>> = {
  solid: 'Solid',
  dashed: 'Dashed',
  dotted: 'Dotted',
};

/** The widths the quick-style menu offers, as plain numbers the drawing's own width compares against. */
const LINE_WIDTH_OPTIONS: readonly number[] = SETTING_STYLE_LINE_WIDTHS;

/** The dash patterns the quick-style menu offers. */
const LINE_STYLE_OPTIONS: readonly SettingStyleLineStyle[] = SETTING_STYLE_LINE_STYLES;

/** The settings key the text size is stored under: the id of the text label's font-size input. */
const TEXT_SIZE_INPUT_ID = 'fontSize';

/** A colour the settings store under one key; a key that holds none falls back to the chart's label colour. */
function colorAt(settings: SettingValues, key: string): string {
  const color = settings[key];
  return typeof color === 'string' ? color : palette.text;
}

/** What a quick-style button that reads the settings needs: them, how to edit them and its tab stop. */
interface StyleButtonProps extends ToolbarTabStop {
  readonly settings: SettingValues;
  readonly onChange: (updates: SettingValues) => void;
}

/** A quick-style colour button writes the picked colour and is handed the colour in use, so it reads none. */
interface QuickColorButtonProps extends ToolbarTabStop {
  readonly label: string;
  /** The colour in use, read out of the settings by the button's own kind. */
  readonly color: string;
  /** Writes a picked colour into the settings, under the keys that kind of colour edits. */
  readonly onPick: (color: string) => void;
  readonly children: ReactNode;
}

/** One quick-style colour: the glyph its kind draws over the colour bar, on the shared colour picker. */
function QuickColorButton({ label, color, onPick, children, ...tabStop }: QuickColorButtonProps) {
  return (
    <DrawingToolbarColorButton label={label} color={color} onColorChange={onPick} {...tabStop}>
      {children}
    </DrawingToolbarColorButton>
  );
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

interface LineColorButtonProps extends StyleButtonProps {
  readonly lineStyleId: string;
  /** The one-colour row of a tool whose lines all share a colour; such a tool leaves it out. */
  readonly oneColorStyleId?: string;
}

/**
 * What the line colour button shows and writes. A tool with a one-colour row paints every line from that
 * row, so the button reads its colour while the row is on and a pick turns the row on and sets it, which
 * carries the chosen colour and its alpha to the median, the tines and the bands alike. A tool without one
 * edits the line's own colour row.
 */
function lineColorControl(
  settings: SettingValues,
  lineStyleId: string,
  oneColorStyleId: string | undefined,
): { readonly activeColor: string; readonly updatesOf: (picked: string) => SettingValues } {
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

/** The colour of the drawing's line, under the one-colour row while the tool has one. */
function LineColorButton({ lineStyleId, oneColorStyleId, settings, onChange, ...tabStop }: LineColorButtonProps) {
  const { activeColor, updatesOf } = lineColorControl(settings, lineStyleId, oneColorStyleId);
  return (
    <QuickColorButton
      label={LINE_COLOR_LABEL}
      color={activeColor}
      onPick={(picked) => onChange(updatesOf(picked))}
      {...tabStop}
    >
      <LineColorIcon />
    </QuickColorButton>
  );
}

interface FillColorButtonProps extends StyleButtonProps {
  readonly fillColorId: string;
}

/** The colour behind the drawing's shape. */
function FillColorButton({ fillColorId, settings, onChange, ...tabStop }: FillColorButtonProps) {
  const key = settingStyleKey(fillColorId, 'color');
  return (
    <QuickColorButton
      label={FILL_COLOR_LABEL}
      color={colorAt(settings, key)}
      onPick={(picked) => onChange({ [key]: picked })}
      {...tabStop}
    >
      <FillColorIcon />
    </QuickColorButton>
  );
}

interface TextColorButtonProps extends StyleButtonProps {
  readonly textColorId: string;
}

/** The colour of the drawing's text, stored under the input's own id. */
function TextColorButton({ textColorId, settings, onChange, ...tabStop }: TextColorButtonProps) {
  return (
    <QuickColorButton
      label={TEXT_COLOR_LABEL}
      color={colorAt(settings, textColorId)}
      onPick={(picked) => onChange({ [textColorId]: picked })}
      {...tabStop}
    >
      <TextColorIcon />
    </QuickColorButton>
  );
}

/** The size of the drawing's text in pane CSS px, stored under the font-size input's own id. */
function TextSizeButton({ settings, onChange, ...tabStop }: StyleButtonProps) {
  const raw = settings[TEXT_SIZE_INPUT_ID];
  const size = typeof raw === 'number' ? raw : DEFAULT_TEXT_FONT_SIZE;
  return (
    <QuickChoiceButton
      label={TEXT_SIZE_LABEL}
      face={<span className="drawing-toolbar-line-width">{`${size}px`}</span>}
      options={TEXT_FONT_SIZE_OPTIONS}
      current={size}
      labelOf={(option) => `${option}px`}
      previewOf={() => null}
      onPick={(picked) => onChange({ [TEXT_SIZE_INPUT_ID]: picked })}
      {...tabStop}
    />
  );
}

interface LineWidthButtonProps extends StyleButtonProps {
  readonly lineStyleId: string;
}

/** The line's thickness in CSS px, chosen from the widths a `line` style offers. */
function LineWidthButton({ lineStyleId, settings, onChange, ...tabStop }: LineWidthButtonProps) {
  const { width } = readLineStyle(settings, lineStyleId);
  const key = settingStyleKey(lineStyleId, 'width');
  return (
    <QuickChoiceButton
      label={LINE_WIDTH_LABEL}
      face={<span className="drawing-toolbar-line-width">{`— ${width}px`}</span>}
      options={LINE_WIDTH_OPTIONS}
      current={width}
      labelOf={(option) => `${option}px`}
      previewOf={(option) => <LinePreview color="currentColor" width={option} dash="solid" pixelWidth={24} />}
      onPick={(picked) => onChange({ [key]: picked })}
      {...tabStop}
    />
  );
}

interface LineStyleButtonProps extends StyleButtonProps {
  readonly lineStyleId: string;
}

/** The line's dash pattern, chosen from the patterns a `line` style offers. */
function LineStyleButton({ lineStyleId, settings, onChange, ...tabStop }: LineStyleButtonProps) {
  const { style } = readLineStyle(settings, lineStyleId);
  const key = settingStyleKey(lineStyleId, 'style');
  return (
    <QuickChoiceButton
      label={LINE_STYLE_LABEL}
      face={<LinePreview color="currentColor" width={2} dash={style} pixelWidth={20} />}
      options={LINE_STYLE_OPTIONS}
      current={style}
      labelOf={(option) => LINE_STYLE_LABELS[option]}
      previewOf={(option) => <LinePreview color="currentColor" width={2} dash={option} pixelWidth={24} />}
      onPick={(picked) => onChange({ [key]: picked })}
      {...tabStop}
    />
  );
}

export interface QuickStyleControlsProps {
  /** The quick styles the drawing's tool declares; only the ids it names get a button. */
  readonly ids: QuickStyleIds;
  /** The settings the drawing is shown with, resolved against the tool's schema. */
  readonly settings: SettingValues;
  /** Applies one setting change to the drawing. */
  readonly onChange: (updates: SettingValues) => void;
  /** The tab stop of each button, which the toolbar hands out around its own walk. */
  readonly tabStop: (button: DrawingToolbarButtonId) => ToolbarTabStop;
}

/**
 * The quick-style buttons of one drawing, between the toolbar's grip and its settings button: the line,
 * fill and text colours on the colour picker, and the text's size together with the line's width and dash
 * pattern on small menus.
 */
export function QuickStyleControls({ ids, settings, onChange, tabStop }: QuickStyleControlsProps) {
  const { lineStyleId, fillColorId, textColorId } = ids;
  return (
    <>
      {lineStyleId === undefined ? null : (
        <LineColorButton
          lineStyleId={lineStyleId}
          oneColorStyleId={ids.oneColorStyleId}
          settings={settings}
          onChange={onChange}
          {...tabStop('lineColor')}
        />
      )}
      {fillColorId === undefined ? null : (
        <FillColorButton fillColorId={fillColorId} settings={settings} onChange={onChange} {...tabStop('fillColor')} />
      )}
      {textColorId === undefined ? null : (
        <>
          <TextColorButton
            textColorId={textColorId}
            settings={settings}
            onChange={onChange}
            {...tabStop('textColor')}
          />
          <TextSizeButton settings={settings} onChange={onChange} {...tabStop('textSize')} />
        </>
      )}
      {lineStyleId === undefined ? null : (
        <>
          <LineWidthButton
            lineStyleId={lineStyleId}
            settings={settings}
            onChange={onChange}
            {...tabStop('lineWidth')}
          />
          <LineStyleButton
            lineStyleId={lineStyleId}
            settings={settings}
            onChange={onChange}
            {...tabStop('lineStyle')}
          />
        </>
      )}
    </>
  );
}
