import type { DrawingPaneId } from '../drawings/drawingPaneStore';
import type { DrawingRegistry } from '../drawings/drawingRegistry';
import type { PaneScopedGeometry } from './paneGeometry';
import type { ChartDrawingTextEditRequest, ChartToolHost, ChartToolHostBase, ChartToolPanes } from './toolContract';

/**
 * The tool set one host answers from: the geometry it scopes, the registry holding its drawings and the
 * state its gestures read. The registry is a call and not a value, because the set builds its hosts
 * before it has built the registry they answer from.
 */
export interface ToolHostScope {
  readonly geometry: PaneScopedGeometry;
  registry(): DrawingRegistry;
  drawingsChanged(): void;
  drawingsLocked(): boolean;
  shiftHeld(): boolean;
  gesturePane(): DrawingPaneId;
}

/**
 * The tool's host: what the owner supplies plus the drawing callbacks of the set, its pane-scoped
 * geometry and the pane answers. The geometry is the one instance the set scopes, never the owner's,
 * so a tool's answers follow the pane the set has open around the call.
 */
export function toolHost(toolId: string, base: ChartToolHostBase, scope: ToolHostScope): ChartToolHost {
  const requestTextEdit = base.requestTextEdit;
  const { geometry } = scope;
  return {
    ...base,
    geometry,
    panes: paneAnswers(toolId, scope),
    drawingShownOnTimeframe: (drawingId) => scope.registry().isShownHere({ toolId, drawingId }),
    drawingPlaced: (drawingId) => scope.registry().commitDrawing(toolId, drawingId, scope.gesturePane()),
    drawingsChanged: () => scope.drawingsChanged(),
    drawingsLocked: () => scope.drawingsLocked(),
    magnetPriceAt: base.magnet.priceAt(geometry),
    isShiftHeld: () => scope.shiftHeld(),
    // Absent while the owner shows no editor, so a tool drops the request instead of a no-op call.
    ...(requestTextEdit === undefined ? {} : textEditRequest(requestTextEdit, geometry)),
  };
}

/**
 * The app's text editor as a tool reaches it: a request is in pane coordinates, so its y alone carries the
 * current pane's top moved back onto the host before the app sees it. Everything else the tool asked for —
 * the text key an edit writes and whether it takes one line — reaches the app as it was asked.
 */
function textEditRequest(
  requestTextEdit: (request: ChartDrawingTextEditRequest) => void,
  geometry: PaneScopedGeometry,
): { requestTextEdit: (request: ChartDrawingTextEditRequest) => void } {
  return {
    requestTextEdit: (request) => requestTextEdit({ ...request, y: request.y + geometry.top() }),
  };
}

/**
 * What one tool asks about the panes: where its own drawing lives, where the gesture runs and its
 * pane's decimals. Each tool asks about its own drawings, whichever tool is active.
 */
function paneAnswers(toolId: string, scope: ToolHostScope): ChartToolPanes {
  return {
    paneOf: (drawingId) => scope.registry().paneOf({ toolId, drawingId }),
    gesturePane: () => scope.gesturePane(),
    ownDigits: () => scope.geometry.ownDigits(),
  };
}
