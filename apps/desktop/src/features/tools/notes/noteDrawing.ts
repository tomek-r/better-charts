import type { ChartDrawingRules } from '../../chart/engine/drawings/toolDrawings';
import type { SettingInputDefinition } from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { screenPointOf, timePriceOf } from '../geometry/anchorPoint';
import type { PanePoint } from '../geometry/lineGeometry';
import {
  anchorDragHandle,
  pointDrawingToolOf,
  type GeometricDrawingContext,
  type GeometricHandle,
  type GeometricToolSpec,
} from '../geometry/pointDrawingTool';
import { linePoints } from '../lines/lineSettings';

/**
 * What the note tools share: the rail group they sit in, the one anchor they place and the drag handle
 * that moves it, and the plugin shape a note tool declares itself through. A note tool names its own
 * rows, toolbar style, paint and hit test; the anchor, its handle and the plugin shape stay here.
 */

/** The rail group the note tools share: the text labels and marks, in their own section. */
export const NOTES_RAIL_GROUP = { id: 'text-notes', label: 'Text and notes' } as const;

/** A note places one anchor, holding one time and one price, on a bar slot. */
const NOTE_POINT_COUNT = 1;
const NOTE_ANCHOR_KIND = 'timePrice' as const;
const NOTE_ANCHOR_INDEX = 0;

/** The handle id of the note's one anchor. */
const NOTE_ANCHOR_HANDLE_ID = 'anchor';

/** One note anchor as the note tools read it: its price and the pane point it stands on. */
export interface NoteAnchor {
  readonly price: number;
  readonly point: PanePoint;
}

/** What one note tool declares itself: its identity, its rows, its toolbar style and how it paints and hit-tests. */
export interface NoteToolSpec<Id extends string = string> {
  readonly id: Id;
  readonly label: string;
  readonly icon: ChartToolIconSpec;
  readonly toolbarStyle: ChartToolPlugin['toolbarStyle'];
  readonly inputs: readonly SettingInputDefinition[];
  readonly styles: readonly SettingStyleDefinition[];
  readonly paint: GeometricToolSpec['paint'];
  readonly hitTest: GeometricToolSpec['hitTest'];
}

/** The price and pane point of the note's anchor, or null while the anchor is missing or off the pane. */
export function noteAnchorOf(context: GeometricDrawingContext): NoteAnchor | null {
  const anchor = timePriceOf(context.anchors[NOTE_ANCHOR_INDEX]);
  if (anchor === undefined) {
    return null;
  }
  const point = screenPointOf(context.host.geometry, anchor, NOTE_ANCHOR_KIND);
  return point === null ? null : { price: anchor.price, point };
}

/** The pane point of the note's anchor, or null while the anchor is missing or off the pane. */
export function noteAnchorPoint(context: GeometricDrawingContext): PanePoint | null {
  return noteAnchorOf(context)?.point ?? null;
}

/** The one drag handle on the note's anchor, which moves that anchor alone. */
export function noteAnchorHandles(context: GeometricDrawingContext): GeometricHandle[] {
  const point = noteAnchorPoint(context);
  return point === null ? [] : [anchorDragHandle(NOTE_ANCHOR_HANDLE_ID, NOTE_ANCHOR_INDEX, point)];
}

/** The plugin of one note tool: the shared rail group and anchor, with what the tool declares itself. */
export function notePluginOf<Id extends string>(spec: NoteToolSpec<Id>): ChartToolPlugin<Id> {
  const rules = noteRulesOf(spec.inputs, spec.styles);
  return {
    id: spec.id,
    label: spec.label,
    icon: spec.icon,
    railGroup: NOTES_RAIL_GROUP,
    cursor: 'crosshair',
    placesDrawings: true,
    toolbarStyle: spec.toolbarStyle,
    inputs: rules.inputs,
    styles: rules.styles,
    points: rules.points,
    toolClass: pointDrawingToolOf({
      toolId: spec.id,
      pointCount: NOTE_POINT_COUNT,
      anchorKind: NOTE_ANCHOR_KIND,
      rules,
      paint: spec.paint,
      hitTest: spec.hitTest,
      handlesFor: noteAnchorHandles,
    }),
  };
}

/** The rules of a note tool: its rows and the one anchor it places. */
function noteRulesOf(
  inputs: readonly SettingInputDefinition[],
  styles: readonly SettingStyleDefinition[],
): ChartDrawingRules {
  return { inputs, styles, points: linePoints(NOTE_POINT_COUNT, NOTE_ANCHOR_KIND) };
}
