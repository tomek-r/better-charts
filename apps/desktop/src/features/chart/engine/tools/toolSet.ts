import type { ChartDrawingCommands, DeleteDrawingsOptions, ShownDrawingSettings } from '../drawings/chartDrawings';
import type { ChartDrawingPoint, ChartDrawingRecord, ChartDrawingSelection } from '../drawings/drawingRecord';
import { PRICE_PANE, type DrawingPaneId } from '../drawings/drawingPaneStore';
import { DrawingRegistry, type DrawingCoverage } from '../drawings/drawingRegistry';
import type { DrawingRef, DrawingStackEntry, DrawingZOrder } from '../drawings/drawingStack';
import type { DrawingTimeframeVisibility } from '../drawings/timeframeVisibility';
import type { SettingValues } from '../settings/settingInputs';
import { PaneScopedGeometry, type IndicatorPanes } from './paneGeometry';
import { resolveTool, type ResolvedChartTool } from './resolvedTool';
import type {
  ChartDrawingPaintTarget,
  ChartDrawingTextEditRequest,
  ChartDrawTarget,
  ChartPointerUpOutcome,
  ChartToolDefinition,
  ChartToolHost,
  ChartToolHostBase,
  ChartToolPanes,
  ChartToolResetReason,
} from './toolContract';
import { ownsPresses } from './toolContract';
import type { ToolEntry } from './toolEntries';
import { ChartToolPainter } from './toolSetPainter';

/** What the owner of the set hears about: the pane cursor, the selected drawing and the drawn state. */
export interface ChartToolSetListeners {
  cursorChanged(cursor: ChartToolDefinition['cursor']): void;
  selectionChanged(selection: ChartDrawingSelection | null): void;
  drawingsChanged(): void;
  /**
   * A press by a tool that places drawings started a new drawing while the drawings were locked, so the owner
   * can release the lock; without it the lock stays on.
   */
  readonly newDrawingStarted?: () => void;
  /** Whether an indicator plot paints over a drawing's height at a point; without it nothing covers a drawing. */
  readonly coveredAt?: DrawingCoverage;
  /**
   * The highest height the pane's indicators paint at, so a new drawing lands over them; the bars alone hold the
   * pane at zero without it.
   */
  readonly highestIndicatorZOrder?: () => number;
  /** The indicator panes the drawings route to; omitted on a chart whose drawings all stay on the price pane. */
  readonly panes?: IndicatorPanes;
}

/** The pointer and selection commands the chart's input routing sends to the tool set. */
export interface ChartToolInput {
  isPlacementToolActive(): boolean;
  selectTool(id: string): void;
  /** Whether Shift is held: the routing reports it on every press and move, before it routes them. */
  setShiftHeld(held: boolean): void;
  pointerDown(x: number, y: number): boolean;
  pointerMove(x: number, y: number): boolean;
  pointerUp(outcome: ChartPointerUpOutcome): boolean;
  cancelGestures(): void;
}

/**
 * The instantiated tools and which one is active. It routes pointer events and lifecycle calls to
 * every tool and knows no concrete tool: the default id and the definitions come from the app. The
 * drawing commands are answered by the `DrawingRegistry`, which also lists each drawing's height so
 * that the price pane can place it among its series; the set paints one run of that order when the
 * pane asks it to.
 *
 * The constructor only builds the tools. The default tool becomes active through
 * `activateDefaultTool()`, which the owner calls once it is fully constructed: a tool's
 * `activate` may ask the host to repaint, and the host reaches objects the owner is
 * still creating while the constructor runs.
 */
export class ChartToolSet implements ChartDrawingCommands, ChartToolInput {
  private activeEntry: ToolEntry;
  /** Where the pointer rests in the pane; replayed to a tool that becomes active later. Null outside it. */
  private hoverPoint: { x: number; y: number } | null = null;
  private readonly entries: readonly ToolEntry[];
  private readonly registry: DrawingRegistry;
  /** The pane every tool reads this set's geometry and pane answers through: the price pane outside a scope. */
  private readonly geometry: PaneScopedGeometry;
  /**
   * The pane the gesture in progress runs on: the one its press landed on. A press stores it before any
   * tool hears the press, so the tools' own pane answers stay that press' pane for the whole gesture.
   */
  private gesturePane: DrawingPaneId = PRICE_PANE;
  /** The timeframe the last `barsChanged` saw, so a selection is dropped on a switch and not on a live tick. */
  private lastTimeframe: string;
  /** Whether every drawing is locked against pointer edits; a drawing's own lock stays in its record. */
  private drawingsLocked = false;
  /** Paints this set's tools and drawings, with the geometry and the height order this set resolved. */
  private readonly painter: ChartToolPainter;
  /** Whether Shift is held: the pointer routing reports it before each press and move it routes. */
  private shiftHeld = false;

  constructor(
    definitions: readonly ChartToolDefinition[],
    private readonly defaultToolId: string,
    private readonly host: ChartToolHostBase,
    private readonly listeners: ChartToolSetListeners,
  ) {
    const ids = new Set<string>();
    for (const { id } of definitions) {
      if (ids.has(id)) {
        throw new Error(`Chart tool id "${id}" is registered more than once`);
      }
      ids.add(id);
    }
    if (!ids.has(defaultToolId)) {
      throw new Error(`Default chart tool "${defaultToolId}" is not registered`);
    }
    this.lastTimeframe = host.barSeries.timeframe;
    this.geometry = new PaneScopedGeometry(host.geometry, listeners.panes);
    this.entries = definitions.map((definition) => ({
      definition,
      tool: resolveTool(new definition.toolClass(this.hostFor(definition.id, host))),
    }));
    this.registry = new DrawingRegistry(
      this.entries.map(({ definition, tool }) => ({ toolId: definition.id, drawings: tool.drawings })),
      () => host.barSeries.timeframe,
      { ...listeners, isPaneShown: (paneId) => listeners.panes?.geometryOf(paneId) !== undefined },
    );
    this.activeEntry = this.entry(defaultToolId);
    this.painter = new ChartToolPainter(this.entries, this.registry, this.geometry);
  }

  /** Activates the default tool; the owner calls it once, after it has finished constructing. */
  activateDefaultTool(): void {
    this.activeEntry.tool.activate();
    this.listeners.cursorChanged(this.activeEntry.definition.cursor);
  }

  /** Whether the active tool owns its presses: it places drawings, or claims presses without placing one. */
  isPlacementToolActive(): boolean {
    return ownsPresses(this.activeEntry.definition);
  }

  /** Whether Shift is held right now, which every tool's host answers its gesture from. */
  setShiftHeld(held: boolean): void {
    this.shiftHeld = held;
  }

  /** Makes a tool the active one after dropping any half-placed drawing; picking the active tool again is a no-op. */
  selectTool(id: string): void {
    if (id === this.activeEntry.definition.id && !this.anyGesture()) {
      return;
    }
    this.cancelRunningGestures();
    this.switchToTool(id);
    if (this.entry(id).definition.placesDrawings) {
      this.registry.clearSelection();
    }
  }

  /** Makes the default tool active again without cancelling gestures (a placement just committed). */
  returnToDefaultTool(): void {
    this.switchToTool(this.defaultToolId);
  }

  /**
   * Routes a press to the pane under the pointer, then to the active tool first, which may start a new
   * drawing, and then to every tool so an existing drawing stays editable. A press that selects a drawing
   * only selects it: editing needs a press on an already selected drawing, because its edit handles show
   * only then.
   */
  pointerDown(x: number, y: number): boolean {
    const pane = this.pointerDownPane(y);
    this.gesturePane = pane;
    if (pane !== PRICE_PANE && this.activeEntry.definition.priceBarsOnly === true) {
      this.host.notifyError('This tool reads the price bars, so it draws on the main chart only.');
      return true;
    }
    return this.onPointer(pane, x, y, (localX, localY) => this.pressOnPane(pane, localX, localY));
  }

  /** Moves answer for the pane of the selected drawing, so its handles react only where they are painted. */
  pointerMove(x: number, y: number): boolean {
    return this.onPointer(this.selectedPane(), x, y, (localX, localY) =>
      this.tools().some((tool) => tool.pointerMove(localX, localY)),
    );
  }

  /** The release runs on the pane its press landed on, whatever pane the pointer has moved to since. */
  pointerUp(outcome: ChartPointerUpOutcome): boolean {
    return this.onPane(this.gesturePane, () =>
      // `map` before `some`: every tool must see the release, so a consuming tool must not short-circuit the rest.
      this.tools()
        .map((tool) => tool.pointerUp(outcome))
        .some(Boolean),
    );
  }

  /** Every pane pointer move goes to the active tool, independent of `pointerMove` routing. */
  pointerHover(x: number, y: number): void {
    this.hoverPoint = { x, y };
    this.onPointer(PRICE_PANE, x, y, (localX, localY) => this.activeEntry.tool.pointerHover(localX, localY));
  }

  /**
   * The pointer left the pane: every tool hears it, so a highlight a drawing of a tool that is not active
   * holds drops too, and the hover point a tool becoming active replays is forgotten.
   */
  pointerLeave(): void {
    this.hoverPoint = null;
    this.tools().forEach((tool) => tool.pointerLeave());
  }

  /**
   * One layer pass: every tool, in registry order, each isolated by save/restore so none leaks canvas
   * state. A tool draws its own content here, in the price pane's scale, and the drawings paint from
   * the host series, one run at a time, from the place the merged height order gives them.
   */
  draw(target: ChartDrawTarget): void {
    this.painter.draw(target);
  }

  /**
   * One own pane's layer pass: the preview of the gesture running on that pane, from the tools that own
   * their presses. A gesture belongs to one pane, so a tool with none running here paints nothing.
   */
  drawOnOwnPane(target: ChartDrawTarget, paneId: string): void {
    this.painter.drawOnOwnPane(target, paneId);
  }

  /** One own pane's axis pass: every tool that owns its presses paints it in that pane's own scale. */
  drawOwnPaneAxis(target: ChartDrawTarget, paneId: string): void {
    this.painter.drawOwnPaneAxis(target, paneId);
  }

  /** Drops every gesture on the pane the one in progress runs on: a gesture never spans two scales. */
  cancelGestures(): void {
    this.onPane(this.gesturePane, () => this.tools().forEach((tool) => tool.cancelGesture()));
  }

  /** Locks or unlocks every drawing against pointer edits; switching the lock on cancels any drag in progress. */
  setAllLocked(locked: boolean): void {
    if (this.drawingsLocked === locked) {
      return;
    }
    this.drawingsLocked = locked;
    if (locked) {
      this.cancelRunningGestures();
    }
  }

  /**
   * Hides or shows every drawing at once, on top of each drawing's own visible flag, which never changes;
   * switching them hidden cancels every gesture in progress first.
   */
  setAllHidden(hidden: boolean): void {
    if (this.registry.allDrawingsHidden() === hidden) {
      return;
    }
    if (hidden) {
      this.cancelRunningGestures();
    }
    this.registry.setAllHidden(hidden);
  }

  selectedDrawing(): ChartDrawingSelection | null {
    return this.registry.selectedDrawing();
  }

  selectDrawing(toolId: string, drawingId: string): void {
    this.registry.selectDrawing(toolId, drawingId);
  }

  clearSelection(): void {
    this.registry.clearSelection();
  }

  deleteDrawing(toolId: string, drawingId: string): boolean {
    return this.registry.deleteDrawing(toolId, drawingId);
  }

  setDrawingLocked(toolId: string, drawingId: string, locked: boolean): void {
    this.registry.setDrawingLocked(toolId, drawingId, locked);
  }

  setDrawingVisible(toolId: string, drawingId: string, visible: boolean): void {
    this.registry.setDrawingVisible(toolId, drawingId, visible);
  }

  setDrawingTimeframeVisibility(toolId: string, drawingId: string, visibility: DrawingTimeframeVisibility): void {
    this.registry.setDrawingTimeframeVisibility(toolId, drawingId, visibility);
  }

  setDrawingSettings(toolId: string, drawingId: string, settings: SettingValues): void {
    this.registry.setDrawingSettings(toolId, drawingId, settings);
  }

  previewDrawingSettings(toolId: string, drawingId: string, settings: SettingValues): void {
    this.registry.previewDrawingSettings(toolId, drawingId, settings);
  }

  endDrawingSettingsPreview(toolId: string, drawingId: string): void {
    this.registry.endDrawingSettingsPreview(toolId, drawingId);
  }

  previewDrawingPoints(toolId: string, drawingId: string, points: readonly ChartDrawingPoint[]): void {
    this.registry.previewDrawingPoints(toolId, drawingId, points);
  }

  endDrawingPointsPreview(toolId: string, drawingId: string): void {
    this.registry.endDrawingPointsPreview(toolId, drawingId);
  }

  setDrawingPoints(toolId: string, drawingId: string, points: readonly ChartDrawingPoint[]): boolean {
    return this.registry.setDrawingPoints(toolId, drawingId, points);
  }

  exportDrawings(): ChartDrawingRecord[] {
    return this.registry.exportDrawings();
  }

  shownDrawingSettings(): ShownDrawingSettings[] {
    return this.registry.shownDrawingSettings();
  }

  replaceDrawings(records: readonly ChartDrawingRecord[]): void {
    this.registry.replaceDrawings(records);
  }

  drawingStack(): readonly DrawingStackEntry[] {
    return this.registry.drawingStack();
  }

  setDrawingZOrders(heights: readonly DrawingZOrder[]): void {
    this.registry.setDrawingZOrders(heights);
  }

  /** The height of every drawing in the price pane's shared order, bottom first, with the drawing it holds. */
  drawingZOrders(): readonly DrawingZOrder[] {
    return this.registry.drawingZOrders();
  }

  /** The height of every drawing in one pane's shared order, bottom first, with the drawing it holds. */
  drawingZOrdersOn(paneId: DrawingPaneId): readonly DrawingZOrder[] {
    return this.registry.drawingZOrdersOn(paneId);
  }

  /** Deletes every drawing that pane holds; whether one went is the answer. */
  deleteDrawingsOn(paneId: string): boolean {
    return this.registry.deleteDrawingsOn(paneId);
  }

  /** Deletes every drawing of the chart, locked ones too when asked; whether one went is the answer. */
  deleteDrawings(options: DeleteDrawingsOptions): boolean {
    return this.registry.deleteDrawings(options);
  }

  /** The pane one drawing sits on: the price pane unless an indicator's own pane took it. */
  paneOf(ref: DrawingRef): DrawingPaneId {
    return this.registry.paneOf(ref);
  }

  /** The decimals of the indicator pane a drawing sits on; undefined for a drawing on the price pane. */
  ownPaneDigits(toolId: string, drawingId: string): number | undefined {
    const pane = this.paneOf({ toolId, drawingId });
    if (pane === PRICE_PANE) {
      return undefined;
    }
    return this.listeners.panes?.geometryOf(pane)?.digits;
  }

  /** An indicator pane came or went; a selection on a pane that went is dropped. */
  panesChanged(): void {
    this.registry.dropSelectionIfHiddenHere();
  }

  /** The bars changed; a switch to another timeframe also drops a selection the new timeframe hides. */
  barsChanged(): void {
    this.tools().forEach((tool) => tool.barsChanged());
    const { timeframe } = this.host.barSeries;
    if (timeframe !== this.lastTimeframe) {
      this.lastTimeframe = timeframe;
      this.registry.dropSelectionIfHiddenHere();
    }
  }

  /** Drops every tool's instrument-, session- or connection-bound state, the drawings and the stacking order. */
  resetTools(reason: ChartToolResetReason): void {
    this.registry.clearSelection();
    this.tools().forEach((tool) => tool.reset(reason));
    this.registry.clearStackAndTimeframes();
  }

  disposeTools(): void {
    this.tools().forEach((tool) => tool.dispose());
  }

  /** Development builds only: a tool's read-only view of its own state. */
  toolTestApi(id: string): unknown {
    return this.entries.find(({ definition }) => definition.id === id)?.tool.testApi();
  }

  /**
   * The tool's host: what the owner supplies plus the drawing callbacks of this set, its pane-scoped
   * geometry and the pane answers. The geometry is the one instance this set scopes, never the owner's,
   * so a tool's answers follow the pane the set has open around the call.
   */
  private hostFor(toolId: string, base: ChartToolHostBase): ChartToolHost {
    const requestTextEdit = base.requestTextEdit;
    return {
      ...base,
      geometry: this.geometry,
      panes: this.paneAnswers(toolId),
      drawingShownOnTimeframe: (drawingId) => this.registry.isShownHere({ toolId, drawingId }),
      drawingPlaced: (drawingId) => this.registry.commitDrawing(toolId, drawingId, this.gesturePane),
      drawingsChanged: () => this.listeners.drawingsChanged(),
      drawingsLocked: () => this.drawingsLocked,
      magnetPriceAt: base.magnet.priceAt(this.geometry),
      isShiftHeld: () => this.shiftHeld,
      // Absent while the owner shows no editor, so a tool drops the request instead of a no-op call.
      ...(requestTextEdit === undefined ? {} : this.textEditRequest(requestTextEdit)),
    };
  }

  /**
   * The app's text editor as a tool reaches it: a request is in pane coordinates, so its y alone carries the
   * current pane's top moved back onto the host before the app sees it. Everything else the tool asked for —
   * the text key an edit writes and whether it takes one line — reaches the app as it was asked.
   */
  private textEditRequest(requestTextEdit: (request: ChartDrawingTextEditRequest) => void): {
    requestTextEdit: (request: ChartDrawingTextEditRequest) => void;
  } {
    return {
      requestTextEdit: (request) => requestTextEdit({ ...request, y: request.y + this.geometry.top() }),
    };
  }

  /**
   * What one tool asks about the panes: where its own drawing lives, where the gesture runs and its
   * pane's decimals. Each tool asks about its own drawings, whichever tool is active.
   */
  private paneAnswers(toolId: string): ChartToolPanes {
    return {
      paneOf: (drawingId) => this.registry.paneOf({ toolId, drawingId }),
      gesturePane: () => this.gesturePane,
      ownDigits: () => this.geometry.ownDigits(),
    };
  }

  private tools(): ResolvedChartTool[] {
    return this.entries.map(({ tool }) => tool);
  }

  /**
   * Runs a tool call on one pane: the geometry answers for that pane, while a gesture already in progress
   * keeps its own, so no call tells a tool to switch panes mid-gesture.
   */
  private onPane<Result>(paneId: DrawingPaneId, run: () => Result): Result {
    return this.geometry.within(this.anyGesture() ? this.gesturePane : paneId, run);
  }

  /** One pointer call, with the host's pointer y moved to the pane's own y inside that pane's scope. */
  private onPointer<Result>(
    paneId: DrawingPaneId,
    x: number,
    hostY: number,
    run: (x: number, localY: number) => Result,
  ): Result {
    return this.onPane(paneId, () => run(x, hostY - this.geometry.top()));
  }

  private anyGesture(): boolean {
    return this.tools().some((tool) => tool.hasGesture());
  }

  /** Cancels every gesture a tool reports running, on the pane the gesture runs on. */
  private cancelRunningGestures(): void {
    const gestures = this.tools().filter((tool) => tool.hasGesture());
    this.onPane(this.gesturePane, () => gestures.forEach((tool) => tool.cancelGesture()));
  }

  /** The pane a press at that host y belongs to: a gesture's own pane, otherwise the pane the point is over. */
  private pointerDownPane(hostY: number): DrawingPaneId {
    if (this.anyGesture()) {
      return this.gesturePane;
    }
    return this.listeners.panes?.paneIdAt(hostY) ?? PRICE_PANE;
  }

  /** The pane whose edit handles a pointer move answers for, so they react only where they are painted. */
  private selectedPane(): DrawingPaneId {
    if (this.anyGesture()) {
      return this.gesturePane;
    }
    const selection = this.registry.selectedDrawing();
    return selection === null ? PRICE_PANE : this.registry.paneOf(selection);
  }

  /**
   * A press, already inside the pressed pane's scope: the selection it makes is that pane's, and an
   * existing drawing is offered for editing only when the selected one is on the pressed pane, so no
   * drawing is ever edited through another pane's scale. While the drawings are locked or hidden at once
   * the press still selects, but it never offers an edit.
   */
  private pressOnPane(pane: DrawingPaneId, x: number, localY: number): boolean {
    const selectionBefore = this.registry.selectedDrawing();
    this.selectDrawingAt(x, localY);
    const mayEdit = this.registry.selectedDrawing() === selectionBefore && this.selectedPane() === pane;
    const active = this.activeEntry.tool;
    const startsNew = active.pointerDown(x, localY, 'startNewDrawing');
    if (startsNew) {
      this.reportNewDrawingStarted();
      return true;
    }
    if (this.drawingsIgnoreEdits() || !mayEdit) {
      return false;
    }
    return this.tools().some((tool) => tool !== active && tool.pointerDown(x, localY, 'editExistingDrawing'));
  }

  /** Whether the drawings ignore pointer edits: the chart-wide lock is on, or every drawing is hidden at once. */
  private drawingsIgnoreEdits(): boolean {
    return this.drawingsLocked || this.registry.allDrawingsHidden();
  }

  /**
   * Tells the owner a press started a new drawing while the drawings ignore edits, so it can release the
   * lock or show every drawing again.
   */
  private reportNewDrawingStarted(): void {
    if (this.activeEntry.definition.placesDrawings && this.drawingsIgnoreEdits()) {
      this.listeners.newDrawingStarted?.();
    }
  }

  /**
   * A press with no tool owning its presses picks the topmost drawing under the pointer, or clears the
   * selection on a miss. While a tool owns the press it belongs to that tool, so the selection stays as
   * it was.
   */
  private selectDrawingAt(x: number, y: number): void {
    if (ownsPresses(this.activeEntry.definition)) {
      return;
    }
    this.registry.selectDrawingAt(x, y, this.geometry.currentPane());
  }

  /** One run of the stacking order, bottom to top, each drawing painted by its own tool and isolated. */
  paintDrawingRefs(target: ChartDrawingPaintTarget, refs: readonly DrawingRef[]): void {
    this.painter.paintDrawingRefs(target, refs);
  }

  /** Switches the active tool: its hooks run and the pane cursor follows. */
  private switchToTool(id: string): void {
    const next = this.entry(id);
    const previous = this.activeEntry.tool;
    previous.pointerLeave();
    previous.deactivate();
    this.activeEntry = next;
    next.tool.activate();
    if (this.hoverPoint !== null) {
      const { x, y } = this.hoverPoint;
      this.onPointer(PRICE_PANE, x, y, (localX, localY) => next.tool.pointerHover(localX, localY));
    }
    this.listeners.cursorChanged(next.definition.cursor);
  }

  /** The tool registered under the id, or undefined: the drawing commands treat an unknown id as a no-op. */
  private findEntry(id: string): ToolEntry | undefined {
    return this.entries.find(({ definition }) => definition.id === id);
  }

  private entry(id: string): ToolEntry {
    const entry = this.findEntry(id);
    if (!entry) {
      throw new Error(`Unknown chart tool "${id}"`);
    }
    return entry;
  }
}
