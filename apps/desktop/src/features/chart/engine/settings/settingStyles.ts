import {
  isColorText,
  isFiniteInteger,
  isNumberInBounds,
  isPlainRecord,
  type SettingValue,
  type SettingValues,
} from './settingInputs';

// The Style tab of one drawing: how its lines, levels and fills are drawn. Styles are declared apart from
// inputs, but a style is stored as scalar values in
// the same map as the inputs: the store accepts only numbers, booleans and strings, so each style
// flattens to the keys `settingStyleKey` names.

/** The line widths a `line` style offers, in CSS px. */
export const SETTING_STYLE_LINE_WIDTHS = [1, 2, 3, 4] as const;

/** The dash patterns a `line` style offers. */
export const SETTING_STYLE_LINE_STYLES = ['solid', 'dashed', 'dotted'] as const;

export type SettingStyleLineStyle = (typeof SETTING_STYLE_LINE_STYLES)[number];

const LINE_WIDTH_BOUNDS = {
  minValue: SETTING_STYLE_LINE_WIDTHS[0],
  maxValue: SETTING_STYLE_LINE_WIDTHS[SETTING_STYLE_LINE_WIDTHS.length - 1],
};
const LINE_STYLE_VALUES: ReadonlySet<unknown> = new Set(SETTING_STYLE_LINE_STYLES);

/** Fields every style carries. A child renders under its parent and follows the parent's checkbox. */
interface SettingStyleCommon<Kind extends string> {
  readonly kind: Kind;
  readonly id: string;
  readonly title: string;
  readonly parentId?: string;
  /** The caption of the group this style opens in the Style tab; the styles after it belong to that group. */
  readonly section?: string;
}

/** A line: a colour with a width and dash pattern, and a checkbox unless the line is always drawn. */
export interface SettingStyleLine extends SettingStyleCommon<'line'> {
  /**
   * Set on a line the drawing always paints, as TradingView draws a pitchfork's median: the Style tab then
   * offers no checkbox, and the stored `visible` slot stays only so drawings saved with it still resolve.
   */
  readonly alwaysVisible?: true;
  readonly defaults: {
    readonly visible: boolean;
    readonly color: string;
    readonly width: number;
    readonly style: SettingStyleLineStyle;
  };
}

/** The keys every level stores: its checkbox, the value its line sits at, and the colour of that line. */
interface SettingStyleLevelSharedDefaults {
  readonly visible: boolean;
  readonly value: number;
  readonly color: string;
  /** The text its line carries, stored only by a level that declares text of its own. */
  readonly text?: string;
}

/**
 * The keys a level that draws a stroke of its own stores: the width and the dash pattern of that stroke, on
 * top of the keys every level stores.
 */
export interface SettingStyleStrokedLevelDefaults extends SettingStyleLevelSharedDefaults {
  readonly width: number;
  readonly style: SettingStyleLineStyle;
}

/**
 * The keys a level stores. A level that leaves out its width and dash pattern draws no stroke of its own: it
 * is drawn in the one its tool shares between its levels, so it stores neither key, and a width without a
 * dash pattern does not compile.
 */
type SettingStyleLevelDefaults = SettingStyleLevelSharedDefaults &
  (SettingStyleStrokedLevelDefaults | { readonly width?: undefined; readonly style?: undefined });

/** A level holding the defaults `Defaults` names, bounded and stepped like an `int` input. */
export interface SettingStyleLevelOf<Defaults extends SettingStyleLevelDefaults> extends SettingStyleCommon<'level'> {
  readonly defaults: Defaults;
  readonly minValue?: number;
  readonly maxValue?: number;
  readonly step?: number;
}

/** A level that draws a stroke of its own: its defaults are known to hold that stroke's width and pattern. */
export type SettingStyleStrokedLevel = SettingStyleLevelOf<SettingStyleStrokedLevelDefaults>;

/**
 * A level: a checkbox, a colour and the value its line sits at, plus the width and dash pattern of a stroke
 * of its own when it draws one. Its value is bounded and stepped like an `int` input.
 */
export type SettingStyleLevel = SettingStyleLevelOf<SettingStyleLevelDefaults>;

/** An opacity: a checkbox, and how solid the drawn fill is, in whole percent. */
export interface SettingStyleOpacity extends SettingStyleCommon<'opacity'> {
  readonly defaults: { readonly visible: boolean; readonly opacity: number };
}

/** A colour row; it has a checkbox only when its defaults say `visible`. */
export interface SettingStyleColor extends SettingStyleCommon<'color'> {
  readonly defaults: { readonly visible?: boolean; readonly color: string };
}

/** A checkbox-only row, usually the parent of the styles it shows or hides. */
export interface SettingStyleToggle extends SettingStyleCommon<'toggle'> {
  readonly defaults: { readonly visible: boolean };
}

/** A number, bounded and stepped like an `int` input. */
export interface SettingStyleNumber extends SettingStyleCommon<'number'> {
  readonly defaultValue: number;
  readonly minValue?: number;
  readonly maxValue?: number;
  readonly step?: number;
}

/** One choice of a style that offers a list of them. */
export interface SettingStyleChoiceOption {
  readonly value: string;
  readonly title: string;
}

/** The list a style offers: the one it starts with, and every one it accepts. */
interface SettingStyleChoiceList {
  readonly defaultValue: string;
  readonly options: readonly SettingStyleChoiceOption[];
}

/** One of the given choices, shown as a drop-down. */
export interface SettingStyleChoice extends SettingStyleCommon<'choice'>, SettingStyleChoiceList {}

/**
 * One way a plot is drawn, plus whether it draws a line at its last value. The chosen type is stored under
 * `id`; the switch is the `visible` key of the `priceLineId` style, which this style owns.
 */
export interface SettingStylePlotType extends SettingStyleCommon<'plotType'>, SettingStyleChoiceList {
  readonly priceLineId: string;
  /**
   * The style whose row draws this button after its own controls, in place of a row of its own. A style the
   * drawing does not declare leaves the button on a row of its own, so it is never lost.
   */
  readonly inlineWithId?: string;
}

/** Every kind of style a drawing may carry; `kind` says which one this is. */
export type SettingStyleDefinition =
  | SettingStyleLine
  | SettingStyleLevel
  | SettingStyleOpacity
  | SettingStyleColor
  | SettingStyleToggle
  | SettingStyleNumber
  | SettingStyleChoice
  | SettingStylePlotType;

/**
 * A style declared by its kind, id, title and its kind's own payload (its defaults, or its default
 * value with options and bounds). The declaration sites read the same as the style they build.
 */
export function settingStyle<K extends SettingStyleDefinition['kind']>(
  kind: K,
  id: string,
  title: string,
  payload: Omit<Extract<SettingStyleDefinition, { kind: K }>, 'kind' | 'id' | 'title'>,
): Extract<SettingStyleDefinition, { kind: K }> {
  return { kind, id, title, ...payload } as Extract<SettingStyleDefinition, { kind: K }>;
}

/** The part of a style one stored key holds; a number or choice style is the key `id` itself. */
export type SettingStyleField = 'visible' | 'color' | 'width' | 'style' | 'value' | 'text' | 'opacity';

/** The stored key of one part of a style: `${id}.${field}`. */
export function settingStyleKey(id: string, field: SettingStyleField): string {
  return `${id}.${field}`;
}

/** One stored key of a style, with the value it starts at and the rule that value must meet. */
interface SettingStyleSlot {
  readonly key: string;
  readonly defaultValue: SettingValue;
  readonly isValid: (value: unknown) => boolean;
}

const isBoolean = (value: unknown): boolean => typeof value === 'boolean';

const isText = (value: unknown): boolean => typeof value === 'string';

function visibleSlot(id: string, defaultValue: boolean): SettingStyleSlot {
  return { key: settingStyleKey(id, 'visible'), defaultValue, isValid: isBoolean };
}

function colorSlot(id: string, defaultValue: string): SettingStyleSlot {
  return { key: settingStyleKey(id, 'color'), defaultValue, isValid: isColorText };
}

/** Whether a stroke draws, and the colour of its line: the two keys every stroke stores first. */
type SettingStyleStrokeDefaults = Pick<SettingStyleLine['defaults'], 'visible' | 'color'>;

/** How thick a stroke's line is, and how it is dashed; a level stores these only for a stroke of its own. */
type SettingStyleStrokePatternDefaults = Pick<SettingStyleLine['defaults'], 'width' | 'style'>;

/** The checkbox and colour keys a stroke stores, in the order it declares them. */
function visibleColorSlots(id: string, defaults: SettingStyleStrokeDefaults): SettingStyleSlot[] {
  return [visibleSlot(id, defaults.visible), colorSlot(id, defaults.color)];
}

/** The width and dash pattern keys a stroke stores, in the order it declares them. */
function strokePatternSlots(id: string, defaults: SettingStyleStrokePatternDefaults): SettingStyleSlot[] {
  return [
    {
      key: settingStyleKey(id, 'width'),
      defaultValue: defaults.width,
      isValid: (value) => isFiniteInteger(value) && isNumberInBounds(LINE_WIDTH_BOUNDS, value),
    },
    {
      key: settingStyleKey(id, 'style'),
      defaultValue: defaults.style,
      isValid: (value) => LINE_STYLE_VALUES.has(value),
    },
  ];
}

/**
 * The keys a line's stroke stores, in the order it declares them: the checkbox, the colour, then the width
 * and the dash pattern.
 */
function strokeSlots(id: string, defaults: SettingStyleLine['defaults']): SettingStyleSlot[] {
  return [...visibleColorSlots(id, defaults), ...strokePatternSlots(id, defaults)];
}

function lineSlots({ id, defaults }: SettingStyleLine): SettingStyleSlot[] {
  return strokeSlots(id, defaults);
}

/** Whether a level draws a stroke of its own and so stores the width and dash pattern of that stroke. */
function storesOwnStroke(defaults: SettingStyleLevel['defaults']): defaults is SettingStyleStrokedLevelDefaults {
  return defaults.width !== undefined && defaults.style !== undefined;
}

/** The text key a level stores after its value, when its defaults declare text. */
function levelTextSlots(id: string, text: string | undefined): SettingStyleSlot[] {
  if (text === undefined) {
    return [];
  }
  return [{ key: settingStyleKey(id, 'text'), defaultValue: text, isValid: isText }];
}

/**
 * A level: the stroke it draws — the one its tool shares between its levels, or its own when it stores a
 * width and dash pattern — then the value it sits at, bounded as its definition says, and its own text
 * when it declares one.
 */
function levelSlots(definition: SettingStyleLevel): SettingStyleSlot[] {
  const { id, defaults } = definition;
  const stroke = storesOwnStroke(defaults) ? strokeSlots(id, defaults) : visibleColorSlots(id, defaults);
  return [
    ...stroke,
    {
      key: settingStyleKey(id, 'value'),
      defaultValue: defaults.value,
      isValid: (value) => isNumberInBounds(definition, value),
    },
    ...levelTextSlots(id, defaults.text),
  ];
}

/** An opacity: its checkbox, then the whole percentage its fill is drawn at. */
function opacitySlots({ id, defaults }: SettingStyleOpacity): SettingStyleSlot[] {
  return [
    visibleSlot(id, defaults.visible),
    {
      key: settingStyleKey(id, 'opacity'),
      defaultValue: defaults.opacity,
      isValid: (value) => isFiniteInteger(value) && isNumberInBounds({ minValue: 0, maxValue: 100 }, value),
    },
  ];
}

function colorSlots({ id, defaults }: SettingStyleColor): SettingStyleSlot[] {
  const visible = defaults.visible === undefined ? [] : [visibleSlot(id, defaults.visible)];
  return [...visible, colorSlot(id, defaults.color)];
}

function toggleSlots({ id, defaults }: SettingStyleToggle): SettingStyleSlot[] {
  return [visibleSlot(id, defaults.visible)];
}

function numberSlots(definition: SettingStyleNumber): SettingStyleSlot[] {
  return [
    {
      key: definition.id,
      defaultValue: definition.defaultValue,
      isValid: (value) => isNumberInBounds(definition, value),
    },
  ];
}

function choiceSlots({ id, defaultValue, options }: SettingStyleChoice | SettingStylePlotType): SettingStyleSlot[] {
  return [{ key: id, defaultValue, isValid: (value) => options.some((option) => option.value === value) }];
}

/** A plot type and its price line switch: the chosen type, then whether a line is drawn at its last value. */
function plotTypeSlots(definition: SettingStylePlotType): SettingStyleSlot[] {
  return [...choiceSlots(definition), visibleSlot(definition.priceLineId, false)];
}

/** The shape of one slot builder once the union of definitions is behind it. */
type SettingStyleSlotBuilder = (definition: SettingStyleDefinition) => SettingStyleSlot[];

/** One slot builder per kind, so adding a kind is one variant above and one entry here. */
const SETTING_STYLE_SLOTS = {
  line: lineSlots,
  level: levelSlots,
  opacity: opacitySlots,
  color: colorSlots,
  toggle: toggleSlots,
  number: numberSlots,
  choice: choiceSlots,
  plotType: plotTypeSlots,
} satisfies {
  readonly [Kind in SettingStyleDefinition['kind']]: (
    definition: Extract<SettingStyleDefinition, { kind: Kind }>,
  ) => SettingStyleSlot[];
};

function settingStyleSlots(definition: SettingStyleDefinition): SettingStyleSlot[] {
  // The table is keyed by kind, so its indexed type is the union of every entry.
  return (SETTING_STYLE_SLOTS[definition.kind] as SettingStyleSlotBuilder)(definition);
}

/** Every key one style stores, in the order the style declares them. */
export function settingStyleKeys(definition: SettingStyleDefinition): string[] {
  return settingStyleSlots(definition).map((slot) => slot.key);
}

/** Whether the stored values satisfy every key of this one style. */
export function isValidSettingStyleValues(definition: SettingStyleDefinition, values: SettingValues): boolean {
  return settingStyleSlots(definition).every((slot) => slot.isValid(values[slot.key]));
}

/**
 * The flattened style values to work from: each key's stored value when it is valid, its default
 * otherwise. A stored key no style names is dropped, and `stored` that is not a record yields defaults.
 */
export function resolveSettingStyleValues(
  definitions: readonly SettingStyleDefinition[],
  stored: unknown,
): SettingValues {
  const storedValues: Record<string, unknown> = isPlainRecord(stored) ? stored : {};
  return Object.fromEntries(
    definitions.flatMap(settingStyleSlots).map((slot): [string, SettingValue] => {
      const storedValue = storedValues[slot.key];
      return [slot.key, slot.isValid(storedValue) ? (storedValue as SettingValue) : slot.defaultValue];
    }),
  );
}

/** Every style's defaults, flattened to their stored keys: what nothing stored resolves to. */
export function defaultSettingStyleValues(definitions: readonly SettingStyleDefinition[]): SettingValues {
  return resolveSettingStyleValues(definitions, undefined);
}
