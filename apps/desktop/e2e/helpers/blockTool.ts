import { expect } from '@playwright/test';
import type {
  ChartDrawingTextEditRequest,
  ChartDrawingTextLook,
  ChartToolHost,
} from '../../src/features/chart/engine/tools/toolContract';
import type { PanePoint } from '../../src/features/tools/geometry/lineGeometry';
import {
  pointDrawingToolOf,
  type GeometricToolSpec,
  type PointDrawingTool,
} from '../../src/features/tools/geometry/pointDrawingTool';
import { createPreviewToolHost } from './fakeToolHost';

/**
 * What the node specs that drive a tool drawing one text block share, on the host that maps a pane point to a
 * time and a price: the look its block is painted in, the spec of such a tool, the tool itself with the
 * reports its host gathers, and the presses a case places and edits it with. No browser: a press goes
 * straight to the tool class.
 */

/** The look every text block of those tools is painted in. */
export const TEXT_BLOCK_LOOK: ChartDrawingTextLook = {
  fontSize: 14,
  bold: false,
  italic: false,
  color: '#ffffff',
  paddingX: 4,
  paddingY: 2,
  align: 'center',
  placeholder: 'Note',
};

/** What a one-block tool declares: the anchors it places, the inputs its settings dialog lists and its paint. */
export interface BlockToolParts {
  /** The id the tool is registered under. */
  readonly toolId: string;
  /** How many presses place one drawing, which is both the fewest and the most it takes. */
  readonly anchorCount: number;
  /** What each of its anchors holds: a time, a price, or both. */
  readonly anchorKind: GeometricToolSpec['anchorKind'];
  /** The rows its settings dialog lists. */
  readonly inputs: GeometricToolSpec['rules']['inputs'];
  /** Paints a drawing; omitted paints nothing, as a case that reads only the reports of its host asks. */
  readonly paint?: GeometricToolSpec['paint'];
  /** Whether a drawing holds a pane point; omitted holds every one, as a case that presses its own spot asks. */
  readonly hitTest?: GeometricToolSpec['hitTest'];
  /** The text block a drawing reports; omitted leaves the drawing without one. */
  readonly textBlockOf?: GeometricToolSpec['textBlockOf'];
  /** The handles a selected drawing shows; omitted keeps it handle-less. */
  readonly handlesFor?: GeometricToolSpec['handlesFor'];
  /** The grip a press grabs where no painted handle lies; omitted grabs painted handles only. */
  readonly gripAt?: GeometricToolSpec['gripAt'];
  /** The block a press at a spot opens the editor on; omitted asks `textBlockOf` instead. */
  readonly textBlockAt?: GeometricToolSpec['textBlockAt'];
  /** The block one step after the named one of a drawing that holds several; omitted walks none. */
  readonly nextTextBlock?: GeometricToolSpec['nextTextBlock'];
  /** The settings a spot puts a drawing's block at; omitted sets no setting from the pointer. */
  readonly settingsAtSpot?: GeometricToolSpec['settingsAtSpot'];
}

/** A drawing that paints no pixel of its own. */
function paintNothing(): void {
  // The cases that leave the paint out read the settings the tool reports, not the pixels of its drawings.
}

/** A drawing that holds every pane point. */
function hitEveryPoint(): boolean {
  return true;
}

/** The spec of a one-block tool: its anchors, its inputs and the block, handles and settings a case adds. */
export function blockToolSpec(parts: BlockToolParts): GeometricToolSpec {
  return {
    toolId: parts.toolId,
    pointCount: parts.anchorCount,
    anchorKind: parts.anchorKind,
    rules: {
      inputs: parts.inputs,
      points: { min: parts.anchorCount, max: parts.anchorCount, anchor: parts.anchorKind },
    },
    paint: parts.paint ?? paintNothing,
    hitTest: parts.hitTest ?? hitEveryPoint,
    ...(parts.textBlockOf === undefined ? {} : { textBlockOf: parts.textBlockOf }),
    ...(parts.textBlockAt === undefined ? {} : { textBlockAt: parts.textBlockAt }),
    ...(parts.nextTextBlock === undefined ? {} : { nextTextBlock: parts.nextTextBlock }),
    ...(parts.handlesFor === undefined ? {} : { handlesFor: parts.handlesFor }),
    ...(parts.gripAt === undefined ? {} : { gripAt: parts.gripAt }),
    ...(parts.settingsAtSpot === undefined ? {} : { settingsAtSpot: parts.settingsAtSpot }),
  };
}

/** One tool built on the preview host, with everything that host gathered for the case it serves. */
export interface BlockToolRun {
  readonly tool: PointDrawingTool;
  /** The text edits the tool asked the app for, in the order it asked. */
  readonly textEdits: readonly ChartDrawingTextEditRequest[];
  /** How many changes the tool reported to the app. */
  changeCount(): number;
  /** How many repaints the tool asked the app for. */
  repaintCount(): number;
}

/**
 * The tool of that spec on the preview host, selecting every drawing it places: the edits, changes and
 * repaints it reports are gathered here for the case to read.
 */
export function blockToolRun(spec: GeometricToolSpec): BlockToolRun {
  const textEdits: ChartDrawingTextEditRequest[] = [];
  let changes = 0;
  let repaints = 0;
  // The host and the tool each need the other: the host is built first and reaches the tool through this cell.
  let tool: PointDrawingTool | null = null;
  const host: ChartToolHost = {
    ...createPreviewToolHost(),
    drawingPlaced: (drawingId) => {
      tool?.drawings.select(drawingId);
    },
    requestTextEdit: (request) => {
      textEdits.push(request);
    },
    drawingsChanged: () => {
      changes += 1;
    },
    requestRepaint: () => {
      repaints += 1;
    },
  };
  const created = new (pointDrawingToolOf(spec))(host);
  tool = created;
  return { tool: created, textEdits, changeCount: () => changes, repaintCount: () => repaints };
}

/** The pointer down on a spot to place the next anchor, the button left held. */
export function pressAnchorAt(tool: PointDrawingTool, point: PanePoint): void {
  expect(tool.pointerDown(point.x, point.y, 'startNewDrawing')).toBe(true);
}

/** One press of a spot taken whole: the anchor is placed and the button released. */
export function placeAnchorAt(tool: PointDrawingTool, point: PanePoint): void {
  pressAnchorAt(tool, point);
  tool.pointerUp('released');
}

/** The pointer down on a placed drawing to edit it, the button left held. */
export function pressDrawingAt(tool: PointDrawingTool, point: PanePoint): void {
  expect(tool.pointerDown(point.x, point.y, 'editExistingDrawing')).toBe(true);
}

/** A spec's drawing locked, with the run the case reads and the id the tool gave the drawing. */
export interface LockedBlockToolRun {
  readonly run: BlockToolRun;
  readonly drawingId: string;
}

/** Places the one drawing the spec makes at that point and locks it, as a case about a locked drawing asks. */
export function placeLockedDrawing(spec: GeometricToolSpec, point: PanePoint): LockedBlockToolRun {
  const run = blockToolRun(spec);
  placeAnchorAt(run.tool, point);
  const [drawingId] = run.tool.drawings.drawingIds();
  expect(run.tool.drawings.setLocked(drawingId, true)).toBe(true);
  return { run, drawingId };
}
