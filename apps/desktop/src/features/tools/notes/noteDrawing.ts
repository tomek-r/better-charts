import type { ChartDrawingRules } from '../../chart/engine/drawings/toolDrawings';
import type { SettingInputDefinition } from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { screenPointOf, timePriceOf, type GeometricAnchor } from '../geometry/anchorPoint';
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
 * What the note tools share: the rail group they sit in, the anchors they place and the drag handles that
 * move them, and the plugin shape a note tool declares itself through. A note tool names its own rows,
 * toolbar style, paint, hit test, text block, emptiness and handles; the anchors, the default handles on
 * them and the plugin shape stay here.
 */

/** The rail group the note tools share: the text labels and marks, in their own section. */
export const NOTES_RAIL_GROUP = { id: 'text-notes', label: 'Text and notes' } as const;

/**
 * A note places one anchor on a bar slot unless it names more, each holding a time and a price unless its tool
 * says otherwise.
 */
const NOTE_POINT_COUNT = 1;
export const NOTE_ANCHOR_KIND = 'timePrice' as const;

/** The index of a note's first anchor, the only one most notes place. */
export const NOTE_ANCHOR_INDEX = 0;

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
  /** The commands the note's More menu offers for its own model, as the plugin declares them. */
  readonly menuCommands?: ChartToolPlugin['menuCommands'];
  /** How the note writes its text into its settings, as the plugin declares it. */
  readonly textSettings?: ChartToolPlugin['textSettings'];
  readonly inputs: readonly SettingInputDefinition[];
  readonly styles: readonly SettingStyleDefinition[];
  readonly paint: GeometricToolSpec['paint'];
  readonly hitTest: GeometricToolSpec['hitTest'];
  /** The prices a selected note tags on the price axis; omitted tags none. */
  readonly priceTagPrices?: GeometricToolSpec['priceTagPrices'];
  /** How many presses place one note: omitted places the one anchor, and every further press places another. */
  readonly pointCount?: GeometricToolSpec['pointCount'];
  /** The anchors a body drag that starts at (x, y) moves; omitted moves every anchor the note holds. */
  readonly bodyDragAnchors?: GeometricToolSpec['bodyDragAnchors'];
  /** The anchor a placement keeps in place of its pressed one while Shift is held; omitted keeps it as it is. */
  readonly shiftPlacementAnchor?: GeometricToolSpec['shiftPlacementAnchor'];
  /** What each anchor of the note holds; omitted holds both a time and a price, as every note but Signpost does. */
  readonly anchorKind?: GeometricToolSpec['anchorKind'];
  /**
   * The settings that put the note's pivot on that spot, given the anchors the note holds there; omitted
   * keeps the note's settings as they are.
   */
  readonly settingsAtSpot?: GeometricToolSpec['settingsAtSpot'];
  /** The text block a press edits and a placement opens the editor on; omitted opens no editor. */
  readonly textBlockOf?: GeometricToolSpec['textBlockOf'];
  /** The text block that holds the text at a point; omitted keeps the geometric tool's own. */
  readonly textBlockAt?: GeometricToolSpec['textBlockAt'];
  /** The next or previous text a step moves to; omitted keeps the geometric tool's own. */
  readonly nextTextBlock?: GeometricToolSpec['nextTextBlock'];
  /** The handle a press grabs at a point; omitted keeps the geometric tool's own. */
  readonly gripAt?: GeometricToolSpec['gripAt'];
  /** The part of the note the pointer rests on at a point; omitted keeps the geometric tool's own. */
  readonly hoverPartAt?: GeometricToolSpec['hoverPartAt'];
  /** The settings that leave a note with nothing to show yet; omitted makes every note never empty. */
  readonly isEmptyDrawing?: ChartDrawingRules['isEmptyDrawing'];
  /** The handles the selected note shows; omitted keeps the default handles on the note's own anchors. */
  readonly handlesFor?: GeometricToolSpec['handlesFor'];
  /** Whether the note keeps which of its drawings the pointer rests on; omitted leaves it unaware. */
  readonly tracksHover?: GeometricToolSpec['tracksHover'];
}

/** The price and pane point of the note's anchor at `index`, or null while it is missing or off the pane. */
export function noteAnchorAt(context: GeometricDrawingContext, index: number): NoteAnchor | null {
  const anchor = timePriceOf(context.anchors[index]);
  if (anchor === undefined) {
    return null;
  }
  const point = screenPointOf(context.host.geometry, anchor, NOTE_ANCHOR_KIND);
  return point === null ? null : { price: anchor.price, point };
}

/** The price and pane point of the note's one anchor, or null while the anchor is missing or off the pane. */
export function noteAnchorOf(context: GeometricDrawingContext): NoteAnchor | null {
  return noteAnchorAt(context, NOTE_ANCHOR_INDEX);
}

/** The pane point of the note's anchor, or null while the anchor is missing or off the pane. */
export function noteAnchorPoint(context: GeometricDrawingContext): PanePoint | null {
  return noteAnchorOf(context)?.point ?? null;
}

/** The time the note's anchor holds, or null while the drawing holds no anchor or an anchor without a time. */
export function noteAnchorTime(anchors: readonly GeometricAnchor[]): number | null {
  const anchor = anchors[NOTE_ANCHOR_INDEX];
  return anchor !== undefined && 'timeMs' in anchor ? anchor.timeMs : null;
}

/** The one drag handle on the note's anchor, which moves that anchor alone. */
export function noteAnchorHandles(context: GeometricDrawingContext): GeometricHandle[] {
  const point = noteAnchorPoint(context);
  return point === null ? [] : [anchorDragHandle(NOTE_ANCHOR_HANDLE_ID, NOTE_ANCHOR_INDEX, point)];
}

/** The plugin of one note tool: the shared rail group and anchors, with what the tool declares itself. */
export function notePluginOf<Id extends string>(spec: NoteToolSpec<Id>): ChartToolPlugin<Id> {
  const pointCount = spec.pointCount ?? NOTE_POINT_COUNT;
  const anchorKind = spec.anchorKind ?? NOTE_ANCHOR_KIND;
  const rules = noteRulesOf(spec, linePoints(pointCount, anchorKind));
  return {
    id: spec.id,
    label: spec.label,
    icon: spec.icon,
    railGroup: NOTES_RAIL_GROUP,
    cursor: 'crosshair',
    placesDrawings: true,
    toolbarStyle: spec.toolbarStyle,
    ...(spec.menuCommands === undefined ? {} : { menuCommands: spec.menuCommands }),
    ...(spec.textSettings === undefined ? {} : { textSettings: spec.textSettings }),
    inputs: rules.inputs,
    styles: rules.styles,
    points: rules.points,
    toolClass: pointDrawingToolOf({
      toolId: spec.id,
      pointCount,
      anchorKind,
      rules,
      paint: spec.paint,
      hitTest: spec.hitTest,
      ...(spec.priceTagPrices === undefined ? {} : { priceTagPrices: spec.priceTagPrices }),
      handlesFor: spec.handlesFor ?? noteAnchorHandles,
      ...(spec.bodyDragAnchors === undefined ? {} : { bodyDragAnchors: spec.bodyDragAnchors }),
      ...(spec.shiftPlacementAnchor === undefined ? {} : { shiftPlacementAnchor: spec.shiftPlacementAnchor }),
      ...(spec.settingsAtSpot === undefined ? {} : { settingsAtSpot: spec.settingsAtSpot }),
      ...(spec.textBlockOf === undefined ? {} : { textBlockOf: spec.textBlockOf }),
      ...(spec.textBlockAt === undefined ? {} : { textBlockAt: spec.textBlockAt }),
      ...(spec.nextTextBlock === undefined ? {} : { nextTextBlock: spec.nextTextBlock }),
      ...(spec.gripAt === undefined ? {} : { gripAt: spec.gripAt }),
      ...(spec.hoverPartAt === undefined ? {} : { hoverPartAt: spec.hoverPartAt }),
      ...(spec.tracksHover === undefined ? {} : { tracksHover: spec.tracksHover }),
    }),
  };
}

/** The rules of a note tool: its rows, the anchors it places and the emptiness it declares. */
function noteRulesOf<Id extends string>(
  spec: NoteToolSpec<Id>,
  points: ChartDrawingRules['points'],
): ChartDrawingRules {
  return {
    inputs: spec.inputs,
    styles: spec.styles,
    points,
    ...(spec.isEmptyDrawing === undefined ? {} : { isEmptyDrawing: spec.isEmptyDrawing }),
  };
}
