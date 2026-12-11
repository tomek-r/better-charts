import type {
  CustomData,
  CustomSeriesOptions,
  CustomSeriesWhitespaceData,
  ICustomSeriesPaneView,
  PaneRendererCustomData,
  Time,
} from 'lightweight-charts';
import type { CustomBarRenderer } from './customBarRenderer';

/**
 * The part the custom bar pane views share: one renderer instance, its update forwarding and a fresh copy
 * of the style defaults on every call. A view adds only its priceValueBuilder — the prices the price scale
 * fits to each bar, whose last entry is the bar's current value — and, where its point names different
 * prices, its isWhitespace.
 */
export abstract class CustomBarPaneView<
  Point extends CustomData<Time>,
  Options extends CustomSeriesOptions,
  Renderer extends CustomBarRenderer<Point, Options>,
> implements ICustomSeriesPaneView<Time, Point, Options> {
  protected constructor(
    private readonly barRenderer: Renderer,
    private readonly defaults: Options,
  ) {}

  abstract priceValueBuilder(point: Point): number[];

  /** A bar whose close never arrived draws nothing, so the chart must not fit the scale to it. */
  isWhitespace(point: Point | CustomSeriesWhitespaceData<Time>): point is CustomSeriesWhitespaceData<Time> {
    return !('close' in point);
  }

  renderer(): Renderer {
    return this.barRenderer;
  }

  update(data: PaneRendererCustomData<Time, Point>, options: Options): void {
    this.barRenderer.update(data, options);
  }

  defaultOptions(): Options {
    return { ...this.defaults } as Options;
  }
}
