import type { BrokerSymbol, QuoteSnapshot } from '../../../../shared/bridge/types';
import type { MarketDataPort } from '../../../bridge/marketDataPort';
import type { TimeModel } from '../bars/timeModel';
import type { RenderViewport } from '../surface/overlayRenderer';
import type { ChartSizedLineAppearance } from '../surface/chartAppearance';
import type { SettingInputDefinition } from '../settings/settingInputs';
import type { SettingStyleDefinition } from '../settings/settingStyles';
import type { DrawingPaneId } from '../drawings/drawingPaneStore';
import type { ChartDrawingPointRule, ChartDrawingRules, ChartToolDrawings } from '../drawings/toolDrawings';
import type { ChartZoomFrame } from '../viewport/chartZoom';
import type { DrawingMagnet } from './drawingMagnet';

/** The viewport geometry a tool hit-tests against, in pane CSS pixels. */
export interface ChartToolGeometry {
  viewport(): RenderViewport;
  timeToX(timeMs: number): number;
  /**
   * Pane y of a price, NaN while the price is off the scale. Display-only: a number from
   * here positions pixels and must never become an order input.
   */
  priceToY(price: number): number;
  /**
   * Price under a pane y, NaN while the scale has no range. Display-only: a number from
   * here is a chart coordinate and must never become an order input.
   */
  yToPrice(y: number): number;
  /** Whole logical slot under a pane x: a bar index, or past the newest bar a future slot. */
  slotAt(x: number): number | null;
  /**
   * Fractional logical slot under a pane x: the continuous inverse of `timeToX`, for placing an anchor
   * between two bars instead of on the nearer one. Null while the chart cannot place the x. Display-only:
   * a slot from here is a chart coordinate and must never become an order input.
   */
  fractionalSlotAt?(x: number): number | null;
}

/**
 * Where in the paint stack a tool's `draw` is called: which canvas, and at which
 * z-position on it. The engine calls every tool's `draw` once per layer pass, in
 * registry order; a tool returns early for the layers it does not use.
 *
 * `surface`:
 * - `pane`: the plot area. Coordinates are pane CSS px.
 * - `timeAxis`: the time-axis canvas, as is, in its own CSS px.
 * - `priceAxis`: the price-axis canvas. At `belowTradingOverlays` the context is shifted
 *   so pane x coordinates still apply (anything left of the axis is off canvas); at
 *   `aboveTradingOverlays` it is the canvas as is, in its own CSS px.
 * - `otherPane`: a pane below the price pane, on its own canvas. The viewport's `chartRect` is
 *   that pane's own box: its `height` is the pane's media height, while the x coordinates are
 *   the price pane's, which every pane shares, so a vertical line lands on the same x in all.
 *
 * `depth`:
 * - `belowTradingOverlays`: under the position/order/staged zones and labels (and, on
 *   the price axis, under the axis tags).
 * - `aboveTradingOverlays`: above every trading overlay, under the pointer readout labels.
 *
 * The layers that exist are `pane`, `otherPane`, `priceAxis` and `timeAxis` at `belowTradingOverlays`,
 * and `pane`, `otherPane`, `timeAxis` and `priceAxis` at `aboveTradingOverlays`. `otherPane` exists at
 * both depths, once per pane below the price pane: at `belowTradingOverlays` for the chart-wide
 * drawings, and at `aboveTradingOverlays` for the pointer overlays such as the crosshair, which paint
 * above that pane's series and above its own below-trading-overlays tools. The `aboveTradingOverlays`
 * surfaces are painted only while the pointer is over the pane, so a line can follow the pointer
 * across the axes (separate canvases). The `timeAxis` pass at
 * `belowTradingOverlays` is painted on every repaint instead, pointer over the pane or not, so a
 * vertical line or a crossline keeps its time label on the axis as a price tag stays on the price axis.
 *
 * A drawing does not choose a layer: the engine calls `drawDrawing` in the chart's
 * stacking order, so the drawings of every tool interleave, some under the series and
 * some over it.
 */
export interface ChartDrawLayer {
  readonly surface: 'pane' | 'otherPane' | 'timeAxis' | 'priceAxis';
  readonly depth: 'belowTradingOverlays' | 'aboveTradingOverlays';
}

/**
 * The canvas in device pixels, for crisp one-pixel lines. A canvas has one transform at
 * a time, so the bitmap context is only valid inside `withContext`: the callback gets the
 * same canvas with an identity transform, and the transform is restored afterwards.
 * The bitmap space is the raw canvas: the shift `priceAxis` applies at
 * `belowTradingOverlays` does not carry over.
 */
export interface ChartBitmapSpace {
  readonly horizontalPixelRatio: number;
  readonly verticalPixelRatio: number;
  /** The canvas size in device pixels. */
  readonly width: number;
  readonly height: number;
  withContext(paint: (context: CanvasRenderingContext2D) => void): void;
}

/**
 * The look of a drawing's text as the drawing paints it, with which the app's editor shows that text alone
 * over the drawing and the drawing follows every key. A text given neither a wrap width nor a max width
 * breaks only at its line breaks.
 */
export interface ChartDrawingTextLook {
  readonly fontSize: number;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly color: string;
  readonly paddingX: number;
  readonly paddingY: number;
  readonly align: 'left' | 'center' | 'right';
  /** The width the text alone wraps at, padding excluded; omitted breaks only at its line breaks. */
  readonly wrapWidth?: number;
  /**
   * The width the text alone wraps at, padding excluded, its box as wide as its longest line instead of
   * that width; a look names a wrap width or a max width, never both.
   */
  readonly maxWidth?: number;
  /** The text shown while the drawing's own text is empty. */
  readonly placeholder: string;
}

/** What the app needs to open an inline editor on one drawing's text, in pane CSS px. */
export interface ChartDrawingTextEditRequest {
  readonly toolId: string;
  readonly drawingId: string;
  readonly x: number;
  readonly y: number;
  readonly currentText: string;
  /**
   * The settings key the edit writes: a drawing that holds several texts names the one being edited, and the
   * tool's own text input is written while it is omitted.
   */
  readonly textKey?: string;
  /** The edit takes one line only: Enter saves it and no line break pasted into it is kept. */
  readonly singleLine?: true;
  /** The rotation the drawing's text is painted at, in radians; omitted when it is painted upright. */
  readonly angle?: number;
  /** The size the drawing's text is painted at, in pane CSS px; omitted leaves the editor its own size. */
  readonly fontSize?: number;
  /**
   * The fraction of the editor's own width and height that stays on (x, y), so the editor stays on the
   * pane point the drawing anchors it to; omitted keeps the editor's centre on (x, y).
   */
  readonly origin?: { readonly x: number; readonly y: number };
  /**
   * The look of the text as the drawing paints it, which the editor shows the text alone over the drawing
   * with; omitted leaves the editor its own look.
   */
  readonly look?: ChartDrawingTextLook;
}

/**
 * What a tool's `draw` receives for one layer pass. The tool set wraps every call in
 * `save()`/`restore()`, so styles, dashes, clips and transforms a tool sets never reach
 * the next tool.
 */
export interface ChartDrawTarget {
  /** The canvas in media space: CSS pixels, already scaled to the device pixel ratio. */
  readonly context: CanvasRenderingContext2D;
  readonly viewport: RenderViewport;
  readonly layer: ChartDrawLayer;
  readonly bitmap: ChartBitmapSpace;
  /**
   * The indicator whose own pane is being painted, absent on the price pane, on the price pane's axes and on
   * the edge between two panes: only a pass over one indicator's own plot names it.
   */
  readonly paneId?: string;
}

/**
 * What one committed drawing is painted with. The engine walks the chart's single stacking order and
 * hands the drawing no layer to choose from: only the pane exists here, in pane CSS px.
 */
export type ChartDrawingPaintTarget = Omit<ChartDrawTarget, 'layer'>;

/**
 * A tool on the chart pane. The chart controller owns which tool is active and
 * routes every pointer event through this contract: the active tool first (with
 * purpose `startNewDrawing`), then every tool in turn so an
 * existing drawing can be edited with no tool active.
 *
 * Every member is optional; a tool implements what it uses. The tool set treats a
 * missing member as a no-op: a missing `pointerDown`/`pointerMove`/`pointerUp`
 * means the event was not consumed, a missing `hasGesture` or `holdsResult` means
 * false, a missing `drawings` means the tool places no drawings, a missing
 * `drawDrawing` means its drawings paint nothing, and every other missing member is
 * skipped.
 *
 * Each pointer method returns whether the tool consumed the event; a consumed
 * press makes the caller capture the pointer and keep the library from panning.
 */
export interface ChartTool {
  /** A press, drag or half-placed drawing is in progress. */
  hasGesture?(): boolean;
  /**
   * A finished gesture's result stays painted while no gesture runs, so its own pane keeps painting what the
   * gesture drew. Omitted keeps the pane painting only while a gesture runs.
   */
  holdsResult?(): boolean;
  /** The tool just became the active one. */
  activate?(): void;
  /** The tool stopped being the active one (another was picked, or the default tool was restored). */
  deactivate?(): void;
  /**
   * A press on the chart begins. Told to every tool before anything takes the press, so a tool can drop the
   * finished result it still holds or whatever an earlier press left behind.
   */
  pressStarting?(): void;
  /**
   * `startNewDrawing`: the tool is the active one and may begin a new drawing.
   * `editExistingDrawing`: offered to every other tool so a committed drawing stays
   * editable (e.g. dragging a boundary) while a different tool is active.
   */
  pointerDown?(x: number, y: number, purpose: ChartPointerDownPurpose): boolean;
  pointerMove?(x: number, y: number): boolean;
  /**
   * The press ended. `released`: the pointer was lifted, so a gesture in progress
   * commits. `cancelled`: the system or the app interrupted the press (pointer
   * cancel, a tool switch, Escape), so the gesture is dropped and nothing commits.
   */
  pointerUp?(outcome: ChartPointerUpOutcome): boolean;
  /**
   * The pointer moved over the chart pane (pane CSS px). Sent to the ACTIVE tool only,
   * for every move, whether or not another tool consumes it through `pointerMove`.
   * A tool that becomes active while the pointer already rests in the pane is told straight away.
   */
  pointerHover?(x: number, y: number): void;
  /** The pointer left the pane (or moved onto an axis); also sent when the tool stops being active. */
  pointerLeave?(): void;
  /** Drops an in-progress gesture and restores the committed drawing. */
  cancelGesture?(): void;
  /**
   * Everything this tool's drawings share: the paint order, the selection, the lock, visibility and
   * settings of each drawing and its stored records. Omitted by a tool that places no drawings.
   */
  readonly drawings?: ChartToolDrawings;
  /** Paints the tool's content for one layer pass (see `ChartDrawLayer`, `ChartDrawTarget`). */
  draw?(target: ChartDrawTarget): void;
  /**
   * Paints ONE committed visible drawing on the pane, in pane CSS px. The engine calls it in the
   * chart's stacking order, so a drawing paints where the order puts it: under the price bars or over
   * them. A tool never paints a preview here; those stay in `draw`.
   */
  drawDrawing?(target: ChartDrawingPaintTarget, drawingId: string): void;
  /**
   * Asks the app to edit the text block one step after the one `textKey` names: 1 for the next block of the
   * drawing, -1 for the previous one. Nothing for an unknown, hidden or locked drawing, nor on a tool whose
   * drawing holds no such walk.
   */
  editNextText?(drawingId: string, textKey: string, step: 1 | -1): void;
  /** The bar series changed: a live bar update, a new bar or a replaced history. */
  barsChanged?(): void;
  /**
   * Drops state tied to the instrument, session or connection that went away. Every reason
   * removes the tool's drawings from the chart, because the app re-imports the saved ones;
   * `symbol` also stops any backend work behind them.
   */
  reset?(reason: ChartToolResetReason): void;
  dispose?(): void;
  /** Development builds only: a read-only view of the tool's state for the e2e suite. */
  testApi?(): unknown;
}

/**
 * What a tool may ask about the panes its drawings live on. A pane that is not on the chart answers no height
 * and no scale, so a tool never places or paints a drawing of a removed indicator at the price pane's values.
 */
export interface ChartToolPanes {
  /** The pane that drawing sits on: the price pane unless an indicator's own pane took it. */
  paneOf(drawingId: string): DrawingPaneId;
  /** The pane the gesture in progress runs on: the one the press landed on. */
  gesturePane(): DrawingPaneId;
  /**
   * The decimals the values of the indicator pane this call runs on read with; undefined on the price pane,
   * whose precision the chart's own price scale sets.
   */
  ownDigits(): number | undefined;
}

/** Why a press is offered to a tool. */
export type ChartPointerDownPurpose = 'startNewDrawing' | 'editExistingDrawing';

/** The account money a tool displays: the account's currency and the digits its money is written with. */
export interface ChartToolAccountMoney {
  currency: string;
  currencyDigits: number | undefined;
}

/** How a press ended. */
export type ChartPointerUpOutcome = 'released' | 'cancelled';

/**
 * Everything a tool may reach on the chart: the bars, the geometry and a repaint,
 * plus the shown symbol's market readings on `currentMarket`. Market data comes
 * only through the read-only `marketDataPort`: a tool has no access to Tauri
 * `invoke`/`listen`, so it cannot reach execution commands.
 */
export interface ChartToolHost {
  barSeries: TimeModel;
  geometry: ChartToolGeometry;
  requestRepaint: () => void;
  /** The colour, dash and thickness the chart's settings draw the pointer's crosshair lines in. */
  crosshairStyle(): ChartSizedLineAppearance;
  /** The tool finished placing its drawing; the controller makes the default tool active again. */
  returnToDefaultTool: () => void;
  /**
   * Makes the default tool active again, whatever the stay-in-drawing switch says: a tool whose result needs
   * no further press returns the chart to the pointer. Omitted by a host whose chart has no stay-in-drawing
   * switch.
   */
  returnToPointer?: () => void;
  /**
   * Zooms the chart into the frame the user drew around an area, then makes the default tool active
   * again, whatever the stay-in-drawing switch says: zooming always returns to the pointer. Omitted by a
   * host whose chart cannot zoom, whose tools then drop the frame.
   */
  zoomToFrame?: (frame: ChartZoomFrame) => void;
  /** The chart's current selection, as the app has accepted it. */
  currentMarket: {
    symbol(): string | undefined;
    quote(): QuoteSnapshot | undefined;
    /**
     * The broker's description of the symbol on screen. Read-only and display-only: what a tool paints and
     * sizes by, never an order input. Undefined until the market store holds the shown symbol's own
     * instrument. Omitted by a host that holds no symbol metadata.
     */
    instrument?(): BrokerSymbol | undefined;
    /**
     * The account's currency and the digits it is written with. Read-only and display-only: what a tool
     * writes money with, never an order input. Undefined until an account snapshot arrives. Omitted by a
     * host that shows no account money.
     */
    accountMoney?(): ChartToolAccountMoney | undefined;
  };
  marketDataPort: MarketDataPort;
  /** Surfaces a failure to the user. */
  notifyError(message: string): void;
  /**
   * Whether Shift is held right now, so a gesture the pointer drives can keep Gann's proportions. Answered
   * by the tool set, which the chart's pointer routing tells on every press and move.
   */
  isShiftHeld(): boolean;
  /**
   * Whether the chart's current timeframe lets that drawing of this tool paint and be grabbed. A drawing
   * the timeframe hides must not answer a press, exactly like a hidden one.
   */
  drawingShownOnTimeframe: (drawingId: string) => boolean;
  /** A new drawing was committed: the set selects it and reports a change. Never called from reset or import. */
  drawingPlaced(drawingId: string): void;
  /** A user edit changed a committed drawing; reported for saving. Never called from reset or import. */
  drawingsChanged(): void;
  /**
   * Whether every drawing is locked against pointer edits, which leaves no drawing editable or hoverable.
   * Omitted by a host that never locks every drawing, whose tools then treat each drawing's own lock alone.
   */
  drawingsLocked?(): boolean;
  /**
   * Asks the app to edit one drawing's text in place: the request stands on the pane point the text, or
   * the `+ Add text` cue, was painted at, and names the setting the edit writes. Omitted on a chart whose
   * app shows no editor, which then drops the request.
   */
  requestTextEdit?: (request: ChartDrawingTextEditRequest) => void;
  /**
   * Whether the app's editor is open on that drawing's text right now. A tool paints the text itself while
   * this is false and leaves it to the editor while it is true, so the same text is never drawn twice.
   * Without a `textKey` it answers whether any text of the drawing is edited, and with one whether that very
   * text is. Omitted on a chart whose app shows no editor, which then always paints the text.
   */
  isEditingText?: (toolId: string, drawingId: string, textKey?: string) => boolean;
  /**
   * Writes an instant the way the time axis writes it, so a drawing's label on the time axis reads like the
   * axis' own and follows its time zone, format and precision. Omitted by a host with no chart behind it,
   * such as a test's, whose tools then write no time label.
   */
  formatTimeLabel?: (timeMs: number) => string;
  /**
   * The price the drawing magnet snaps `price` to at pane x, unchanged while the magnet is off, the call
   * runs on another pane or no bar lies under x. Omitted by a host without a magnet, whose tools place the
   * pointer's own price.
   */
  magnetPriceAt?: (x: number, price: number) => number;
  /**
   * The panes the drawings live on. Omitted by a host with only a price pane, whose tools then place,
   * select and edit every drawing on it.
   */
  readonly panes?: ChartToolPanes;
}

/** What the owner of a tool set supplies; the set adds the drawing callbacks, the timeframe check and Shift. */
export type ChartToolHostBase = Omit<
  ChartToolHost,
  | 'drawingShownOnTimeframe'
  | 'drawingPlaced'
  | 'drawingsChanged'
  | 'drawingsLocked'
  | 'panes'
  | 'magnetPriceAt'
  | 'isShiftHeld'
> & {
  /** The chart's drawing magnet, which the set asks for the pane each tool call runs on. */
  readonly magnet: DrawingMagnet;
};

/** Why the host resets its tools. */
export type ChartToolResetReason = 'symbol' | 'disconnect' | 'session';

/**
 * What the engine needs to know about a tool: its behavior, nothing about how the app
 * presents it. The app's rail metadata lives in `features/tools` (`ChartToolPlugin`).
 */
export interface ChartToolDefinition {
  readonly id: string;
  /** The pane cursor while this tool is active, as a CSS `cursor` value. Omitted keeps the chart's normal cursor. */
  readonly cursor?: string;
  /**
   * The tool places a drawing and is then released: the default tool becomes active again
   * after it commits, and its presses are offered to it ahead of the chart's other
   * overlays. Pointer tools stay active until another is picked.
   */
  readonly placesDrawings: boolean;
  /**
   * The tool's presses are its own although it places no drawing: its press goes ahead of the chart's other
   * overlays, selects no drawing, and a gesture it runs on an indicator's own pane paints its preview there.
   * Omitted by a tool that has no press of its own, whose presses take the chart's normal route.
   */
  readonly claimsPresses?: boolean;
  /**
   * The tool starts when the pointer is pressed with Shift held and the primary button, while the active
   * tool owns none of its presses and no drawing lies under the pointer or none is selected: the selection
   * is cleared and the app is told the tool started. Omitted by a tool that claims no Shift press.
   */
  readonly startsOnShiftPress?: true;
  /**
   * The drawing is computed from the price bars, so it is placed on the price pane only: a press on another
   * pane is refused instead of placing those bars' values on a scale that is not theirs.
   */
  readonly priceBarsOnly?: boolean;
  /**
   * The press that selects one of this tool's drawings also starts dragging it. Omitted by a tool whose
   * drawings are selected by one press and edited by the next.
   */
  readonly dragsOnSelectingPress?: true;
  /**
   * The settings every drawing of this tool carries, in the setting input kinds;
   * omitted means the tool's drawings have no settings.
   */
  readonly inputs?: readonly SettingInputDefinition[];
  /** The per-plot style settings of every drawing, stored beside the inputs; omitted means none. */
  readonly styles?: readonly SettingStyleDefinition[];
  /**
   * Turns the settings an older version of the tool stored into the current shape, before they are
   * resolved: what keeps the drawings saved before a tool renamed or restructured its settings paintable.
   * Omitted by a tool whose stored settings have never changed shape.
   */
  readonly upgradeSettings?: ChartDrawingRules['upgradeSettings'];
  /**
   * The anchors every drawing of this tool carries: how many, and whether each holds a time, a
   * price or both. A tool with drawings declares it together with `inputs`; a tool without
   * drawings omits both.
   */
  readonly points?: ChartDrawingPointRule;
  /** The engine builds the tool once per chart with `new toolClass(host)`. */
  readonly toolClass: new (host: ChartToolHost) => ChartTool;
}

/**
 * Whether a tool owns every press it hears: it places drawings, or its definition claims its presses
 * without placing one. A press by a tool that owns it goes ahead of the chart's other overlays, selects
 * no drawing, and a gesture it runs on an indicator's own pane paints its preview there.
 */
export function ownsPresses(definition: ChartToolDefinition): boolean {
  return definition.placesDrawings || definition.claimsPresses === true;
}
