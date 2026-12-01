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
import { readLineStyle } from '../geometry/lineSettingsSchemas';
import {
  FILL_COLOR_LABEL,
  LINE_COLOR_LABEL,
  LINE_STYLE_LABEL,
  LINE_WIDTH_LABEL,
  TEXT_COLOR_LABEL,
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

/** A quick-style colour button writes one key of the settings and is handed the colour in use, so it reads none. */
interface QuickColorButtonProps extends Omit<StyleButtonProps, 'settings'> {
  readonly label: string;
  /** The settings key a picked colour is written to. */
  readonly settingKey: string;
  /** The colour in use, read out of the settings by the button's own kind. */
  readonly color: string;
  readonly children: ReactNode;
}

/** One quick-style colour: the glyph its kind draws over the colour bar, on the shared colour picker. */
function QuickColorButton({ label, settingKey, color, children, onChange, ...tabStop }: QuickColorButtonProps) {
  return (
    <DrawingToolbarColorButton
      label={label}
      color={color}
      onColorChange={(picked) => onChange({ [settingKey]: picked })}
      {...tabStop}
    >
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

interface LineColorButtonProps extends StyleButtonProps {
  readonly lineStyleId: string;
}

/** The colour of the drawing's line. */
function LineColorButton({ lineStyleId, settings, onChange, ...tabStop }: LineColorButtonProps) {
  const { color } = readLineStyle(settings, lineStyleId);
  return (
    <QuickColorButton
      label={LINE_COLOR_LABEL}
      settingKey={settingStyleKey(lineStyleId, 'color')}
      color={color}
      onChange={onChange}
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
      settingKey={key}
      color={colorAt(settings, key)}
      onChange={onChange}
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
      settingKey={textColorId}
      color={colorAt(settings, textColorId)}
      onChange={onChange}
      {...tabStop}
    >
      <TextColorIcon />
    </QuickColorButton>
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
    <DrawingToolbarPopupButton
      label={LINE_WIDTH_LABEL}
      face={<span className="drawing-toolbar-line-width">{`— ${width}px`}</span>}
      renderMenu={(close) => (
        <ChoiceMenu
          options={LINE_WIDTH_OPTIONS}
          current={width}
          labelOf={(option) => `${option}px`}
          previewOf={(option) => <LinePreview color="currentColor" width={option} dash="solid" pixelWidth={24} />}
          onPick={(picked) => onChange({ [key]: picked })}
          close={close}
        />
      )}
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
    <DrawingToolbarPopupButton
      label={LINE_STYLE_LABEL}
      face={<LinePreview color="currentColor" width={2} dash={style} pixelWidth={20} />}
      renderMenu={(close) => (
        <ChoiceMenu
          options={LINE_STYLE_OPTIONS}
          current={style}
          labelOf={(option) => LINE_STYLE_LABELS[option]}
          previewOf={(option) => <LinePreview color="currentColor" width={2} dash={option} pixelWidth={24} />}
          onPick={(picked) => onChange({ [key]: picked })}
          close={close}
        />
      )}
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
 * fill and text colours on the colour picker, and the line's width and dash pattern on small menus.
 */
export function QuickStyleControls({ ids, settings, onChange, tabStop }: QuickStyleControlsProps) {
  const { lineStyleId, fillColorId, textColorId } = ids;
  return (
    <>
      {lineStyleId === undefined ? null : (
        <LineColorButton lineStyleId={lineStyleId} settings={settings} onChange={onChange} {...tabStop('lineColor')} />
      )}
      {fillColorId === undefined ? null : (
        <FillColorButton fillColorId={fillColorId} settings={settings} onChange={onChange} {...tabStop('fillColor')} />
      )}
      {textColorId === undefined ? null : (
        <TextColorButton textColorId={textColorId} settings={settings} onChange={onChange} {...tabStop('textColor')} />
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
