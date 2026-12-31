import { palette } from '../../../shared/theme/palette';
import type { TimeModel } from '../../chart/engine/bars/timeModel';
import { ChartDrawingCollection, type ChartDrawingEntry } from '../../chart/engine/drawings/chartDrawingCollection';
import type { ChartDrawingPoint } from '../../chart/engine/drawings/drawingRecord';
import { PRICE_PANE } from '../../chart/engine/drawings/drawingPaneStore';
import type {
  ChartDrawingAnchor,
  ChartDrawingFactory,
  ChartDrawingRules,
  ChartDrawingShape,
} from '../../chart/engine/drawings/toolDrawings';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import { resolveSettingValues } from '../../chart/engine/settings/settingsSchema';
import type {
  ChartDrawingPaintTarget,
  ChartDrawingTextEditRequest,
  ChartDrawingTextLook,
  ChartDrawTarget,
  ChartPointerDownPurpose,
  ChartPointerUpOutcome,
  ChartTool,
  ChartToolHost,
} from '../../chart/engine/tools/toolContract';
import { boxHolds, type TextBlockBox } from '../notes/textBlock';
import {
  anchorFromPointer,
  fromDrawingPoint,
  magnetAnchorFromPointer,
  slotOrZeroOf,
  timePriceOf,
  toDrawingPoint,
  translateAnchors,
  type GeometricAnchor,
  type PointerTimeReach,
} from './anchorPoint';
import {
  drawHandleCircle,
  drawHandleSquare,
  drawPriceAxisAnchorTags,
  drawStyledSegment,
  type TextHitBox,
} from './canvasDraw';
import { MIN_FREEHAND_ANCHORS, type FreehandStroke } from './freehandStroke';
import type { PanePoint } from './lineGeometry';
import type { LineDrawStyle } from './lineSettingsSchemas';
import { routePress, type PressBranches } from './paneBounds';

/**
 * The placement and edit gestures every geometric drawing shares: a trend line, a horizontal line, a
 * ray, a channel, a triangle and their siblings differ only in how they paint themselves, how they
 * are hit and which handles they offer. One tool class turns a `GeometricToolSpec` into a `ChartTool`,
 * so a new drawing is a spec and no new pointer handling.
 *
 * Placing is one press per anchor, the tool's `pointCount` of them, with the half-placed anchors and
 * the pointer painted as a preview in between. The collection owns the committed drawings (ids, paint
 * order, selection, lock, visibility, settings, records); the spec owns the geometry and the pixels.
 * Editing is offered to this tool even while another one is active: a press inside the `+ Add text`
 * cue opens the app's text editor on the tool's own text, a press on one of the drawing's own text
 * boxes (its spec's `textBoxAt`) opens it on that text, a press on a handle of the selected unlocked
 * drawing drags that handle — a painted one, or the grip its spec offers where no painted handle lies —
 * a press on the text block its spec reports drags the drawing or opens the editor on a still click,
 * and a press on its body moves the whole drawing.
 */

/** How close a press must be to a handle's centre to grab it, in pane CSS px. */
const HANDLE_HIT_RADIUS_PX = 7;
/** How far a press on a text block may travel in pane CSS px before it moves the drawing instead of editing it. */
const TEXT_BLOCK_CLICK_TRAVEL_PX = 3;
/** The settings key of a drawing's text, the id `textSettingsInputs` gives it. */
const TEXT_SETTING_KEY = 'text';

/** What a grip's drag puts on its drawing at once: the anchors it holds from then on and the settings beside them. */
export interface GeometricGripResize {
  readonly anchors: readonly GeometricAnchor[];
  readonly settings: SettingValues;
}

/** One handle of a selected drawing: where it sits now and how a drag through it moves the anchors. */
export interface GeometricHandle {
  id: string;
  x: number;
  y: number;
  shape: 'circle' | 'square';
  onDrag: (
    startAnchors: readonly GeometricAnchor[],
    targetAnchor: GeometricAnchor,
    barSeries: TimeModel,
  ) => GeometricAnchor[];
  /**
   * The settings a drag through this handle sets, merged into the settings the drag began with instead of
   * moving anchors; omitted moves the drawing's anchors through `onDrag`. A cancelled drag puts the
   * starting settings back.
   */
  settingsDrag?(pointer: PanePoint): SettingValues;
  /**
   * One drag through a grip, a handle the drawing offers without painting it: the anchors the drawing holds
   * from then on and the settings it is shown with, merged into the settings the drag began with. A
   * cancelled drag puts both back. Omitted: a drag moves anchors through `onDrag`.
   */
  resizeDrag?(pointer: PanePoint): GeometricGripResize;
  /**
   * The anchor a drag through this handle uses in place of the pointer's while Shift is held, asked only
   * then: `pointer` is the anchor the pointer names, `startAnchors` the anchors the drag began with, and a
   * null answer keeps the pointer's own anchor. Omitted: Shift adds nothing.
   */
  shiftDragTarget?(
    pointer: GeometricAnchor,
    startAnchors: readonly GeometricAnchor[],
    host: ChartToolHost,
  ): GeometricAnchor | null;
}

/** One text block a drawing paints: where it sits, what the editor shows it as, and the text it holds now. */
export interface GeometricTextBlock {
  /** The box the block covers in pane CSS px, which a press inside moves the drawing by or edits. */
  readonly box: TextBlockBox;
  /** The pane point the editor stands on, which the edit request names as its (x, y). */
  readonly pivot: PanePoint;
  /** The fraction of the editor's own width and height that stays on `pivot`. */
  readonly origin: { readonly x: number; readonly y: number };
  /** The look of the text as the drawing paints it. */
  readonly look: ChartDrawingTextLook;
  /** The text the drawing holds now, which the editor opens with. */
  readonly text: string;
  /** The settings key the edit writes; omitted writes the tool's own text setting. */
  readonly textKey?: string;
  /** The rotation the block is painted at, in radians; omitted while it is painted upright. */
  readonly angle?: number;
}

/**
 * Everything a spec is told when it paints or hit-tests one drawing. `drawingId` is null for the
 * half-placed preview, which the collection does not hold yet, and `isPreview` says the same in one
 * flag. A paint reports the box a press opens the text editor at through `setTextHitBox`: the `+ Add
 * text` cue it drew, or the text it drew instead; a paint that drew neither reports undefined.
 */
export interface GeometricDrawingContext {
  host: ChartToolHost;
  drawingId: string | null;
  anchors: readonly GeometricAnchor[];
  settings: SettingValues;
  selected: boolean;
  /**
   * Whether the pointer rests on this drawing, so its paint can show what it shows while hovered; always false
   * for a tool whose spec does not ask for it through `GeometricToolSpec.tracksHover`.
   */
  readonly hovered: boolean;
  isPreview: boolean;
  /** Whether the app's text editor is open on this drawing, so its text is painted by the editor instead. */
  readonly editingText?: boolean;
  /**
   * Whether the app's editor holds the one text `textKey` names right now, so a drawing of several texts
   * leaves the text being edited to the editor and still paints the others.
   */
  isEditingTextKey?: (textKey: string) => boolean;
  /** The part of this drawing the pointer rests on, which the paint highlights; none while it rests on no part. */
  readonly hoveredPart?: string;
  setTextHitBox?: (box: TextHitBox | undefined) => void;
}

/** One press of a placement that takes presses until the user ends it: the anchor pressed, and those placed before. */
export interface PlacementPress {
  readonly anchor: GeometricAnchor;
  readonly anchors: readonly GeometricAnchor[];
}

/**
 * What one press does to such a placement: it goes on placing with the anchors it names, it finishes the
 * drawing with them, or it is ignored, which leaves the placement as it was and goes on placing.
 */
export type PlacementStep =
  | { readonly kind: 'placing'; readonly anchors: readonly GeometricAnchor[] }
  | { readonly kind: 'finished'; readonly anchors: readonly GeometricAnchor[] }
  | { readonly kind: 'ignored' };

/**
 * One text of a drawing that a press opens the editor on, as the spec's `textBoxAt` answers it: the box the
 * text covers in pane CSS px, the settings key an edit of it writes and what it holds right now.
 */
export interface GeometricTextBox extends TextHitBox {
  /** The settings key the edit writes: the setting this text of the drawing lives under. */
  readonly textKey: string;
  /** The text the drawing carries now, which the editor opens with. */
  readonly currentText: string;
}
/** What one kind of geometric drawing is: its anchors, its pixels and the handles it offers. */
export interface GeometricToolSpec {
  readonly toolId: string;
  /** How many presses place one drawing: 1, 2 or 3, or the most a placement that takes presses may hold. */
  readonly pointCount: number;
  /**
   * When one press finishes a placement, for a tool that takes presses until the user ends the drawing: the
   * press is told the anchor it placed and those placed before it. Omitted adds every press and commits the
   * drawing once `pointCount` anchors are placed, as every fixed-count tool does.
   */
  placementPress?(host: ChartToolHost, press: PlacementPress): PlacementStep;
  /**
   * The settings a drawing starts with beside the rules' defaults: what a placement works out from the
   * anchors it is placing. The committed drawing and the preview of those same anchors read them here,
   * so finishing a drawing changes nothing it paints. Omitted starts every drawing at the defaults.
   */
  placedSettings?(host: ChartToolHost, anchors: readonly GeometricAnchor[]): SettingValues;
  /**
   * The collector one freehand stroke is drawn into: naming it makes the placement a whole stroke per gesture
   * instead of an anchor per press, and `pointCount` bounds no stroke. The press adds the stroke's first
   * anchor, every move with the button held adds the next one, and the release ends the stroke as one drawing
   * — which leaves the tool picked for the next stroke. A stroke of one anchor is dropped, and so is one that
   * a cancelled release or Escape ends.
   */
  freehandPlacement?(): FreehandStroke;
  /** What each of its anchors holds: a time, a price, or both. */
  readonly anchorKind: ChartDrawingAnchor;
  readonly rules: ChartDrawingRules;
  paint(target: ChartDrawingPaintTarget, ctx: GeometricDrawingContext): void;
  hitTest(x: number, y: number, ctx: GeometricDrawingContext): boolean;
  /**
   * One text of the drawing the pointer at (x, y) is on, which a press opens the editor on: the box its
   * editor stands at, the setting the edit writes and the text it holds now; null while the pointer is on
   * no text of the drawing. Omitted by a spec whose drawing holds only the tool's own text.
   */
  textBoxAt?(x: number, y: number, ctx: GeometricDrawingContext): GeometricTextBox | null;
  /**
   * The text block of the drawing the pointer edits, which a press inside it drags the whole drawing by and
   * a still click opens the editor on: the block's box, pivot, origin, look and text; null while the
   * drawing holds no block. Omitted by a spec whose drawing opens no editor on its body, and then a placement
   * asks for no editor either.
   */
  textBlockOf?(ctx: GeometricDrawingContext): GeometricTextBlock | null;
  /**
   * The block of that drawing under the spot (x, y) in pane CSS px, which a press asks instead of
   * `textBlockOf`: null while the spot lies on no block. Omitted asks `textBlockOf` and tests its box.
   */
  textBlockAt?(x: number, y: number, ctx: GeometricDrawingContext): GeometricTextBlock | null;
  /**
   * The text block one step after the block the key names, which the host opens the editor on as the user
   * walks a drawing's texts: `step` is 1 for the next block and -1 for the previous one, and null answers
   * while there is none. Omitted: the drawing's texts are never walked.
   */
  nextTextBlock?(ctx: GeometricDrawingContext, textKey: string, step: 1 | -1): GeometricTextBlock | null;
  /**
   * The settings that put the drawing's text block pivot on that spot, given the anchors the drawing holds
   * there: a half-placed preview paints with them at the pointer, a placed drawing is given them for the spot
   * of its last press, and a drag sets them beside the anchors it moves. Omitted: nothing follows the pointer.
   */
  settingsAtSpot?(spot: PanePoint, anchors: readonly GeometricAnchor[], host: ChartToolHost): SettingValues;
  /**
   * The part of the selected drawing the pointer at (x, y) rests on, named as the paint is told it through
   * `GeometricDrawingContext.hoveredPart`; null while it rests on none. Omitted by a spec with no parts.
   */
  hoverPartAt?(x: number, y: number, ctx: GeometricDrawingContext): string | null;
  /**
   * Whether the tool keeps which of its visible drawings the pointer rests on, which it answers by the spec's
   * `hitTest` topmost first and tells the drawing through `GeometricDrawingContext.hovered`, repainting only
   * when that drawing changes; a locked drawing counts too. Omitted: no pointer move walks the drawings.
   */
  readonly tracksHover?: true;
  /**
   * The anchors the drawing holds once its last press is released, which may be more than the presses, or null
   * while the chart cannot place them: the placement is then dropped and nothing is committed. Omitted commits
   * the pressed anchors as they are.
   */
  completeAnchors?(host: ChartToolHost, anchors: readonly GeometricAnchor[]): GeometricAnchor[] | null;
  /** The anchors a body drag leaves once every anchor was translated; omitted keeps the translated ones. */
  moveBody?(startAnchors: readonly GeometricAnchor[], translated: readonly GeometricAnchor[]): GeometricAnchor[];
  /**
   * The anchor a placement keeps in place of the one its press adds while Shift is held, asked only then:
   * `anchor` is the anchor the press added, `placedAnchors` the ones already placed, and a null answer keeps
   * the added anchor as it is. Omitted: Shift adds nothing.
   */
  shiftPlacementAnchor?(
    anchor: GeometricAnchor,
    placedAnchors: readonly GeometricAnchor[],
    host: ChartToolHost,
  ): GeometricAnchor | null;
  /**
   * The anchors a body drag that starts at (x, y) in pane CSS px moves, named by index into the drawing's
   * anchors, so a drawing whose parts travel apart moves only the anchors the press names. A null answer, and
   * no hook at all, moves every anchor by the same travel.
   */
  bodyDragAnchors?(x: number, y: number, ctx: GeometricDrawingContext): readonly number[] | null;
  /** The handles a selected drawing shows, in pane CSS px; omitted keeps the drawing handle-less. */
  handlesFor?(ctx: GeometricDrawingContext): GeometricHandle[];
  /**
   * The grip a press at (x, y) grabs while no painted handle lies under it: a handle the drawing offers
   * without painting one, asked only on the selected unlocked drawing; null while it grabs no grip.
   * Omitted: only the painted handles are grabbable.
   */
  gripAt?(x: number, y: number, ctx: GeometricDrawingContext): GeometricHandle | null;
  /** The anchor prices a selected drawing tags on the price axis; omitted keeps the axis clean. */
  priceTagPrices?(anchors: readonly GeometricAnchor[], settings: SettingValues, host: ChartToolHost): readonly number[];
  /** The bars changed, for a spec whose geometry is derived from them rather than from its anchors. */
  onBarsChanged?(host: ChartToolHost, anchors: readonly GeometricAnchor[], settings: SettingValues): void;
}

/** A press that edits a committed drawing: the anchors it started from and the handle it grabbed. */
interface DrawingDrag {
  readonly drawingId: string;
  readonly startAnchors: readonly GeometricAnchor[];
  readonly startPointer: GeometricAnchor;
  /** The settings the drag started with, which a cancelled settings drag puts back. */
  readonly startSettings: SettingValues;
  /** Where the press landed in pane CSS px, which a text block click measures its travel from. */
  readonly press: PanePoint;
  /** The pivot the drawing's text block stood on at the press, which a body drag's spot travels from. */
  readonly startPivot: PanePoint | null;
  /** The handle the press grabbed, or null while the whole drawing moves. */
  readonly handle: GeometricHandle | null;
  /** The anchors a body drag moves, which the spec named for the press spot, or null while every anchor moves. */
  readonly movedAnchorIndices: readonly number[] | null;
  /** The text block under the press, which a still click opens the editor on; cleared once the press travels. */
  textBlock: GeometricTextBlock | null;
  /** Whether a move already applied the drag's change, so a release has an edit to report. */
  changed: boolean;
}

/** The id and box of the text area the last selected paint reported, which a press turns into an editor. */
interface TextCue {
  readonly drawingId: string;
  readonly box: TextHitBox;
}

/** The part of a drawing the pointer rests on: which drawing it belongs to and the part itself. */
interface HoveredPart {
  readonly drawingId: string;
  readonly part: string;
}

/** The handle or grip a press at (x, y) grabs on one drawing of the tool, null while it grabs none. */
type DrawingGrabAt = (drawing: PointDrawing, x: number, y: number) => GeometricHandle | null;

/**
 * One drawing of the tool: its anchors and the settings it is shown with. Everything the collection
 * owns (the id, the lock, the visibility, the settings and the stored record) stays with the
 * collection; this wrapper only answers what the spec knows.
 */
class PointDrawing implements ChartDrawingShape {
  /** The id the collection keeps this drawing under; known once it has been added. */
  drawingId: string | null = null;
  private selected = false;
  private hovered = false;
  private settings: SettingValues = {};
  /** The text box the last paint drew, which a press anywhere in it also selects the drawing by. */
  private cue: TextHitBox | null = null;

  constructor(
    private readonly spec: GeometricToolSpec,
    private readonly host: ChartToolHost,
    private readonly currentAnchors: readonly GeometricAnchor[],
    private readonly grabAt: DrawingGrabAt,
  ) {}

  /** The anchors as the pane reads them, which is what the spec paints and hit-tests. */
  anchors(): readonly GeometricAnchor[] {
    return this.currentAnchors;
  }

  points(): ChartDrawingPoint[] {
    return pointsOf(this.currentAnchors, this.spec.anchorKind, storagePrecisionOf(this.host, this.drawingId));
  }

  /**
   * Whether the drawing contains the spot: its painted text cue, a handle or grip it offers while selected and
   * unlocked, or its body itself.
   */
  contains(x: number, y: number): boolean {
    if (this.cue !== null && insideBox(this.cue, x, y)) {
      return true;
    }
    if (this.grabAt(this, x, y) !== null) {
      return true;
    }
    return this.bodyContains(x, y);
  }

  /** Whether the spot lies on the drawing's body itself, which a press anywhere there moves the whole drawing. */
  bodyContains(x: number, y: number): boolean {
    return this.spec.hitTest(x, y, {
      host: this.host,
      drawingId: this.drawingId,
      anchors: this.currentAnchors,
      settings: this.settings,
      selected: this.selected,
      hovered: this.hovered,
      isPreview: false,
    });
  }

  visibilityChanged(): void {
    // A geometric drawing starts nothing while hidden and holds nothing to release.
  }

  settingsChanged(settings: SettingValues): void {
    this.settings = settings;
  }

  /** Keeps the state a hit test sees in step with the collection's selection. */
  markSelected(selected: boolean): void {
    this.selected = selected;
  }

  /** Keeps the state a hit test sees in step with the pointer resting on this drawing. */
  markHovered(hovered: boolean): void {
    this.hovered = hovered;
  }

  /** The cue this drawing's last paint reported, or null when it painted none. */
  rememberCue(box: TextHitBox | undefined): void {
    this.cue = box ?? null;
  }

  dispose(): void {
    // Nothing is held: the anchors and the settings are plain values.
  }
}

/** Turns stored anchors back into one of the tool's drawings; a point the anchor kind cannot carry refuses it. */
function drawingFactory(
  spec: GeometricToolSpec,
  host: ChartToolHost,
  grabAt: DrawingGrabAt,
): ChartDrawingFactory<PointDrawing> {
  return {
    restore: (points) => {
      const anchors: GeometricAnchor[] = [];
      for (const point of points) {
        const anchor = fromDrawingPoint(point, spec.anchorKind);
        if (anchor === undefined) {
          return undefined;
        }
        anchors.push(anchor);
      }
      return new PointDrawing(spec, host, anchors, grabAt);
    },
  };
}

/** The placement and edit gestures of one geometric drawing. */
export class PointDrawingTool implements ChartTool {
  readonly drawings: ChartDrawingCollection<PointDrawing>;
  /** The anchors clicked so far while a drawing is placed, empty when no placement is in progress. */
  private placement: GeometricAnchor[] = [];
  /** The anchor the current press started on; a release on it adds it to the placement. */
  private pressed: GeometricAnchor | null = null;
  /** Where the pointer is while a drawing is placed, for the rubber band. */
  private hover: GeometricAnchor | null = null;
  /** Where the pointer stands while a drawing is placed, which the preview's settings follow. */
  private pointerSpot: PanePoint | null = null;
  /** Where the pointer stood at the placement's last press, which a placed drawing's settings are taken at. */
  private pressSpot: PanePoint | null = null;
  /** The stroke a freehand press opened, which lives while the button it was pressed with stays down. */
  private stroke: FreehandStroke | null = null;
  private drag: DrawingDrag | null = null;
  private textCue: TextCue | null = null;
  private hoveredHandleId: string | null = null;
  /** The drawing the pointer rests on, which its next paint is told of as the hovered one. */
  private hoveredDrawingId: string | null = null;
  /** The part of the selected drawing the pointer rests on, which its next paint highlights. */
  private hoveredPart: HoveredPart | null = null;
  /** The settings a half-placed preview paints with: the tool's own defaults. */
  private readonly defaultSettings: SettingValues;
  /**
   * The handle or grip a press at (x, y) grabs on one drawing while it offers its handles, which the drawing's
   * `contains` shares with an editing press.
   */
  private readonly drawingGrabAt = (drawing: PointDrawing, x: number, y: number): GeometricHandle | null => {
    const entry = this.entryOfDrawing(drawing);
    if (entry === undefined || !this.offersHandles(entry)) {
      return null;
    }
    return this.grabAt(entry, x, y);
  };
  /** The tool's two press branches: place a drawing at the pointer, or edit the drawing at it. */
  private readonly drawingBranches: PressBranches = {
    place: (x, y) => this.beginPlacement(x, y),
    edit: (x, y) => this.beginEdit(x, y),
  };

  constructor(
    private readonly host: ChartToolHost,
    private readonly spec: GeometricToolSpec,
  ) {
    this.defaultSettings = resolveSettingValues(spec.rules, undefined);
    this.drawings = new ChartDrawingCollection<PointDrawing>(
      spec.rules,
      drawingFactory(spec, host, this.drawingGrabAt),
      () => host.requestRepaint(),
    );
  }

  /** A press, a handle or body drag, or a half-placed drawing is in progress. */
  hasGesture(): boolean {
    return this.pressed !== null || this.placement.length > 0 || this.drag !== null;
  }

  pointerDown(x: number, y: number, purpose: ChartPointerDownPurpose): boolean {
    return routePress(this.host, x, y, purpose, this.drawingBranches);
  }

  /**
   * A move drives the gesture it belongs to; with no gesture in progress it tracks what the pointer rests
   * on, which every tool hears, so a drawing of a tool that is not active keeps its own highlight.
   */
  pointerMove(x: number, y: number): boolean {
    if (this.drag !== null) {
      return this.moveDrag(x, y);
    }
    const stroke = this.stroke;
    if (stroke !== null) {
      return this.growStroke(stroke, x, y);
    }
    if (this.placement.length > 0) {
      return this.followPlacementPointer(x, y);
    }
    if (!this.hasGesture()) {
      this.trackHoveredHandle(x, y);
      this.trackHover(x, y);
    }
    return false;
  }

  /**
   * The pointer moves over the pane while this tool is active: the rubber band follows a placement, and a
   * pointer with no gesture in progress keeps the drawing it rests on and the part of it highlighted.
   */
  pointerHover(x: number, y: number): void {
    if (this.placement.length > 0) {
      this.followPlacementPointer(x, y);
      return;
    }
    if (this.hasGesture()) {
      return;
    }
    this.trackHover(x, y);
  }

  /** The pointer left the pane: no handle, drawing or part of one stays hovered, painted at most once. */
  pointerLeave(): void {
    const hovered = this.hoveredHandleId !== null || this.hoveredDrawingId !== null || this.hoveredPart !== null;
    this.hoveredHandleId = null;
    this.hoveredPart = null;
    this.setHoveredDrawing(null);
    if (hovered) {
      this.host.requestRepaint();
    }
  }

  pointerUp(outcome: ChartPointerUpOutcome): boolean {
    const stroke = this.stroke;
    if (stroke !== null) {
      return this.endStroke(stroke, outcome);
    }
    const commit = outcome === 'released';
    if (this.pressed !== null) {
      const anchor = this.pressed;
      this.pressed = null;
      return this.endPlacementStep(anchor, commit);
    }
    const drag = this.drag;
    if (drag === null) {
      return false;
    }
    this.drag = null;
    this.finishDrag(drag, commit);
    return true;
  }

  cancelGesture(): void {
    const drag = this.drag;
    this.drag = null;
    if (drag !== null) {
      this.restoreDrag(drag);
    }
    this.clearPlacement();
    this.host.requestRepaint();
  }

  /** The bars changed: every drawing's spec re-reads whatever it derives from them. */
  barsChanged(): void {
    const notify = this.spec.onBarsChanged;
    if (notify === undefined) {
      return;
    }
    for (const entry of this.drawings.entries()) {
      notify(this.host, entry.drawing.anchors(), entry.settings);
    }
  }

  /** The half-placed preview on the pane, and the anchor tags of the selected drawing on the price axis. */
  draw(target: ChartDrawTarget): void {
    if (target.layer.depth !== 'belowTradingOverlays') {
      return;
    }
    if (target.layer.surface === 'priceAxis') {
      this.drawAnchorTags(target);
      return;
    }
    if (target.layer.surface === 'pane') {
      this.drawPlacementPreview(target);
    }
  }

  /** Paints one committed drawing where the chart's stacking order puts it, with its handles when selected. */
  drawDrawing(target: ChartDrawingPaintTarget, drawingId: string): void {
    const entry = this.entryOf(drawingId);
    if (entry === undefined) {
      return;
    }
    entry.drawing.markSelected(entry.selected);
    // The paint reports the cue it draws again, so one that is no longer offered is forgotten here.
    entry.drawing.rememberCue(undefined);
    // A drawing the chart no longer selects keeps no part of the pointer that was resting on it.
    if (!entry.selected) {
      this.dropHoveredPartOf(entry.id);
    }
    const context = this.contextFor(entry, (box) => this.rememberTextCue(entry, box));
    this.spec.paint(target, context);
    if (entry.selected) {
      this.drawHandles(target.context, context);
    }
  }

  /** Every reason drops the drawings: the app re-imports the ones that outlive the instrument. */
  reset(): void {
    this.cancelGesture();
    this.hoveredPart = null;
    this.setHoveredDrawing(null);
    this.drawings.clear();
  }

  /**
   * Asks the app to edit the text block one step after the one `textKey` names, which walks the texts of a
   * drawing that holds several: nothing for an unknown, hidden or locked drawing, nor while the spec names
   * no such walk.
   */
  editNextText(drawingId: string, textKey: string, step: 1 | -1): void {
    const nextTextBlock = this.spec.nextTextBlock;
    if (nextTextBlock === undefined || this.host.drawingsLocked?.() === true) {
      return;
    }
    const entry = this.entryOf(drawingId);
    if (entry === undefined || !entry.visible || entry.locked) {
      return;
    }
    const block = nextTextBlock(this.contextFor(entry), textKey, step);
    if (block !== null) {
      this.requestTextBlockEdit(drawingId, block);
    }
  }

  dispose(): void {
    this.drag = null;
    this.textCue = null;
    this.hoveredPart = null;
    this.setHoveredDrawing(null);
    this.clearPlacement();
    this.drawings.clear();
  }

  /** The first press of a drawing: inside the pane the placement tool consumes it, anchored or not. */
  private beginPlacement(x: number, y: number): boolean {
    const anchor = this.pressAnchorAt(x, y);
    if (anchor !== null) {
      this.pressed = anchor;
      this.hover = anchor;
      this.pointerSpot = { x, y };
      this.pressSpot = { x, y };
      this.startStroke(anchor, x, y);
    }
    this.host.requestRepaint();
    return true;
  }

  /** The pointer moves while a drawing is placed: the rubber band and the preview's settings follow it. */
  private followPlacementPointer(x: number, y: number): boolean {
    this.hover = magnetAnchorFromPointer(this.host, x, y, this.spec.anchorKind, this.pointerTimeReach()) ?? this.hover;
    this.pointerSpot = { x, y };
    this.host.requestRepaint();
    return true;
  }

  /**
   * The anchor a press starts on, snapped by the magnet unless it opens a freehand stroke: a stroke follows the
   * pointer, so a snapped first anchor would jump away from the rest of it.
   */
  private pressAnchorAt(x: number, y: number): GeometricAnchor | null {
    const anchorAt = this.spec.freehandPlacement === undefined ? magnetAnchorFromPointer : anchorFromPointer;
    return anchorAt(this.host, x, y, this.spec.anchorKind, this.pointerTimeReach());
  }

  /**
   * The instants this tool's pointer may name: a freehand stroke follows the hand anywhere on the pane, so
   * it must not lose the part drawn before the loaded history, while every other tool names loaded bars alone.
   */
  private pointerTimeReach(): PointerTimeReach {
    return this.spec.freehandPlacement === undefined ? 'loadedBars' : 'beforeHistory';
  }

  /**
   * Opens the stroke a freehand press draws, with the pressed anchor as its first: a tool that places one
   * anchor per press opens none.
   */
  private startStroke(anchor: GeometricAnchor, x: number, y: number): void {
    const freehandPlacement = this.spec.freehandPlacement;
    if (freehandPlacement === undefined) {
      return;
    }
    const stroke = freehandPlacement();
    stroke.add({ x, y }, anchor);
    this.stroke = stroke;
  }

  /** A pointer travel under the button grows the freehand stroke once it stands far enough past the last anchor. */
  private growStroke(stroke: FreehandStroke, x: number, y: number): boolean {
    const anchor = anchorFromPointer(this.host, x, y, this.spec.anchorKind, this.pointerTimeReach());
    if (anchor !== null && stroke.add({ x, y }, anchor)) {
      this.host.requestRepaint();
    }
    return true;
  }

  /**
   * The release ends the freehand stroke: a released stroke of two anchors or more becomes a drawing, which
   * leaves the tool picked for the next stroke, and every other ending drops it.
   */
  private endStroke(stroke: FreehandStroke, outcome: ChartPointerUpOutcome): boolean {
    const anchors = stroke.anchors();
    this.clearPlacement();
    if (outcome !== 'released' || anchors.length < MIN_FREEHAND_ANCHORS) {
      this.host.requestRepaint();
      return true;
    }
    this.commitAnchors(this.completedAnchors(anchors));
    return true;
  }

  /** A release moves the placement on: it may be ignored, go on placing, or commit the drawing. */
  private endPlacementStep(anchor: GeometricAnchor, commit: boolean): boolean {
    if (!commit) {
      this.clearPlacement();
      this.host.requestRepaint();
      return true;
    }
    const placed = this.placedAnchorOf(anchor);
    const step = this.placementStepOf(placed);
    if (step.kind === 'ignored') {
      // The press changed nothing: the tip the preview already paints is the one still under the pointer.
      return true;
    }
    this.placement = [...step.anchors];
    if (step.kind === 'finished') {
      this.commitPlacement();
      return true;
    }
    this.hover = placed;
    this.host.requestRepaint();
    return true;
  }

  /**
   * What one release does to the placement: the spec's own rule where it names one, and otherwise one press
   * per anchor, committing the drawing as soon as `pointCount` of them are placed.
   */
  private placementStepOf(anchor: GeometricAnchor): PlacementStep {
    const placementPress = this.spec.placementPress;
    if (placementPress !== undefined) {
      return placementPress(this.host, { anchor, anchors: this.placement });
    }
    const anchors = [...this.placement, anchor];
    return anchors.length >= Math.max(1, this.spec.pointCount)
      ? { kind: 'finished', anchors }
      : { kind: 'placing', anchors };
  }

  /**
   * The anchor a press adds to the placement: the anchor the pointer names, turned by the spec's Shift hook
   * while Shift is held, given the anchors already placed.
   */
  private placedAnchorOf(anchor: GeometricAnchor): GeometricAnchor {
    const shiftPlacementAnchor = this.spec.shiftPlacementAnchor;
    if (shiftPlacementAnchor === undefined || !this.host.isShiftHeld()) {
      return anchor;
    }
    return shiftPlacementAnchor(anchor, this.placement, this.host) ?? anchor;
  }

  private commitPlacement(): void {
    const anchors = this.completedAnchors(this.placement);
    this.clearPlacement();
    this.commitAnchors(anchors);
  }

  /** The anchors the drawing is committed with: the pressed ones, once the chart has completed or refused them. */
  private completedAnchors(pressed: readonly GeometricAnchor[]): GeometricAnchor[] | null {
    const complete = this.spec.completeAnchors;
    if (complete === undefined) {
      return [...pressed];
    }
    return complete(this.host, pressed);
  }

  /**
   * One finished drawing: handed to the collection and reported to the app. A freehand placement leaves the
   * tool picked for the next stroke, and every other placement returns to the default tool.
   */
  private commitAnchors(anchors: readonly GeometricAnchor[] | null): void {
    if (anchors === null) {
      this.host.requestRepaint();
      return;
    }
    const drawingId = this.addDrawing(anchors);
    this.applySpotSettings(drawingId, anchors);
    if (this.spec.freehandPlacement === undefined) {
      this.host.returnToDefaultTool();
    }
    this.host.drawingPlaced(drawingId);
    this.openTextBlockEditorOf(drawingId);
    this.host.requestRepaint();
  }

  /** Gives a just-placed drawing the settings its spec puts at the spot of the placement's last press. */
  private applySpotSettings(drawingId: string, anchors: readonly GeometricAnchor[]): void {
    const settings = this.spotSettings(this.pressSpot, anchors);
    if (settings !== null) {
      this.drawings.setSettings(drawingId, settings);
    }
  }

  private addDrawing(anchors: readonly GeometricAnchor[]): string {
    const drawing = new PointDrawing(this.spec, this.host, anchors, this.drawingGrabAt);
    const drawingId = this.drawings.add(drawing, { settings: this.placedSettingsFor(anchors) });
    drawing.drawingId = drawingId;
    return drawingId;
  }

  /**
   * The settings a drawing with these anchors starts with: the rules' defaults, and what the spec works
   * out from the anchors. The preview and the commit both read them, so a drawing finished from a preview
   * paints exactly what the preview showed.
   */
  private placedSettingsFor(anchors: readonly GeometricAnchor[]): SettingValues {
    const placed = this.spec.placedSettings?.(this.host, anchors);
    return placed === undefined ? this.defaultSettings : { ...this.defaultSettings, ...placed };
  }

  /** Forgets the half-placed gesture: the anchors placed, the press in hand and the stroke being drawn. */
  private clearPlacement(): void {
    this.placement = [];
    this.stroke = null;
    this.pressed = null;
    this.hover = null;
    this.pointerSpot = null;
  }

  /** The anchors a preview paints: the stroke being drawn, or the ones clicked and the tip held to Shift's rule. */
  private previewAnchors(): readonly GeometricAnchor[] | null {
    const stroke = this.stroke;
    if (stroke !== null) {
      return stroke.anchors();
    }
    const tip = this.pressed ?? this.hover;
    const anchors = tip === null ? [...this.placement] : [...this.placement, this.placedAnchorOf(tip)];
    if (anchors.length === 0) {
      return null;
    }
    return anchors.slice(0, Math.max(1, this.spec.pointCount));
  }

  private drawPlacementPreview(target: ChartDrawTarget): void {
    if (!isDrawingOnPaintedPane(target, this.host.panes?.gesturePane())) {
      return;
    }
    const anchors = this.previewAnchors();
    if (anchors === null) {
      return;
    }
    this.spec.paint(target, {
      host: this.host,
      drawingId: null,
      anchors,
      settings: this.spotSettings(this.pointerSpot, anchors) ?? this.placedSettingsFor(anchors),
      selected: false,
      hovered: false,
      isPreview: true,
    });
  }

  /**
   * The settings that put a drawing's text block pivot on that spot, merged into the values a fresh drawing
   * starts with; null while the spec names no such settings or no spot is known at all.
   */
  private spotSettings(spot: PanePoint | null, anchors: readonly GeometricAnchor[]): SettingValues | null {
    const settingsAtSpot = this.spec.settingsAtSpot;
    if (settingsAtSpot === undefined || spot === null) {
      return null;
    }
    return { ...this.placedSettingsFor(anchors), ...settingsAtSpot(spot, anchors, this.host) };
  }

  private drawAnchorTags(target: ChartDrawTarget): void {
    const priceTagPrices = this.spec.priceTagPrices;
    if (priceTagPrices === undefined) {
      return;
    }
    const entry = this.drawings.entries().find((candidate) => candidate.selected && candidate.visible);
    if (entry === undefined || !isDrawingOnPaintedPane(target, this.host.panes?.paneOf(entry.id))) {
      return;
    }
    const prices = priceTagPrices(entry.drawing.anchors(), entry.settings, this.host);
    drawPriceAxisAnchorTags(target, prices, palette.selection, this.host.panes?.ownDigits());
  }

  private drawHandles(ctx: CanvasRenderingContext2D, context: GeometricDrawingContext): void {
    const selectionColor = palette.selection;
    for (const handle of this.spec.handlesFor?.(context) ?? []) {
      const hovered = handle.id === this.hoveredHandleId;
      if (handle.shape === 'circle') {
        drawHandleCircle(ctx, handle.x, handle.y, selectionColor, hovered);
      } else {
        drawHandleSquare(ctx, handle.x, handle.y, selectionColor, hovered);
      }
    }
  }

  /**
   * A press that edits an existing drawing: on the `+ Add text` cue it opens the app's editor where the drawing
   * paints the cue, on a handle — a painted one, or the grip the spec offers where no painted handle lies — it
   * drags that handle, on the drawing's text block it drags the drawing or opens its editor on a still click,
   * on one of the drawing's own text boxes it opens the app's editor without dragging, and anywhere else on
   * the drawing's body it moves the whole drawing. That is the order every press asks the drawing's parts in.
   */
  private beginEdit(x: number, y: number): boolean {
    const entry = this.selectedEditableEntry();
    if (entry === undefined) {
      return false;
    }
    // The cue is asked first, so a press on it opens the editor where the drawing paints the cue.
    const cue = this.textCueAt(entry, x, y);
    if (cue !== null) {
      this.requestCueTextEdit(entry, cue);
      return true;
    }
    // A painted handle under the press wins over any grip, text block or text box there, so a drawing's own
    // grip stays reachable; a grip, a handle the drawing paints no dot for, is asked next.
    const handle = this.grabAt(entry, x, y);
    if (handle !== null) {
      return this.startDrag(entry, handle, x, y, null);
    }
    const textBlock = this.textBlockUnderPress(entry, x, y);
    if (textBlock !== null) {
      return this.startDrag(entry, null, x, y, textBlock);
    }
    const textBox = this.textBoxAt(entry, x, y);
    if (textBox !== null) {
      this.requestPartTextEdit(entry, textBox);
      return true;
    }
    return entry.drawing.bodyContains(x, y) && this.startDrag(entry, null, x, y, null);
  }

  /** The `+ Add text` cue of that drawing the pointer at (x, y) rests on, as the drawing painted the cue. */
  private textCueAt(entry: ChartDrawingEntry<PointDrawing>, x: number, y: number): TextHitBox | null {
    const painted = this.textCue;
    if (painted === null || painted.drawingId !== entry.id) {
      return null;
    }
    return insideBox(painted.box, x, y) ? painted.box : null;
  }

  /**
   * The text block of that drawing the pointer at (x, y) rests on: the spec's own `textBlockAt` where it
   * names one, and otherwise its `textBlockOf` tested against the spot.
   */
  private textBlockUnderPress(entry: ChartDrawingEntry<PointDrawing>, x: number, y: number): GeometricTextBlock | null {
    const context = this.contextFor(entry);
    const textBlockAt = this.spec.textBlockAt;
    if (textBlockAt !== undefined) {
      return textBlockAt(x, y, context);
    }
    const block = this.spec.textBlockOf?.(context) ?? null;
    return block !== null && boxHolds(block.box, x, y) ? block : null;
  }

  /** The text box of that drawing the pointer is on, as the drawing's spec answers it. */
  private textBoxAt(entry: ChartDrawingEntry<PointDrawing>, x: number, y: number): GeometricTextBox | null {
    return this.spec.textBoxAt?.(x, y, this.contextFor(entry)) ?? null;
  }

  /** Whether that drawing offers its handles to a press: selected and visible, and neither it nor the host locked. */
  private offersHandles(entry: ChartDrawingEntry<PointDrawing>): boolean {
    return this.host.drawingsLocked?.() !== true && entry.selected && entry.visible && !entry.locked;
  }

  /**
   * The selected drawing while it accepts edits: none while the host locks every drawing, nor one that is
   * locked or hidden itself.
   */
  private selectedEditableEntry(): ChartDrawingEntry<PointDrawing> | undefined {
    return this.drawings.entries().find((entry) => this.offersHandles(entry));
  }

  /** The handle or grip a press at (x, y) grabs on that drawing, a painted handle winning over the spec's grip. */
  private grabAt(entry: ChartDrawingEntry<PointDrawing>, x: number, y: number): GeometricHandle | null {
    return this.handleAt(entry, x, y) ?? this.gripAt(entry, x, y);
  }

  private handleAt(entry: ChartDrawingEntry<PointDrawing>, x: number, y: number): GeometricHandle | null {
    const handles = this.spec.handlesFor?.(this.contextFor(entry)) ?? [];
    return handles.find((handle) => Math.hypot(handle.x - x, handle.y - y) <= HANDLE_HIT_RADIUS_PX) ?? null;
  }

  /** The grip of that drawing the pointer at (x, y) grabs, asked once no painted handle lies under it. */
  private gripAt(entry: ChartDrawingEntry<PointDrawing>, x: number, y: number): GeometricHandle | null {
    return this.spec.gripAt?.(x, y, this.contextFor(entry)) ?? null;
  }

  /** The handle the pointer rests on, so the next paint can halo it; a handle-less tool never has one. */
  private hoveredHandleIdAt(x: number, y: number): string | null {
    const entry = this.selectedEditableEntry();
    if (entry === undefined) {
      return null;
    }
    const handle = this.handleAt(entry, x, y);
    return handle === null ? null : handle.id;
  }

  private trackHoveredHandle(x: number, y: number): void {
    const handleId = this.spec.handlesFor === undefined ? null : this.hoveredHandleIdAt(x, y);
    if (handleId === this.hoveredHandleId) {
      return;
    }
    this.hoveredHandleId = handleId;
    this.host.requestRepaint();
  }

  /**
   * Keeps the drawing under the pointer and the part of the selected drawing it rests on in step with it; only
   * a spec that tracks the hover has its drawings walked.
   */
  private trackHover(x: number, y: number): void {
    const drawing = this.spec.tracksHover === true ? this.drawingAt(x, y) : undefined;
    this.setHover(drawing?.id ?? null, this.hoveredPartUnderPointer(x, y));
  }

  /** Sets what the pointer rests on, repainting the pane once when the drawing or the part changed. */
  private setHover(drawingId: string | null, part: HoveredPart | null): void {
    if (drawingId === this.hoveredDrawingId && sameHoveredPart(part, this.hoveredPart)) {
      return;
    }
    this.setHoveredDrawing(drawingId);
    this.hoveredPart = part;
    this.host.requestRepaint();
  }

  /** The topmost visible drawing that catches a press at the pane point. */
  private drawingAt(x: number, y: number): ChartDrawingEntry<PointDrawing> | undefined {
    const entries = this.drawings.entries();
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const entry = entries[index];
      if (entry !== undefined && entry.visible && entry.drawing.contains(x, y)) {
        return entry;
      }
    }
    return undefined;
  }

  /**
   * The part the pointer at (x, y) rests on now: none off the selected editable drawing, nor on a spec
   * without parts.
   */
  private hoveredPartUnderPointer(x: number, y: number): HoveredPart | null {
    const entry = this.selectedEditableEntry();
    if (entry === undefined) {
      return null;
    }
    const part = this.spec.hoverPartAt?.(x, y, this.contextFor(entry)) ?? null;
    return part === null ? null : { drawingId: entry.id, part };
  }

  /** Forgets the part of that drawing the pointer rested on: a drawing the chart does not select has none. */
  private dropHoveredPartOf(drawingId: string): void {
    if (this.hoveredPart?.drawingId === drawingId) {
      this.hoveredPart = null;
    }
  }

  /** Points the hover at that drawing, telling the one it left and the one it rests on now which they are. */
  private setHoveredDrawing(drawingId: string | null): void {
    if (this.hoveredDrawingId !== null) {
      this.entryOf(this.hoveredDrawingId)?.drawing.markHovered(false);
    }
    this.hoveredDrawingId = drawingId;
    if (drawingId !== null) {
      this.entryOf(drawingId)?.drawing.markHovered(true);
    }
  }

  private startDrag(
    entry: ChartDrawingEntry<PointDrawing>,
    handle: GeometricHandle | null,
    x: number,
    y: number,
    textBlock: GeometricTextBlock | null,
  ): boolean {
    const target = anchorFromPointer(this.host, x, y, this.spec.anchorKind, this.pointerTimeReach());
    if (target === null) {
      return false;
    }
    this.drag = {
      drawingId: entry.id,
      startAnchors: entry.drawing.anchors(),
      startPointer: target,
      startSettings: { ...entry.settings },
      press: { x, y },
      startPivot: this.pressPivotOf(entry, handle),
      handle,
      movedAnchorIndices: handle === null ? this.bodyDragIndicesAt(entry, x, y) : null,
      textBlock,
      changed: false,
    };
    return true;
  }

  /** The anchors a body drag moves for the spot its press lands on, or null while the spec moves every one. */
  private bodyDragIndicesAt(entry: ChartDrawingEntry<PointDrawing>, x: number, y: number): readonly number[] | null {
    const bodyDragAnchors = this.spec.bodyDragAnchors;
    if (bodyDragAnchors === undefined) {
      return null;
    }
    return bodyDragAnchors(x, y, this.contextFor(entry));
  }

  /**
   * The text block pivot a body drag's spot travels from, which a handle drag has no use for and a spec
   * without `settingsAtSpot` never reads: null while there is none.
   */
  private pressPivotOf(entry: ChartDrawingEntry<PointDrawing>, handle: GeometricHandle | null): PanePoint | null {
    if (handle !== null || this.spec.settingsAtSpot === undefined) {
      return null;
    }
    return this.spec.textBlockOf?.(this.contextFor(entry))?.pivot ?? null;
  }

  /**
   * A grip sets its anchors and settings at once, a settings handle sets its settings from the pointer, a
   * body drag moves the anchors the spec names for the spot it started on by the same travel, and a handle
   * drag asks the handle where its anchor goes. A press on a text block moves nothing until it travels past
   * the click threshold.
   */
  private moveDrag(x: number, y: number): boolean {
    const drag = this.drag;
    if (drag === null) {
      return false;
    }
    const handle = drag.handle;
    if (handle?.resizeDrag !== undefined) {
      this.resizeThroughGrip(drag, handle.resizeDrag({ x, y }));
      return true;
    }
    if (handle?.settingsDrag !== undefined) {
      const merged = { ...drag.startSettings, ...handle.settingsDrag({ x, y }) };
      this.drawings.setSettings(drag.drawingId, merged);
      drag.changed = true;
      return true;
    }
    if (drag.textBlock !== null) {
      if (distanceBetween(drag.press, { x, y }) <= TEXT_BLOCK_CLICK_TRAVEL_PX) {
        return true;
      }
      drag.textBlock = null;
    }
    const target =
      handle === null
        ? anchorFromPointer(this.host, x, y, this.spec.anchorKind, this.pointerTimeReach())
        : magnetAnchorFromPointer(this.host, x, y, this.spec.anchorKind, this.pointerTimeReach());
    if (target === null) {
      return false;
    }
    const anchors =
      handle === null ? this.bodyDragAnchorsOf(drag, target) : this.handleDragAnchors(drag, handle, target);
    const precision = storagePrecisionOf(this.host, drag.drawingId);
    const moved = this.drawings.setPoints(drag.drawingId, pointsOf(anchors, this.spec.anchorKind, precision));
    const settings = this.dragSettingsAt(drag, handle, { x, y }, anchors);
    const retuned = settings !== null && this.drawings.setSettings(drag.drawingId, settings);
    // A drag that retuned the drawing's setting while its anchors stayed put is a change all the same.
    if (!moved && !retuned) {
      return false;
    }
    drag.changed = true;
    return true;
  }

  /** Sets both the anchors and the settings a grip's drag names, the settings merged into the drag's own. */
  private resizeThroughGrip(drag: DrawingDrag, resized: GeometricGripResize): void {
    const precision = storagePrecisionOf(this.host, drag.drawingId);
    this.drawings.setPoints(drag.drawingId, pointsOf(resized.anchors, this.spec.anchorKind, precision));
    this.drawings.setSettings(drag.drawingId, { ...drag.startSettings, ...resized.settings });
    drag.changed = true;
  }

  /**
   * The anchors a body drag holds: the anchors the spec names for the spot the press landed on, travelled by
   * the pointer since the press, with the rest left where the press found them; every anchor while the spec
   * names none.
   */
  private bodyDragAnchorsOf(drag: DrawingDrag, target: GeometricAnchor): readonly GeometricAnchor[] {
    const travelled = bodyDragAnchors(drag, target, this.host.barSeries, this.spec.anchorKind, this.spec.moveBody);
    const moved = drag.movedAnchorIndices;
    if (moved === null) {
      return travelled;
    }
    return drag.startAnchors.map((anchor, index) => (moved.includes(index) ? travelled[index] : anchor));
  }

  /**
   * The settings a drag sets beside the anchors it moves, merged into the ones it began with: the pivot the
   * drawing's text block stood on at the press travelled by the pointer for a body drag, and the pointer
   * itself for a handle drag. Null while the spec names no such settings, or a body drag holds no pivot.
   */
  private dragSettingsAt(
    drag: DrawingDrag,
    handle: GeometricHandle | null,
    pointer: PanePoint,
    anchors: readonly GeometricAnchor[],
  ): SettingValues | null {
    const settingsAtSpot = this.spec.settingsAtSpot;
    if (settingsAtSpot === undefined) {
      return null;
    }
    const spot = handle === null ? this.bodyDragSpot(drag, pointer) : pointer;
    if (spot === null) {
      return null;
    }
    return { ...drag.startSettings, ...settingsAtSpot(spot, anchors, this.host) };
  }

  /** The spot a body drag sets settings at: the pivot the press found, travelled by the pointer since. */
  private bodyDragSpot(drag: DrawingDrag, pointer: PanePoint): PanePoint | null {
    const pivot = drag.startPivot;
    if (pivot === null) {
      return null;
    }
    return { x: pivot.x + pointer.x - drag.press.x, y: pivot.y + pointer.y - drag.press.y };
  }

  /**
   * The anchors a handle drag holds: the handle's own drag, given the pointer's anchor turned by the handle's
   * Shift hook while Shift is held, so only what that handle drives moves.
   */
  private handleDragAnchors(
    drag: DrawingDrag,
    handle: GeometricHandle,
    pointer: GeometricAnchor,
  ): readonly GeometricAnchor[] {
    const target = this.shiftDragTargetOf(handle, pointer, drag.startAnchors);
    return handle.onDrag(drag.startAnchors, target, this.host.barSeries);
  }

  /** The anchor a handle drag uses: the pointer's own, turned by the handle's Shift hook while Shift is held. */
  private shiftDragTargetOf(
    handle: GeometricHandle,
    pointer: GeometricAnchor,
    startAnchors: readonly GeometricAnchor[],
  ): GeometricAnchor {
    const shiftDragTarget = handle.shiftDragTarget;
    if (shiftDragTarget === undefined || !this.host.isShiftHeld()) {
      return pointer;
    }
    return shiftDragTarget(pointer, startAnchors, this.host) ?? pointer;
  }

  private finishDrag(drag: DrawingDrag, commit: boolean): void {
    if (!commit) {
      this.restoreDrag(drag);
      return;
    }
    if (drag.changed) {
      this.host.drawingsChanged();
      return;
    }
    if (drag.textBlock !== null) {
      this.requestTextBlockEdit(drag.drawingId, drag.textBlock);
    }
  }

  /** A cancelled drag puts the drawing back where the press found it and reports nothing. */
  private restoreDrag(drag: DrawingDrag): void {
    if (!drag.changed) {
      return;
    }
    const handle = drag.handle;
    const resized = handle?.resizeDrag !== undefined;
    const settingsOnly = !resized && handle?.settingsDrag !== undefined;
    if (resized || settingsOnly || this.spec.settingsAtSpot !== undefined) {
      this.drawings.setSettings(drag.drawingId, drag.startSettings);
    }
    if (settingsOnly) {
      return;
    }
    const precision = storagePrecisionOf(this.host, drag.drawingId);
    this.drawings.setPoints(drag.drawingId, pointsOf(drag.startAnchors, this.spec.anchorKind, precision));
  }

  /** Opens the app's editor on the text block a drawing that reports one was just placed with. */
  private openTextBlockEditorOf(drawingId: string): void {
    if (this.spec.textBlockOf === undefined) {
      return;
    }
    const entry = this.entryOf(drawingId);
    if (entry === undefined) {
      return;
    }
    const block = this.spec.textBlockOf(this.contextFor(entry));
    if (block !== null) {
      this.requestTextBlockEdit(drawingId, block);
    }
  }

  /** Asks the app to edit one text block at its pivot, with the look the drawing paints it in. */
  private requestTextBlockEdit(drawingId: string, block: GeometricTextBlock): void {
    this.host.requestTextEdit?.({
      toolId: this.spec.toolId,
      drawingId,
      x: block.pivot.x,
      y: block.pivot.y,
      currentText: block.text,
      ...(block.textKey === undefined ? {} : { textKey: block.textKey }),
      ...(block.angle === undefined ? {} : { angle: block.angle }),
      origin: block.origin,
      look: block.look,
    });
  }

  /** Asks the app to edit the drawing's own text, the one the tool's text input holds, at the cue's box. */
  private requestCueTextEdit(entry: ChartDrawingEntry<PointDrawing>, cue: TextHitBox): void {
    this.host.requestTextEdit?.({
      ...this.textEditAt(entry, cue),
      currentText: readText(entry.settings),
    });
  }

  /**
   * Asks the app to edit one text of the drawing at its own box: the edit writes the setting that text lives
   * under and types one line, on the text the drawing holds there now.
   */
  private requestPartTextEdit(entry: ChartDrawingEntry<PointDrawing>, textBox: GeometricTextBox): void {
    this.host.requestTextEdit?.({
      ...this.textEditAt(entry, textBox),
      currentText: textBox.currentText,
      textKey: textBox.textKey,
      singleLine: true,
    });
  }

  /** Which text of which drawing an edit opens on, and where the editor stands: the box's centre and its paint. */
  private textEditAt(
    entry: ChartDrawingEntry<PointDrawing>,
    box: TextHitBox,
  ): Omit<ChartDrawingTextEditRequest, 'currentText'> {
    return {
      toolId: this.spec.toolId,
      drawingId: entry.id,
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
      angle: box.angle,
      fontSize: box.fontSize,
    };
  }

  /** Keeps the cue of the drawing that painted it, and forgets one that painted the cue no more. */
  private rememberTextCue(entry: ChartDrawingEntry<PointDrawing>, box: TextHitBox | undefined): void {
    entry.drawing.rememberCue(box);
    if (box !== undefined) {
      this.textCue = { drawingId: entry.id, box };
      return;
    }
    if (this.textCue?.drawingId === entry.id) {
      this.textCue = null;
    }
  }

  private contextFor(
    entry: ChartDrawingEntry<PointDrawing>,
    setTextHitBox?: GeometricDrawingContext['setTextHitBox'],
  ): GeometricDrawingContext {
    return {
      host: this.host,
      drawingId: entry.id,
      anchors: entry.drawing.anchors(),
      settings: entry.settings,
      selected: entry.selected,
      hovered: entry.id === this.hoveredDrawingId,
      isPreview: false,
      editingText: this.host.isEditingText?.(this.spec.toolId, entry.id) === true,
      isEditingTextKey: this.isEditingTextKeyOf(entry.id),
      hoveredPart: this.hoveredPartOf(entry),
      setTextHitBox,
    };
  }

  /** Whether the app's editor holds the one text of that drawing the key names right now. */
  private isEditingTextKeyOf(drawingId: string): (textKey: string) => boolean {
    return (textKey) => this.host.isEditingText?.(this.spec.toolId, drawingId, textKey) === true;
  }

  /** The part of that drawing the pointer rests on, which its paint highlights; none while it rests elsewhere. */
  private hoveredPartOf(entry: ChartDrawingEntry<PointDrawing>): string | undefined {
    const hovered = this.hoveredPart;
    return hovered !== null && hovered.drawingId === entry.id ? hovered.part : undefined;
  }

  private entryOf(drawingId: string): ChartDrawingEntry<PointDrawing> | undefined {
    return this.drawings.entries().find((entry) => entry.id === drawingId);
  }

  /** The entry that holds that drawing, or undefined while the collection holds none. */
  private entryOfDrawing(drawing: PointDrawing): ChartDrawingEntry<PointDrawing> | undefined {
    return this.drawings.entries().find((entry) => entry.drawing === drawing);
  }
}

/** The anchors of the whole drawing moved by the pointer's travel since the press, then the spec's own rule. */
function bodyDragAnchors(
  drag: DrawingDrag,
  target: GeometricAnchor,
  barSeries: TimeModel,
  kind: ChartDrawingAnchor,
  moveBody?: GeometricToolSpec['moveBody'],
): GeometricAnchor[] {
  const translatedAnchors = translateAnchors(
    drag.startAnchors,
    kind,
    slotOf(target, barSeries) - slotOf(drag.startPointer, barSeries),
    priceOf(target) - priceOf(drag.startPointer),
    barSeries,
  );
  return moveBody === undefined ? translatedAnchors : moveBody(drag.startAnchors, translatedAnchors);
}

/** The pane CSS px distance between two pane points. */
function distanceBetween(a: PanePoint, b: PanePoint): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** The fractional bar slot an anchor's time sits on; 0 while it holds no time or no bars are loaded. */
function slotOf(anchor: GeometricAnchor, barSeries: TimeModel): number {
  return 'timeMs' in anchor ? slotOrZeroOf(barSeries, anchor.timeMs) : 0;
}

/** The price an anchor holds; 0 while it holds none, which leaves a time-only drawing's prices alone. */
function priceOf(anchor: GeometricAnchor): number {
  return 'price' in anchor ? anchor.price : 0;
}

/** The anchors as the stored points of one anchor kind, prices rounded to the chart's own precision. */
function pointsOf(
  anchors: readonly GeometricAnchor[],
  kind: ChartDrawingAnchor,
  pricePrecision?: number,
): ChartDrawingPoint[] {
  return anchors.map((anchor) => toDrawingPoint(anchor, kind, pricePrecision));
}

/** The decimals a drawing's prices are stored at: the price pane's, none on an indicator pane. */
function storagePrecisionOf(host: ChartToolHost, drawingId: string | null): number | undefined {
  const panes = host.panes;
  if (panes === undefined) {
    return host.barSeries.pricePrecision;
  }
  const paneId = drawingId === null ? panes.gesturePane() : panes.paneOf(drawingId);
  return paneId === PRICE_PANE ? host.barSeries.pricePrecision : undefined;
}

/** Whether a drawing on `paneId` sits on the pane this target paints: no pane id names the price pane. */
export function isDrawingOnPaintedPane(target: ChartDrawTarget, paneId: string | null | undefined): boolean {
  return (paneId ?? PRICE_PANE) === (target.paneId ?? PRICE_PANE);
}

/** The drawing's text, which its settings store under the text input's own id. */
function readText(settings: SettingValues): string {
  const text = settings[TEXT_SETTING_KEY];
  return typeof text === 'string' ? text : '';
}

/**
 * Whether the pane point lies in the box, which is how a press on the `+ Add text` cue is recognised. A box
 * painted at an angle is tested in its own frame: the point is turned back by the box's angle around the
 * box's centre, so a press on a turned cue is matched where the cue actually is.
 */
function insideBox(box: TextHitBox, x: number, y: number): boolean {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const angle = -(box.angle ?? 0);
  const localX = (x - cx) * Math.cos(angle) - (y - cy) * Math.sin(angle);
  const localY = (x - cx) * Math.sin(angle) + (y - cy) * Math.cos(angle);
  return Math.abs(localX) <= box.width / 2 && Math.abs(localY) <= box.height / 2;
}

/** Whether both name the same part of the same drawing, both possibly none at all. */
function sameHoveredPart(a: HoveredPart | null, b: HoveredPart | null): boolean {
  return a?.drawingId === b?.drawingId && a?.part === b?.part;
}

/**
 * The first segment A–B of a drawing that needs more anchors before it names any line, in one style: while
 * only two anchors are placed, this segment is the whole preview and it shows the direction the finished
 * drawing will take. Shared by the tools whose third anchor only shapes the rest, so the preview of a
 * half-placed channel and a half-placed pitchfork are the same rule.
 */
export function paintTwoAnchorPreview(
  target: ChartDrawingPaintTarget,
  context: GeometricDrawingContext,
  style: LineDrawStyle,
): void {
  if (!context.isPreview || context.anchors.length < 2) {
    return;
  }
  const aAnchor = timePriceOf(context.anchors[0]);
  const bAnchor = timePriceOf(context.anchors[1]);
  if (aAnchor === undefined || bAnchor === undefined) {
    return;
  }
  const { geometry } = context.host;
  drawStyledSegment(
    target.context,
    geometry.timeToX(aAnchor.timeMs),
    geometry.priceToY(aAnchor.price),
    geometry.timeToX(bAnchor.timeMs),
    geometry.priceToY(bAnchor.price),
    style,
  );
}

/**
 * The tool class of one geometric drawing, bound to its spec: the engine builds it once per chart with
 * the host and nothing else, so a factory hands every chart the same class.
 */
export function pointDrawingToolOf(spec: GeometricToolSpec): new (host: ChartToolHost) => PointDrawingTool {
  return class extends PointDrawingTool {
    constructor(host: ChartToolHost) {
      super(host, spec);
    }
  };
}

/** The handle that drags the anchor at `index`, leaving the drawing's other anchors where they are. */
export function anchorDragHandle(
  id: string,
  index: number,
  at: { readonly x: number; readonly y: number },
  shape: GeometricHandle['shape'] = 'circle',
): GeometricHandle {
  return {
    id,
    x: at.x,
    y: at.y,
    shape,
    onDrag: (startAnchors, target) => startAnchors.map((anchor, position) => (position === index ? target : anchor)),
  };
}

/** One handle at a pane point: its id, dot shape and the drag that moves what it stands for. */
export function handleOf(
  id: string,
  at: { readonly x: number; readonly y: number },
  shape: GeometricHandle['shape'],
  onDrag: GeometricHandle['onDrag'],
): GeometricHandle {
  return { id, x: at.x, y: at.y, shape, onDrag };
}
