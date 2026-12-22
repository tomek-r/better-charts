import type { ChartToolHost } from '../../chart/engine/tools/toolContract';
import { screenPointOf, timePriceOf, type GeometricAnchor, type TimePriceAnchor } from '../geometry/anchorPoint';
import { cardBoxCentredOn, type LabelCardBox, type LabelCardSize } from '../geometry/labelCard';
import { nearPolyline, type PanePoint, type PaneSize } from '../geometry/lineGeometry';
import { anchorDragHandle, type GeometricDrawingContext, type GeometricHandle } from '../geometry/pointDrawingTool';

/**
 * The geometry of a position forecast: the quarter ellipse it draws from its source to its forecast price and
 * the cards it holds clear of them. The two anchors name two pane points; the curve is sampled once so that
 * painting and hit-testing read the same path, and each card sits on the side of its point away from the other
 * one, the outcome's card beyond the forecast's, every card held inside the pane.
 */

/** Which of a forecast's anchors is which: the source it calls from and the forecast it calls to. */
const SOURCE_ANCHOR_INDEX = 0;
const FORECAST_ANCHOR_INDEX = 1;

/** The ids the handles of a forecast's two anchors are known by. */
const SOURCE_HANDLE_ID = 'source';
const FORECAST_HANDLE_ID = 'forecast';

/** How many straight segments the curve is sampled into. */
const CURVE_SEGMENTS = 32;

/** How far a card stands clear of its point and of the card before it, in pane CSS px. */
const CARD_GAP_PX = 11;

/** A right angle in radians: the sweep of the quarter ellipse a forecast draws. */
const QUARTER_TURN_RADIANS = Math.PI / 2;

/** The two anchors of a forecast: the source price it calls from and the forecast price it calls to. */
export interface ForecastAnchors {
  readonly source: TimePriceAnchor;
  readonly forecast: TimePriceAnchor;
}

/** The two points a forecast spans on the pane, in pane CSS px. */
export interface ForecastPane {
  readonly source: PanePoint;
  readonly forecast: PanePoint;
}

/** The size of each card a forecast writes; the outcome's is absent while the bars settle no result. */
export interface ForecastCardSizes {
  readonly source: LabelCardSize;
  readonly forecast: LabelCardSize;
  readonly outcome: LabelCardSize | undefined;
}

/** The boxes a forecast's cards cover; the outcome's is absent while the bars settle no result. */
export interface ForecastCardBoxes {
  readonly source: LabelCardBox;
  readonly forecast: LabelCardBox;
  readonly outcome: LabelCardBox | undefined;
}

/** The anchors a forecast's points hold, or undefined while they do not both name a time and a price. */
export function forecastAnchorsOf(anchors: readonly GeometricAnchor[]): ForecastAnchors | undefined {
  const source = timePriceOf(anchors[SOURCE_ANCHOR_INDEX]);
  const forecast = timePriceOf(anchors[FORECAST_ANCHOR_INDEX]);
  if (source === undefined || forecast === undefined) {
    return undefined;
  }
  return { source, forecast };
}

/** The pane points of a forecast's anchors, or undefined while the pane cannot place either of them. */
export function forecastPaneOf(host: ChartToolHost, anchors: readonly GeometricAnchor[]): ForecastPane | undefined {
  const named = forecastAnchorsOf(anchors);
  if (named === undefined) {
    return undefined;
  }
  const source = screenPointOf(host.geometry, named.source, 'timePrice');
  const forecast = screenPointOf(host.geometry, named.forecast, 'timePrice');
  if (source === null || forecast === null) {
    return undefined;
  }
  return { source, forecast };
}

/**
 * The points of the quarter ellipse a forecast draws: centred on the source's bar and the forecast's price, so
 * it leaves the source sideways and reaches the forecast price upright, from the source point to the forecast.
 */
export function forecastCurvePoints({ source, forecast }: ForecastPane): PanePoint[] {
  const travelX = forecast.x - source.x;
  const travelY = forecast.y - source.y;
  const points: PanePoint[] = [source];
  for (let step = 1; step < CURVE_SEGMENTS; step += 1) {
    const sweep = (step / CURVE_SEGMENTS) * QUARTER_TURN_RADIANS;
    points.push({
      x: source.x + travelX * Math.sin(sweep),
      y: forecast.y - travelY * Math.cos(sweep),
    });
  }
  points.push(forecast);
  return points;
}

/** Whether a pane point is close enough to a forecast's curve for a press there to select it. */
export function nearForecastCurve(points: readonly PanePoint[], x: number, y: number): boolean {
  return nearPolyline(x, y, points);
}

/**
 * The boxes a forecast's cards cover: the source's card on the side of the source away from the forecast, the
 * forecast's card on the side of the forecast away from the source, and the outcome's card beyond the
 * forecast's. Every card stands clear of the point or the card it follows and is held inside the pane.
 */
export function forecastCardBoxes(pane: ForecastPane, sizes: ForecastCardSizes, page: PaneSize): ForecastCardBoxes {
  const source = cardBoxCentredOn(
    pane.source.x,
    awayCardTop(pane.source, pane.forecast, sizes.source),
    sizes.source,
    page,
  );
  const forecast = cardBoxCentredOn(
    pane.forecast.x,
    awayCardTop(pane.forecast, pane.source, sizes.forecast),
    sizes.forecast,
    page,
  );
  const outcome =
    sizes.outcome === undefined
      ? undefined
      : cardBoxCentredOn(pane.forecast.x, beyondCardTop(pane, forecast, sizes.outcome), sizes.outcome, page);
  return { source, forecast, outcome };
}

/** The top a card sits at clear of its point, on the side of the point away from the other point. */
function awayCardTop(point: PanePoint, other: PanePoint, size: LabelCardSize): number {
  return above(other, point) ? point.y + CARD_GAP_PX : point.y - CARD_GAP_PX - size.height;
}

/** The top the outcome's card sits at beyond the forecast's card, away from the source, one gap further on. */
function beyondCardTop(pane: ForecastPane, forecastBox: LabelCardBox, size: LabelCardSize): number {
  return above(pane.forecast, pane.source)
    ? forecastBox.top - CARD_GAP_PX - size.height
    : forecastBox.top + forecastBox.height + CARD_GAP_PX;
}

/** Whether a point stands above another on the pane: y grows downward, so the higher one has the smaller y. */
function above(point: PanePoint, other: PanePoint): boolean {
  return point.y < other.y;
}

/** The handles a selected forecast offers: one on its source anchor and one on its forecast anchor. */
export function forecastHandles(context: GeometricDrawingContext): GeometricHandle[] {
  const pane = forecastPaneOf(context.host, context.anchors);
  if (pane === undefined) {
    return [];
  }
  return [
    anchorDragHandle(SOURCE_HANDLE_ID, SOURCE_ANCHOR_INDEX, pane.source),
    anchorDragHandle(FORECAST_HANDLE_ID, FORECAST_ANCHOR_INDEX, pane.forecast),
  ];
}
