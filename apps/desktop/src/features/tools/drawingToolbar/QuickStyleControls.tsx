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
import type { ChartToolPlugin, EveryLineTarget, EveryLineTargets } from '../chartToolPlugin';
import { everyLineColorUpdatesOf, everyLineUpdatesOf } from '../geometry/everyLineSettings';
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

/** The widths the quick-style menu offers, as plain numbers the drawing's own width compares against. */
const LINE_WIDTH_OPTIONS: readonly number[] = SETTING_STYLE_LINE_WIDTHS;

/** The dash patterns the quick-style menu offers. */
const LINE_STYLE_OPTIONS: readonly SettingStyleLineStyle[] = SETTING_STYLE_LINE_STYLES;

/** The settings key the text size is stored under: the id of the text label's font-size input. */
const TEXT_SIZE_INPUT_ID = 'fontSize';

/** The text the width and dash buttons show while the rows they edit disagree. */
const MIXED_LABEL = 'Mixed';

/** How thick the dash previews are drawn, in pane CSS px. */
const PREVIEW_DASH_WIDTH = 2;

/** How wide the quick-style menu previews are drawn, in pane CSS px. */
const MENU_PREVIEW_PIXELS = 24;

/** How wide the dash button's own preview is drawn, in pane CSS px. */
const DASH_FACE_PIXELS = 20;

/** A colour the settings store under one key; a key that holds none falls back to the chart's label colour. */
function colorAt(settings: SettingValues, key: string): string {
  const color = settings[key];
  return typeof color === 'string' ? color : palette.text;
}

/** One width choice as the quick-style menu samples it. */
function widthMenuPreview(width: number): ReactNode {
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
  return width === undefined ? MIXED_LABEL : `— ${width}px`;
}

/** What one width choice is called in the width menu. */
function widthOptionLabel(width: number): string {
  return `${width}px`;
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

/**
 * What the line colour button shows and writes. A tool with a one-colour row paints every line from that
 * row, so the button reads its colour while the row is on and a pick turns the row on and sets it, which
 * carries the chosen colour and its alpha to the median, the tines and the bands alike. A tool without one
 * edits the line's own colour row.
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

/** The line colour button of one drawing, from its every-line colours or its single line row. */
function lineColorControlOf(ids: QuickStyleIds, settings: SettingValues): LineColorControl | null {
  if (ids.everyLine !== undefined && ids.everyLine.colors.length > 0) {
    return everyLineColorControl(settings, ids.everyLine.colors);
  }
  if (ids.lineStyleId === undefined) {
    return null;
  }
  return lineRowColorControl(settings, ids.lineStyleId, ids.oneColorStyleId);
}

interface LineWidthButtonProps {
  readonly width: number | undefined;
  readonly onPick: (width: number) => void;
  readonly tabStop: ToolbarTabStop;
}

/** The width menu button of a line: its face reads the width, or Mixed while its rows disagree. */
function LineWidthButton({ width, onPick, tabStop }: LineWidthButtonProps) {
  return (
    <QuickChoiceButton
      label={LINE_WIDTH_LABEL}
      face={<span className="drawing-toolbar-line-width">{lineWidthFaceText(width)}</span>}
      options={LINE_WIDTH_OPTIONS}
      current={width}
      labelOf={widthOptionLabel}
      previewOf={widthMenuPreview}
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
  const { lineStyleId, fillColorId, textColorId, everyLine } = ids;
  const lineColor = lineColorControlOf(ids, settings);
  const fillColorKey = fillColorId === undefined ? null : settingStyleKey(fillColorId, 'color');
  const lineStyle = lineStyleId === undefined ? null : readLineStyle(settings, lineStyleId);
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
            labelOf={(option) => option + 'px'}
            previewOf={() => null}
            onPick={(picked) => onChange({ [TEXT_SIZE_INPUT_ID]: picked })}
            {...tabStop('textSize')}
          />
        </>
      )}
      {everyLine === undefined ? null : (
        <EveryLineLineButtons everyLine={everyLine} settings={settings} onChange={onChange} tabStop={tabStop} />
      )}
      {lineStyle === null || lineStyleId === undefined ? null : (
        <>
          <LineWidthButton
            width={lineStyle.width}
            onPick={(picked) => onChange({ [settingStyleKey(lineStyleId, 'width')]: picked })}
            tabStop={tabStop('lineWidth')}
          />
          <LineDashButton
            dash={lineStyle.style}
            onPick={(picked) => onChange({ [settingStyleKey(lineStyleId, 'style')]: picked })}
            tabStop={tabStop('lineStyle')}
          />
        </>
      )}
    </>
  );
}
