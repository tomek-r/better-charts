import type { IChartApi, ISeriesApi, SeriesType } from 'lightweight-charts';
import type { BarSeriesController } from '../bars/barSeriesController';
import type { ChartTypeBarSource } from '../bars/chartTypeBars';
import { ChartDrawings } from '../drawings/chartDrawings';
import { PRICE_PANE, type DrawingPaneId } from '../drawings/drawingPaneStore';
import type { ChartIndicators } from '../indicators/chartIndicators';
import type { IndicatorLayer } from '../indicators/indicatorLayer';
import { IndicatorOwnPanes } from '../indicators/indicatorOwnPanes';
import type { IndicatorSelection } from '../indicators/indicatorSelection';
import { indicatorDrawingSeams } from '../indicators/indicatorDrawingSeams';
import { PriceScaleController } from '../priceScale/priceScaleController';
import type { PriceAxisTagsPrimitive } from '../quotes/priceAxisTagsPrimitive';
import type { PriceLineController } from '../quotes/priceLineController';
import { attachQuoteOverlay, type QuoteOverlayCanvas } from '../quotes/quoteOverlayCanvas';
import type { DrawingMagnet } from '../tools/drawingMagnet';
import { ChartToolSet } from '../tools/toolSet';
import { createSyncedViewPane } from '../viewport/chartSyncedViewPane';
import { ChartZoom } from '../viewport/chartZoom';
import { ChartZoomViewport } from '../viewport/chartZoomViewport';
import { SyncedView } from '../viewport/syncedView';
import type { ViewportController } from '../viewport/viewportController';
import type { ChartOverlayState } from './buildChartPlugins';
import { defaultChartAppearance, type ChartSizedLineAppearance } from './chartAppearance';
import { ChartAppearanceController } from './chartAppearanceController';
import { ChartHistory } from './chartHistory';
import type { createChartIndicators } from './chartIndicatorWiring';
import { ChartLiveBars } from './chartLiveBars';
import type { ChartPointer } from './chartPointer';
import { ChartReadouts } from './chartReadouts';
import { ChartScalesPresenter } from './chartScalesPresenter';
import type { RenderViewport } from './overlayRenderer';
import { OwnPaneAxisPrimitive, OwnPanePainter } from './ownPanePainting';
import { createPricePaneStacking, type PricePaneStacking } from './pricePaneStacking';

/** The part of the indicator wiring the tools are built from: their definitions, the default one and their host. */
type IndicatorToolWiring = Pick<
  ReturnType<typeof createChartIndicators>,
  'toolDefinitions' | 'defaultToolId' | 'toolHost'
>;

/**
 * What the chart hands the wiring: the surface and the collaborators built before it, plus the seams
 * its own state is answered through, so everything built here reaches the live controller lazily.
 */
export interface ChartPresentationInput {
  readonly chart: IChartApi;
  readonly host: HTMLDivElement;
  readonly candles: ISeriesApi<'Candlestick'>;
  readonly data: BarSeriesController;
  readonly view: ViewportController;
  readonly magnet: DrawingMagnet;
  readonly pointer: ChartPointer;
  readonly indicatorWiring: IndicatorToolWiring;
  readonly chartIndicators: ChartIndicators;
  readonly indicatorLayer: IndicatorLayer;
  readonly indicatorSelection: IndicatorSelection;
  readonly priceLines: PriceLineController;
  readonly priceTags: PriceAxisTagsPrimitive;
  readonly overlayState: ChartOverlayState;
  readonly chartTypeBars: ChartTypeBarSource;
  /** The symbol the chart shows now, which the legend names. */
  readonly symbol: () => string;
  /** The symbol's tick size in price units, which a range countdown measures the newest bar's span in ticks with. */
  readonly isRemoved: () => boolean;
  readonly repaint: () => void;
  readonly crosshairStyle: () => ChartSizedLineAppearance;
  readonly newDrawingStarted: () => void;
  /** The tools released a placement gesture, so the owner can drop whatever holds it. */
  readonly toolReleased: () => void;
  /** A Shift press started a chart tool, so the owner can show it as the active one. */
  readonly toolStarted: (toolId: string) => void;
  /** Whether a finished drawing keeps its tool active instead of returning to the pointer. */
  readonly staysInDrawingMode: () => boolean;
  readonly panesChanged: () => void;
  readonly resetView: () => void;
  /** The bars on screen changed, so the live bar's owner re-reads them; `appended` is false for an in-place tick. */
  readonly barsChanged: (appended?: boolean) => void;
  /**
   * The live bar the chart feeds, read when a held candle is discarded: it is built after the history
   * that discards through it, so the history reaches it only when a candle arrives.
   */
  readonly liveBars: () => ChartLiveBars;
}

/** The drawing tools of a chart: the set every drawing is made with and what its drawings are painted from. */
interface ChartToolLayer {
  readonly tools: ChartToolSet;
  readonly ownPanes: OwnPanePainter;
  readonly drawings: ChartDrawings;
  readonly stacking: PricePaneStacking;
}

/** What the chart surface carries besides the bars: the history, the drawing tools, the readouts and the scales. */
export interface ChartPresentation extends ChartToolLayer {
  readonly history: ChartHistory;
  readonly readouts: ChartReadouts;
  readonly quoteOverlay: QuoteOverlayCanvas;
  readonly scaleControls: PriceScaleController;
  readonly scales: ChartScalesPresenter;
  readonly appearance: ChartAppearanceController;
  readonly liveBars: ChartLiveBars;
  readonly zoom: ChartZoom;
  /** The slots this chart shows and the slot the user clicked, as another chart's view reads them. */
  readonly syncedView: SyncedView;
  readonly refreshTheme: () => void;
}

/**
 * Builds the collaborators the chart surface carries besides the price bars: the history it scrolls
 * back through, the tools its drawings are made with, the readouts the legend shows and the scales
 * that label them. Nothing here paints or measures yet, so the order they are built in follows only
 * what each of them reads at construction.
 */
export function createChartPresentation(input: ChartPresentationInput): ChartPresentation {
  const appearanceRef: { current?: ChartAppearanceController } = {};
  const readouts = createReadouts(
    input,
    () => appearanceRef.current?.backgroundColor() ?? defaultChartAppearance().background.color,
  );
  // The one framing of the time scale the zoom and the synced view both read and write through.
  const frames = new ChartZoomViewport(input.view, input.data);
  const syncedView = createSyncedView(input, frames, () => history);
  const history = createHistory(input, readouts, syncedView);
  const toolLayer = createToolLayer(input, readouts, () => zoom);
  const scaleControls = new PriceScaleController(input.host, input.chart, input.candles, () =>
    readouts.footprints.tablePaneCount(),
  );
  const scales = createScales(input, readouts, scaleControls);
  const appearance = new ChartAppearanceController(input.chart, input.view, scaleControls);
  appearanceRef.current = appearance;
  const quoteOverlay = attachQuoteOverlay(
    {
      host: input.host,
      paneSize: () => input.view.paneSize(),
      axisWidth: () => input.chart.priceScale('right').width(),
      priceToY: (price) => input.candles.priceToCoordinate(price),
      overlayState: input.overlayState,
      quoteLines: () => input.priceLines.quoteLines(),
      paintAxisTags: (context, paneHeight) => {
        input.priceTags.paintTo(context, paneHeight);
        readouts.paintCountdownTag(context, paneHeight);
      },
      pointerPriceLabelBox: () => input.pointer.labels.readout()?.priceLabelBox ?? null,
    },
    { priceLines: input.priceLines, priceTags: input.priceTags, readouts },
  );
  const liveBars = createLiveBars(input, syncedView);
  const zoom = createZoom(input, frames, scaleControls);
  const refreshTheme = (): void => {
    appearance.refreshMask();
    readouts.refresh();
    input.pointer.labels.refreshLabels();
    input.priceTags.applyOptions({});
    input.priceLines.sync();
    scales.syncCountdown();
    input.repaint();
  };
  return {
    ...toolLayer,
    history,
    readouts,
    quoteOverlay,
    scaleControls,
    scales,
    appearance,
    liveBars,
    zoom,
    syncedView,
    refreshTheme,
  };
}

/**
 * The zoom steps the chart's zoom commands take: they frame their slots through the viewport that owns the time
 * scale and hold their prices on the pane's own series. A price scale they wrote leaves the `A` button showing
 * the scale as it is now, and the chart repainting what it draws from it.
 */
function createZoom(
  input: ChartPresentationInput,
  frames: ChartZoomViewport,
  scaleControls: PriceScaleController,
): ChartZoom {
  return new ChartZoom(frames, seriesOnPane(input), () => {
    scaleControls.sync();
    input.repaint();
  });
}

/**
 * The chart's synced view: the whole slots on screen and the slot the user clicked, which it reports, and the
 * moment or range another chart may ask it to show. It drives the pane through the same framing the zoom uses.
 */
function createSyncedView(
  input: ChartPresentationInput,
  frames: ChartZoomViewport,
  history: () => ChartHistory,
): SyncedView {
  const pane = createSyncedViewPane({
    view: input.view,
    data: input.data,
    frames,
    drawsOwnBars: () => input.chartTypeBars.drawsOwnBars,
    history,
  });
  return new SyncedView(pane);
}

/** The series a frame's prices are held on: the candles on the price pane, an own pane's own series. */
function seriesOnPane(input: ChartPresentationInput): (paneId: DrawingPaneId) => ISeriesApi<SeriesType> | undefined {
  return (paneId) => {
    if (paneId === PRICE_PANE) {
      return input.candles;
    }
    return input.indicatorLayer.ownPanes().find((own) => own.instanceId === paneId)?.series[0];
  };
}

/** The bar history the chart scrolls back through, re-anchored as pages of older bars arrive. */
function createHistory(input: ChartPresentationInput, readouts: ChartReadouts, syncedView: SyncedView): ChartHistory {
  return new ChartHistory({
    chart: input.chart,
    view: input.view,
    data: input.data,
    indicators: input.chartIndicators.runtime,
    isDestroyed: input.isRemoved,
    oldestBarTimeSeconds: () => input.chartTypeBars.oldestBarTimeSeconds() ?? input.data.bars[0]?.time,
    discardHeldCandles: () => input.liveBars().discardHeld(),
    barsChanged: input.barsChanged,
    olderBarsAdded: () => {
      readouts.refresh();
      input.repaint();
    },
    // A new series may still be reset before the view holds, so the follower realigns once the view has settled.
    viewSettled: () => syncedView.barsChanged(),
  });
}

/** The legend's lines, the footprint notice and the countdown tag, painted on the chart's own canvases. */
function createReadouts(input: ChartPresentationInput, canvasBackground: () => string): ChartReadouts {
  return new ChartReadouts({
    host: input.host,
    chart: input.chart,
    candles: input.candles,
    labels: input.pointer.labels,
    data: input.data,
    indicators: input.chartIndicators,
    symbol: input.symbol,
    drawnQuote: () => input.priceLines.drawnQuote(),
    countdownUnder: () => input.priceLines.countdownUnder(),
    chartTypeBars: () => input.chartTypeBars,
    pane: input.view,
    isRemoved: input.isRemoved,
    canvasBackground,
  });
}

/**
 * The tools, the drawings they place and the pane stacking that places each host series among the
 * pane's own. The set, the drawings and the chart's zoom steps reach each other through closures:
 * none asks another anything until a gesture or a command arrives, long after this layer is complete.
 */
function createToolLayer(
  input: ChartPresentationInput,
  readouts: ChartReadouts,
  zoomSteps: () => ChartZoom,
): ChartToolLayer {
  const indicatorPanes = new IndicatorOwnPanes(input.indicatorLayer, input.host);
  const viewport = (): RenderViewport => input.view.viewport();
  /** Makes the default tool active again and tells the app, which the stay-in-drawing switch may skip. */
  const returnToDefault = (): void => {
    tools.returnToDefaultTool();
    input.toolReleased();
  };
  const tools = new ChartToolSet(
    input.indicatorWiring.toolDefinitions,
    input.indicatorWiring.defaultToolId,
    {
      ...input.indicatorWiring.toolHost,
      barSeries: input.data,
      geometry: input.view,
      magnet: input.magnet,
      requestRepaint: input.repaint,
      crosshairStyle: input.crosshairStyle,
      returnToDefaultTool: () => {
        // The stay-in-drawing switch keeps the tool the drawing was made with active, so nothing returns.
        if (input.staysInDrawingMode()) {
          return;
        }
        returnToDefault();
      },
      // A tool holding a finished result needs no further press, so the pointer takes over regardless of the switch.
      returnToPointer: returnToDefault,
      // Zooming always returns to the pointer, whatever the stay-in-drawing switch says.
      zoomToFrame: (frame) => {
        zoomSteps().zoomTo(frame);
        returnToDefault();
      },
      formatTimeLabel: (timeMs) => readouts.timeLabels.timeLabel(timeMs),
    },
    {
      cursorChanged: (toolCursor) => input.pointer.setToolCursor(toolCursor),
      selectionChanged: (selection) => {
        drawings.selectionChanged(selection);
        input.indicatorSelection.drawingSelected(selection);
      },
      drawingsChanged: () => drawings.drawingsChanged(),
      newDrawingStarted: input.newDrawingStarted,
      toolStarted: input.toolStarted,
      panes: indicatorPanes,
      ...indicatorDrawingSeams(input.indicatorLayer),
    },
  );
  const drawings = new ChartDrawings(tools, input.repaint);
  const stacking = createPricePaneStacking(input.chart, input.indicatorLayer, tools, viewport);
  input.indicatorLayer.connectOwnPanes({
    axisPrimitive: (paneId) => new OwnPaneAxisPrimitive(paneId, tools, viewport),
    panesChanged: input.panesChanged,
  });
  return { tools, ownPanes: new OwnPanePainter(indicatorPanes, tools), drawings, stacking };
}

/** The scale toggles, the axis tags and the countdown, each read back from the collaborator that owns it. */
function createScales(
  input: ChartPresentationInput,
  readouts: ChartReadouts,
  scaleControls: PriceScaleController,
): ChartScalesPresenter {
  return new ChartScalesPresenter({
    priceScale: scaleControls,
    countdown: readouts.countdown,
    quotes: input.priceLines,
    tags: input.priceTags,
    timeLabels: readouts.timeLabels,
    isDisposed: input.isRemoved,
  });
}

/** The live bar the candles feed, and the bars a chart type draws from them while one is the bar style. */
function createLiveBars(input: ChartPresentationInput, syncedView: SyncedView): ChartLiveBars {
  return new ChartLiveBars(input.host, input.chartTypeBars, {
    chart: input.chart,
    data: input.data,
    view: input.view,
    isDisposed: input.isRemoved,
    resetView: input.resetView,
    // The live candle has moved the pane by now, so the follower realigns after the chart caught up with it.
    barsChanged: (appended) => {
      input.barsChanged(appended);
      syncedView.barsChanged();
    },
    liveBarChanged: () => input.chartIndicators.runtime.liveBarChanged(),
  });
}
