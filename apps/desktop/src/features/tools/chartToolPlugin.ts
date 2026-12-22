import type { ReactNode } from 'react';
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
  readonly fillColorId?: string;
  readonly textColorId?: string;
  readonly textInputId?: string;
}

/** A tool whose line buttons edit one line row; it never declares `everyLine` beside `lineStyleId`. */
interface ToolbarStyleOneLine extends ToolbarStyleShared {
  readonly lineStyleId?: string;
  readonly everyLine?: undefined;
}

/** A tool whose line buttons edit every line of the drawing at once; it never declares `lineStyleId` beside it. */
interface ToolbarStyleEveryLine extends ToolbarStyleShared {
  readonly everyLine: EveryLineTargets;
  readonly lineStyleId?: undefined;
}

/** The quick-style rows of one drawing's toolbar: `lineStyleId` or `everyLine`, never both. */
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
   * The tool's keyboard binding. `code` is the key the browser reports (`KeyboardEvent.code`,
   * so the layout the user types on does not matter) and `key` the letter the flyout shows.
   * Held with Alt alone: Option on macOS, Alt everywhere else.
   */
  readonly shortcut?: { readonly code: string; readonly key: string };
  /**
   * The quick-style settings the drawing toolbar edits directly, by setting input id. A tool leaves out
   * the ids it has no input for, which is how the toolbar gets the buttons it shows, and its line buttons
   * edit either one line row (`lineStyleId`) or every line (`everyLine`), never both.
   */
  readonly toolbarStyle?: ToolbarStyle;
  /**
   * The commands the drawing toolbar's more-actions menu offers above the paint order, in the order the
   * menu lists them. A tool without one shows the paint order and the copy command alone.
   */
  readonly moreActions?: readonly DrawingRecordAction[];
};
