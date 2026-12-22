import type { ReactNode } from 'react';
import type { ToolShortcut } from '../../shared/ui/keyboard/shortcutKeys';
import type { ChartToolDefinition } from '../chart/engine/tools/toolContract';

/** One glyph plus the stroke settings it is drawn with (they differ per icon). */
export interface ChartToolIconSpec {
  node: ReactNode;
  viewBox?: string;
  strokeWidth?: number;
  linecap?: 'butt' | 'round';
  linejoin?: 'miter' | 'round';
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
   * The settings the drawing toolbar edits directly, by setting input id. A tool leaves out
   * the ids it has no input for, which is how the toolbar gets the buttons it shows.
   */
  readonly toolbarStyle?: {
    readonly lineStyleId?: string;
    /** The colour row that recolours every line the drawing paints, which the line colour button edits instead. */
    readonly oneColorStyleId?: string;
    readonly fillColorId?: string;
    readonly textColorId?: string;
    readonly textInputId?: string;
  };
};
