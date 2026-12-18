import type { IPaneApi, ISeriesPrimitive, Time } from 'lightweight-charts';
import type { IndicatorPanes, OwnPaneGeometry } from '../tools/paneGeometry';
import type { IndicatorPlotSeries } from './indicatorPlotStyles';

export interface IndicatorOwnPane {
  readonly instanceId: string;
  readonly pane: IPaneApi<Time>;
  readonly series: readonly IndicatorPlotSeries[];
  /** null while the frame states none */
  readonly precision: number | null;
}

export interface OwnPaneHooks {
  /** The primitive that paints the tools' labels on that pane's price axis. */
  axisPrimitive(instanceId: string): ISeriesPrimitive<Time>;
  /** An own pane came or went. */
  panesChanged(): void;
}

export interface OwnPaneSource {
  ownPanes(): readonly IndicatorOwnPane[];
}

/** The decimals the library writes values with while a frame names none. */
const DEFAULT_VALUE_DIGITS = 2;

/** A series without points answers null, so each plot gets a say in turn; none answering reads as NaN. */
function firstAnswer(
  series: readonly IndicatorPlotSeries[],
  read: (entry: IndicatorPlotSeries) => number | null,
): number {
  for (const entry of series) {
    const value = read(entry);
    if (value !== null) {
      return value;
    }
  }
  return Number.NaN;
}

export class IndicatorOwnPanes implements IndicatorPanes {
  constructor(
    private readonly source: OwnPaneSource,
    private readonly host: HTMLElement,
  ) {}

  paneIdAt(hostY: number): string | null {
    for (const own of this.source.ownPanes()) {
      const top = this.topOf(own.pane);
      if (top <= hostY && hostY < top + own.pane.getHeight()) {
        return own.instanceId;
      }
    }
    return null;
  }

  geometryOf(paneId: string): OwnPaneGeometry | undefined {
    const own = this.source.ownPanes().find((entry) => entry.instanceId === paneId);
    if (own === undefined) {
      return undefined;
    }
    return {
      top: () => this.topOf(own.pane),
      height: () => own.pane.getHeight(),
      digits: own.precision ?? DEFAULT_VALUE_DIGITS,
      priceToY: (price) => firstAnswer(own.series, (entry) => entry.priceToCoordinate(price)),
      yToPrice: (y) => firstAnswer(own.series, (entry) => entry.coordinateToPrice(y)),
    };
  }

  paneIdOf(pane: IPaneApi<Time>): string | null {
    const own = this.source.ownPanes().find((entry) => entry.pane === pane);
    return own === undefined ? null : own.instanceId;
  }

  private topOf(pane: IPaneApi<Time>): number {
    const element = pane.getHTMLElement();
    if (element === null) {
      return Number.NaN;
    }
    return element.getBoundingClientRect().top - this.host.getBoundingClientRect().top;
  }
}
