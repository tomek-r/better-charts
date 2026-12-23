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
import type { ChartToolPlugin, EveryLineTarget, EveryLineTargets } from '../chartToolPlugin';
import { everyLineColorUpdatesOf, everyLineUpdatesOf } from '../geometry/everyLineSettings';
import { DEFAULT_TEXT_FONT_SIZE, readLineStyle, TEXT_FONT_SIZE_OPTIONS } from '../geometry/lineSettingsSchemas';
import {
  FILL_COLOR_LABEL,
  LINE_COLOR_LABEL,
  LINE_STYLE_LABEL,
  LINE_WIDTH_LABEL,
  PROFIT_FILL_COLOR_LABEL,
  STOP_FILL_COLOR_LABEL,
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

/** What the line colour button shows and writes. */
interface LineColorControl {
  readonly activeColor: string;
  readonly updatesOf: (picked: string) => SettingValues;
}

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

/** How thick the dash previews are drawn, in pane CSS px. */
const PREVIEW_DASH_WIDTH = 2;

/** How wide the quick-style menu previews are drawn, in pane CSS px. */
const MENU_PREVIEW_PIXELS = 24;

/** How wide the dash button's own preview is drawn, in pane CSS px. */
const DASH_FACE_PIXELS = 20;

/** The widest stroke a menu row samples in full, in px: a wider one would stretch the row it sits in. */
const SAMPLE_WIDTH_LIMIT_PX = 4;

/** The settings key the text size is stored under: the id of the text label's font-size input. */
const TEXT_SIZE_INPUT_ID = 'fontSize';

/** The text the width and dash buttons show while the rows they edit disagree. */
const MIXED_LABEL = 'Mixed';

/** A colour the settings store under one key; a key that holds none falls back to the chart's label colour. */
function colorAt(settings: SettingValues, key: string): string {
  const color = settings[key];
  return typeof color === 'string' ? color : palette.text;
}

/** A sample of one width beside its name: a width the row has no room for shows its name alone. */
function widthPreviewOf(width: number): ReactNode {
  if (width > SAMPLE_WIDTH_LIMIT_PX) {
    return null;
  }
  return <LinePreview color="currentColor" width={width} dash="solid" pixelWidth={MENU_PREVIEW_PIXELS} />;
}

/** One dash choice as the quick-style menu samples it. */
function dashMenuPreview(dash: SettingStyleLineStyle): ReactNode {
  return <LinePreview color="currentColor" width={PREVIEW_DASH_WIDTH} dash={dash} pixelWidth={MENU_PREVIEW_PIXELS} />;
}

/** The dash button's face: its preview, or Mixed while the dash patterns it edits disagree. */
function lineDashFace(dash: SettingStyleLineStyle | undefined): ReactNode {
  if (dash === undefined) {
    return <span className="drawing-toolbar-line-width">{MIXED_LABEL}</span>;
  }
  return <LinePreview color="currentColor" width={PREVIEW_DASH_WIDTH} dash={dash} pixelWidth={DASH_FACE_PIXELS} />;
}

/** What one dash choice is called in the line-style menu. */
function dashOptionLabel(dash: SettingStyleLineStyle): string {
  return LINE_STYLE_LABELS[dash];
}

/** The width button's face: the width it shows, or Mixed while the widths it edits disagree. */
function lineWidthFaceText(width: number | undefined): string {
  return width === undefined ? MIXED_LABEL : `— ${pixelLabelOf(width)}`;
}

/** What one pixel size is called in a quick-style menu or on its button. */
function pixelLabelOf(pixels: number): string {
  return `${pixels}px`;
}

/** One every-line width target as the width it holds, or undefined while it holds none. */
function targetWidthOf(settings: SettingValues, target: EveryLineTarget): number | undefined {
  const stored = settings[target.key];
  if (target.storedAs === 'number') {
    return typeof stored === 'number' && Number.isFinite(stored) ? stored : undefined;
  }
  if (typeof stored !== 'string' || stored === '') {
    return undefined;
  }
  const width = Number(stored);
  return Number.isFinite(width) ? width : undefined;
}

/** One every-line dash target as the dash it holds, or undefined while it holds none the menu offers. */
function targetDashOf(settings: SettingValues, target: EveryLineTarget): SettingStyleLineStyle | undefined {
  const stored = settings[target.key];
  return LINE_STYLE_OPTIONS.find((option) => option === stored);
}

/** The value every target holds, or undefined while any target holds another value or none. */
function commonTargetValue<T>(
  settings: SettingValues,
  targets: readonly EveryLineTarget[],
  read: (settings: SettingValues, target: EveryLineTarget) => T | undefined,
): T | undefined {
  let common: T | undefined;
  for (const target of targets) {
    const value = read(settings, target);
    if (value === undefined || (common !== undefined && value !== common)) {
      return undefined;
    }
    common = value;
  }
  return common;
}

interface ChoiceMenuProps<Value extends string | number> {
  readonly options: readonly Value[];
  /** The value the drawing holds now, marked in the menu; undefined while the values disagree. */
  readonly current: Value | undefined;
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

/** What the line width button shows and writes. */
interface WidthControl {
  readonly widths: readonly number[];
  readonly current: number;
  readonly updatesOf: (picked: number) => SettingValues;
}

/** What the line style button shows and writes. */
interface StyleControl {
  readonly current: SettingStyleLineStyle;
  readonly updatesOf: (picked: SettingStyleLineStyle) => SettingValues;
}

/**
 * The line colour button of one drawing, or null for a tool whose lines carry no colour of their own. A tool
 * with every-line colours edits them all, a tool with a line row edits that row, and a tool whose line is a
 * colour row of its own edits that row's colour.
 */
function lineColorControlOf(ids: QuickStyleIds, settings: SettingValues): LineColorControl | null {
  if (ids.everyLine !== undefined && ids.everyLine.colors.length > 0) {
    return everyLineColorControl(settings, ids.everyLine.colors);
  }
  if (ids.strokeColorId !== undefined) {
    return strokeColorRowControl(settings, ids.strokeColorId);
  }
  if (ids.lineStyleId === undefined) {
    return null;
  }
  return lineRowColorControl(settings, ids.lineStyleId, ids.oneColorStyleId);
}

/**
 * The line colour button of a drawing whose colour paints every line at once: it shows the first
 * colour row's colour, and a pick writes every row's colour without switching the one-colour row.
 */
function everyLineColorControl(settings: SettingValues, colors: readonly string[]): LineColorControl {
  const firstColorKey = colors[0];
  return {
    activeColor: colorAt(settings, firstColorKey),
    updatesOf: (picked) => everyLineColorUpdatesOf(colors, picked),
  };
}

/** The line colour button of a drawing whose line colour is a colour row of its own. */
function strokeColorRowControl(settings: SettingValues, strokeColorId: string): LineColorControl {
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
): LineColorControl {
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
      widths: LINE_WIDTH_OPTIONS,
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
    widths: (widthInput.options ?? []).map((option) => option.value),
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

interface LineWidthButtonProps {
  readonly widths: readonly number[];
  readonly width: number | undefined;
  readonly onPick: (width: number) => void;
  readonly tabStop: ToolbarTabStop;
}

/** The width menu button of a line: its face reads the width, or Mixed while its rows disagree. */
function LineWidthButton({ widths, width, onPick, tabStop }: LineWidthButtonProps) {
  return (
    <QuickChoiceButton
      label={LINE_WIDTH_LABEL}
      face={<span className="drawing-toolbar-line-width">{lineWidthFaceText(width)}</span>}
      options={widths}
      current={width}
      labelOf={pixelLabelOf}
      previewOf={widthPreviewOf}
      onPick={onPick}
      {...tabStop}
    />
  );
}

interface LineDashButtonProps {
  readonly dash: SettingStyleLineStyle | undefined;
  readonly onPick: (dash: SettingStyleLineStyle) => void;
  readonly tabStop: ToolbarTabStop;
}

/** The dash menu button of a line: its face shows the dash, or Mixed while its rows disagree. */
function LineDashButton({ dash, onPick, tabStop }: LineDashButtonProps) {
  return (
    <QuickChoiceButton
      label={LINE_STYLE_LABEL}
      face={lineDashFace(dash)}
      options={LINE_STYLE_OPTIONS}
      current={dash}
      labelOf={dashOptionLabel}
      previewOf={dashMenuPreview}
      onPick={onPick}
      {...tabStop}
    />
  );
}

interface FillColorButtonProps {
  readonly label: string;
  readonly colorKey: string;
  readonly settings: SettingValues;
  readonly onChange: (updates: SettingValues) => void;
  readonly tabStop: ToolbarTabStop;
}

/** One background button of a drawing: its face shows the colour its key holds. */
function FillColorButton({ label, colorKey, settings, onChange, tabStop }: FillColorButtonProps) {
  return (
    <DrawingToolbarColorButton
      label={label}
      color={colorAt(settings, colorKey)}
      onColorChange={(picked) => onChange({ [colorKey]: picked })}
      {...tabStop}
    >
      <FillColorIcon />
    </DrawingToolbarColorButton>
  );
}

interface EveryLineLineButtonsProps {
  readonly everyLine: EveryLineTargets;
  readonly settings: SettingValues;
  readonly onChange: (updates: SettingValues) => void;
  readonly tabStop: (button: DrawingToolbarButtonId) => ToolbarTabStop;
}

/** The width and dash buttons of a drawing whose line style paints every line at once. */
function EveryLineLineButtons({ everyLine, settings, onChange, tabStop }: EveryLineLineButtonsProps) {
  const commonWidth = commonTargetValue(settings, everyLine.widths, targetWidthOf);
  const commonDash = commonTargetValue(settings, everyLine.dashes, targetDashOf);
  return (
    <>
      {everyLine.widths.length === 0 ? null : (
        <LineWidthButton
          widths={LINE_WIDTH_OPTIONS}
          width={commonWidth}
          onPick={(picked) => onChange(everyLineUpdatesOf(everyLine.widths, picked))}
          tabStop={tabStop('lineWidth')}
        />
      )}
      {everyLine.dashes.length === 0 ? null : (
        <LineDashButton
          dash={commonDash}
          onPick={(picked) => onChange(everyLineUpdatesOf(everyLine.dashes, picked))}
          tabStop={tabStop('lineStyle')}
        />
      )}
    </>
  );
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
  const { textColorId, everyLine } = ids;
  const lineColor = lineColorControlOf(ids, settings);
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
        <FillColorButton
          label={FILL_COLOR_LABEL}
          colorKey={fillColorKey}
          settings={settings}
          onChange={onChange}
          tabStop={tabStop('fillColor')}
        />
      )}
      {ids.levelFillColorIds === undefined ? null : (
        <>
          <FillColorButton
            label={PROFIT_FILL_COLOR_LABEL}
            colorKey={settingStyleKey(ids.levelFillColorIds.profit, 'color')}
            settings={settings}
            onChange={onChange}
            tabStop={tabStop('profitFillColor')}
          />
          <FillColorButton
            label={STOP_FILL_COLOR_LABEL}
            colorKey={settingStyleKey(ids.levelFillColorIds.stop, 'color')}
            settings={settings}
            onChange={onChange}
            tabStop={tabStop('stopFillColor')}
          />
        </>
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
            face={<span className="drawing-toolbar-line-width">{pixelLabelOf(textSize)}</span>}
            options={TEXT_FONT_SIZE_OPTIONS}
            current={textSize}
            labelOf={pixelLabelOf}
            previewOf={() => null}
            onPick={(picked) => onChange({ [TEXT_SIZE_INPUT_ID]: picked })}
            {...tabStop('textSize')}
          />
        </>
      )}
      {lineWidth === null ? null : (
        <LineWidthButton
          widths={lineWidth.widths}
          width={lineWidth.current}
          onPick={(picked) => onChange(lineWidth.updatesOf(picked))}
          tabStop={tabStop('lineWidth')}
        />
      )}
      {lineStyle === null ? null : (
        <LineDashButton
          dash={lineStyle.current}
          onPick={(picked) => onChange(lineStyle.updatesOf(picked))}
          tabStop={tabStop('lineStyle')}
        />
      )}
      {everyLine === undefined ? null : (
        <EveryLineLineButtons everyLine={everyLine} settings={settings} onChange={onChange} tabStop={tabStop} />
      )}
    </>
  );
}
