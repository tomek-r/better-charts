import type { IChartApi, ISeriesApi } from 'lightweight-charts';
import type { BarSeriesController } from '../bars/barSeriesController';
import type { ChartTypeBarSource } from '../bars/chartTypeBars';
import { ChartDrawings } from '../drawings/chartDrawings';
import type { ChartIndicators } from '../indicators/chartIndicators';
import type { IndicatorLayer } from '../indicators/indicatorLayer';
import { IndicatorOwnPanes } from '../indicators/indicatorOwnPanes';
import type { IndicatorSelection } from '../indicators/indicatorSelection';
import { indicatorDrawingSeams } from '../indicators/indicatorDrawingSeams';
import { PriceScaleController } from '../priceScale/priceScaleController';
import type { PriceAxisTagsPrimitive } from '../quotes/priceAxisTagsPrimitive';
import type { PriceLineController } from '../quotes/priceLineController';
import type { DrawingMagnet } from '../tools/drawingMagnet';
import { ChartToolSet } from '../tools/toolSet';
import type { ViewportController } from '../viewport/viewportController';
import type { ChartSizedLineAppearance } from './chartAppearance';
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
  readonly chartTypeBars: ChartTypeBarSource;
  /** The symbol the chart shows now, which the legend names. */
  readonly symbol: () => string;
  readonly isRemoved: () => boolean;
  readonly repaint: () => void;
  readonly crosshairStyle: () => ChartSizedLineAppearance;
  readonly newDrawingStarted: () => void;
  /** The tools released a placement gesture, so the owner can drop whatever holds it. */
  readonly toolReleased: () => void;
  /** Whether a finished drawing keeps its tool active instead of returning to the pointer. */
  readonly staysInDrawingMode: () => boolean;
  readonly panesChanged: () => void;
  readonly resetView: () => void;
  /** The bars on screen changed, so the live bar's owner re-reads them. */
  readonly barsChanged: () => void;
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
  readonly scaleControls: PriceScaleController;
  readonly scales: ChartScalesPresenter;
  readonly appearance: ChartAppearanceController;
  readonly liveBars: ChartLiveBars;
}

/**
 * Builds the collaborators the chart surface carries besides the price bars: the history it scrolls
 * back through, the tools its drawings are made with, the readouts the legend shows and the scales
 * that label them. Nothing here paints or measures yet, so the order they are built in follows only
 * what each of them reads at construction.
 */
export function createChartPresentation(input: ChartPresentationInput): ChartPresentation {
  const readouts = createReadouts(input);
  const history = createHistory(input, readouts);
  const toolLayer = createToolLayer(input, readouts);
  const scaleControls = new PriceScaleController(input.host, input.chart, input.candles);
  const scales = createScales(input, readouts, scaleControls);
  const appearance = new ChartAppearanceController(input.chart, input.view, scaleControls);
  const liveBars = createLiveBars(input);
  return { ...toolLayer, history, readouts, scaleControls, scales, appearance, liveBars };
}

/** The bar history the chart scrolls back through, re-anchored as pages of older bars arrive. */
function createHistory(input: ChartPresentationInput, readouts: ChartReadouts): ChartHistory {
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
  });
}

/** The legend's lines, the footprint notice and the countdown tag, painted on the chart's own canvases. */
function createReadouts(input: ChartPresentationInput): ChartReadouts {
  return new ChartReadouts({
    host: input.host,
    chart: input.chart,
    candles: input.candles,
    labels: input.pointer.labels,
    data: input.data,
    indicators: input.chartIndicators,
    symbol: input.symbol,
    drawnQuote: () => input.priceLines.drawnQuote(),
    chartTypeBars: () => input.chartTypeBars,
    pane: input.view,
    isRemoved: input.isRemoved,
  });
}

/**
 * The tools, the drawings they place and the pane stacking that places each host series among the
 * pane's own. The set and the drawings reach each other through closures: neither asks the other
 * anything until a gesture or a command arrives, long after this layer is complete.
 */
function createToolLayer(input: ChartPresentationInput, readouts: ChartReadouts): ChartToolLayer {
  const indicatorPanes = new IndicatorOwnPanes(input.indicatorLayer, input.host);
  const viewport = (): RenderViewport => input.view.viewport();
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
        tools.returnToDefaultTool();
        input.toolReleased();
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
function createLiveBars(input: ChartPresentationInput): ChartLiveBars {
  return new ChartLiveBars(input.host, input.chartTypeBars, {
    chart: input.chart,
    data: input.data,
    view: input.view,
    isDisposed: input.isRemoved,
    resetView: input.resetView,
    barsChanged: input.barsChanged,
    liveBarChanged: () => input.chartIndicators.runtime.liveBarChanged(),
  });
}
