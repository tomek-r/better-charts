import type { ReactNode } from 'react';
import type { ToolShortcut } from '../../shared/ui/keyboard/shortcutKeys';
import type { ChartDrawingRecord } from '../chart/engine/drawings/drawingRecord';
import type { ChartToolDefinition } from '../chart/engine/tools/toolContract';

/** One glyph plus the stroke settings it is drawn with (they differ per icon). */
export interface ChartToolIconSpec {
  node: ReactNode;
  viewBox?: string;
  strokeWidth?: number;
  linecap?: 'butt' | 'round';
  linejoin?: 'miter' | 'round';
}

/** One stored key of an every-line button and the type the value it holds is written in. */
export interface EveryLineTarget {
  readonly key: string;
  readonly storedAs: 'number' | 'text';
}

/** The keys the line colour, width and dash buttons of one drawing edit together. */
export interface EveryLineTargets {
  readonly colors: readonly string[];
  readonly widths: readonly EveryLineTarget[];
  readonly dashes: readonly EveryLineTarget[];
}

/** The quick-style rows every drawing's toolbar may edit directly, by setting input id. */
interface ToolbarStyleShared {
  /** The colour row that recolours every line the drawing paints, which the line colour button edits instead. */
  readonly oneColorStyleId?: string;
  /** The colour row the fill colour button edits. */
  readonly fillColorId?: string;
  /** Whether the fill button shows only while the fill row's own `visible` value is true. */
  readonly fillShownWhileOn?: true;
  readonly textColorId?: string;
  readonly textInputId?: string;
}

/** A tool whose line buttons edit one line row or one stroke colour row; it never declares `everyLine` beside them. */
interface ToolbarStyleOneLine extends ToolbarStyleShared {
  /** The line row whose colour, width and dash pattern the three line quick-style buttons edit. */
  readonly lineStyleId?: string;
  /** The colour row the line colour button edits, for a drawing whose line colour is a row of its own. */
  readonly strokeColorId?: string;
  /** The `int` input whose options the line width button offers and writes, for a drawing with no line row. */
  readonly widthInputId?: string;
  readonly everyLine?: undefined;
}

/** A tool whose line buttons edit every line of the drawing at once; it never declares a line row beside it. */
interface ToolbarStyleEveryLine extends ToolbarStyleShared {
  readonly everyLine: EveryLineTargets;
  readonly lineStyleId?: undefined;
  readonly strokeColorId?: undefined;
  readonly widthInputId?: undefined;
}

/** The quick-style rows of one drawing's toolbar: a line row, a stroke colour row with a width input, or every line. */
type ToolbarStyle = ToolbarStyleOneLine | ToolbarStyleEveryLine;

/**
 * A command the drawing toolbar's more-actions menu offers besides the paint order: the words its row
 * shows, and how it turns one record into another. It is pure: it reads nothing but the record it is given.
 */
export interface DrawingRecordAction {
  readonly label: string;
  /** The record the command turns `record` into, or undefined while this record cannot be turned. */
  readonly apply: (record: ChartDrawingRecord) => ChartDrawingRecord | undefined;
}

/**
 * A chart tool as the app lists it: the engine's behavior (`ChartToolDefinition`) plus how
 * the tool rail presents it. The engine never sees the presentation part.
 */
export type ChartToolPlugin<Id extends string = string> = ChartToolDefinition & {
  readonly id: Id;
  /** The rail button's aria-label and title. */
  readonly label: string;
  readonly icon: ChartToolIconSpec;
  /**
   * Plugins sharing a group id render as one rail button whose flyout lists them in
   * registry order; `label` names the group. Plugins without one get a direct button.
   * `section` titles the run of the flyout the member is listed under: consecutive members
   * sharing one section sit together under that heading, and a divider separates the runs.
   */
  readonly railGroup?: { id: string; label: string; section?: string };
  /**
   * The tool's keyboard binding, which the key handler activates the tool on and the flyout badges it
   * with: held with Alt alone, or with Alt and Shift where the binding declares Shift.
   */
  readonly shortcut?: ToolShortcut;
  /**
   * The quick-style settings the drawing toolbar edits directly, by setting input id. A tool leaves out
   * the ids it has no input for, which is how the toolbar gets the buttons it shows. A tool declares its
   * line as a line row, as a stroke colour row with a width input, or as every line, never as more than one.
   */
  readonly toolbarStyle?: ToolbarStyle;
  /**
   * The commands the drawing toolbar's more-actions menu offers above the paint order, in the order the
   * menu lists them. A tool without one shows the paint order and the copy command alone.
   */
  readonly moreActions?: readonly DrawingRecordAction[];
};
