/**
 * The footprint summary table's pane: a pane of its own holding the table's primitive and the border overlay every
 * own pane draws, fitted to the rows the table shows and removed when the table is hidden.
 */

import type {
  IChartApi,
  IPaneApi,
  IPanePrimitive,
  IPanePrimitivePaneView,
  IPrimitivePaneRenderer,
  Logical,
  Time,
} from 'lightweight-charts';
import type { RenderBar } from '../../bars/renderBar';
import { IndicatorPaneOverlay } from '../../indicators/indicatorPaneOverlay';
import type { VolumeFootprintAppearance } from '../barStyleAppearance';
import type { BarFootprint } from './footprintData';
import { footprintTableColumns, type FootprintTableColumn, type FootprintTableSource } from './footprintTable';
import { FootprintTablePainter, type FootprintTablePaint } from './footprintTablePainter';
import type { FootprintTableRow } from './footprintTableRows';

/** The height one row of the table's pane is fitted to, in css px. */
export const TABLE_ROW_HEIGHT = 18;
/** The height the library's separator between two panes takes, in css px. */
const PANE_SEPARATOR_HEIGHT = 1;
/** The most of the height left for the panes that the table may take, so the chart keeps room for the others. */
const TABLE_HEIGHT_SHARE = 0.5;
/** The label the table's border overlay carries, so it reads as the table's own border. */
const OVERLAY_ARIA_LABEL = 'Footprint summary table';

/** The chart and the data the table reads on every paint. */
export interface FootprintTablePaneSeams {
  readonly chart: IChartApi;
  readonly bars: () => readonly RenderBar[];
  readonly footprintOf: (barTime: number) => BarFootprint | undefined;
  readonly priceDigits: () => number;
  readonly intervalSeconds: () => number;
}

/** One visible column as the test hook reads it: its bar's index and the text of each shown row. */
export interface FootprintTableColumnState {
  readonly index: number;
  readonly texts: Record<string, string> | null;
}

/** What the test hook reads of the shown table. */
export interface FootprintTablePaneState {
  readonly paneIndex: number;
  readonly height: number;
  readonly rows: readonly FootprintTableRow[];
  readonly columns: readonly FootprintTableColumnState[];
}

/** The pane the table draws in, with its primitives, its height watch and the rows it was last fitted for. */
interface ShownTablePane {
  readonly pane: IPaneApi<Time>;
  readonly table: FootprintTablePrimitive;
  readonly overlay: IndicatorPaneOverlay;
  readonly watch: ResizeObserver;
  appearance: VolumeFootprintAppearance;
  rows: number;
}

/** What the chart hands a pane primitive it attaches: the way to ask it for another paint. */
interface PrimitiveAttachment {
  readonly requestUpdate: () => void;
}

/**
 * The pane primitive the chart draws the table through: it holds the library's view list and the paint request it is
 * handed while attached, and builds the table afresh on every paint it is asked for.
 */
class FootprintTablePrimitive implements IPanePrimitive<Time> {
  private readonly painter = new FootprintTablePainter();
  private readonly tablePaint: () => FootprintTablePaint | null;
  private readonly views: readonly IPanePrimitivePaneView[];
  private requestUpdate: (() => void) | null = null;

  constructor(tablePaint: () => FootprintTablePaint | null) {
    this.tablePaint = tablePaint;
    const renderer: IPrimitivePaneRenderer = {
      draw: (target) => {
        const table = this.tablePaint();
        if (table !== null) {
          this.painter.paint(target, table);
        }
      },
    };
    this.views = [{ zOrder: () => 'normal', renderer: () => renderer }];
  }

  // The library caches views by array identity, so the same array comes back every time.
  paneViews(): readonly IPanePrimitivePaneView[] {
    return this.views;
  }

  attached(attachment: PrimitiveAttachment): void {
    this.requestUpdate = attachment.requestUpdate;
  }

  detached(): void {
    this.requestUpdate = null;
  }

  /** Asks the chart for another paint while this primitive is attached to its pane. */
  repaint(): void {
    this.requestUpdate?.();
  }
}

/** Draws the footprint summary table in a pane of its own, kept while the table is shown. */
export class FootprintTablePane {
  private readonly seams: FootprintTablePaneSeams;
  private shown: ShownTablePane | null = null;
  /** The chart element's height the table was last fitted at, so a resize of it refits the table. */
  private lastFitHeight = 0;

  constructor(seams: FootprintTablePaneSeams) {
    this.seams = seams;
  }

  /** Shows the table with `appearance`, adding its pane the first time and refitting it when its rows change. */
  show(appearance: VolumeFootprintAppearance): void {
    const shown = this.shown;
    if (shown === null) {
      this.openPane(appearance);
      return;
    }
    shown.appearance = appearance;
    const rows = appearance.summaryTable.rows.length;
    if (shown.rows !== rows) {
      shown.rows = rows;
      this.fit();
    }
    // A table capped at half the chart keeps its height while its rows change, so the chart may not repaint it.
    shown.table.repaint();
  }

  /** Hides the table: its two primitives, its pane and the watch on the chart's height all go. */
  hide(): void {
    const shown = this.shown;
    if (shown === null) {
      return;
    }
    this.shown = null;
    shown.watch.disconnect();
    shown.pane.detachPrimitive(shown.table);
    shown.pane.detachPrimitive(shown.overlay);
    this.seams.chart.removePane(shown.pane.paneIndex());
  }

  isShown(): boolean {
    return this.shown !== null;
  }

  /** Fits the pane to its rows, sharing the rest of the chart's height among the other panes as it was shared. */
  fit(): void {
    const shown = this.shown;
    if (shown === null) {
      return;
    }
    const chart = this.seams.chart;
    const chartElementHeight = chart.chartElement().clientHeight;
    this.lastFitHeight = chartElementHeight;
    const total = availableHeight(chart, chartElementHeight);
    if (total <= 0) {
      return;
    }
    const height = Math.min(shown.rows * TABLE_ROW_HEIGHT, total * TABLE_HEIGHT_SHARE);
    const others = otherStretchFactor(chart, shown.pane);
    shown.pane.setStretchFactor((others * height) / (total - height));
  }

  /** What the test hook reads of the shown table: its pane, its rows and the text of each visible column. */
  state(): FootprintTablePaneState | null {
    const shown = this.shown;
    if (shown === null) {
      return null;
    }
    const table = this.tablePaint(shown);
    return {
      paneIndex: shown.pane.paneIndex(),
      height: shown.pane.getHeight(),
      rows: table.rows,
      columns: table.columns.map((column) => columnState(column, table.rows)),
    };
  }

  /** Frees the table's pane, as a chart being torn down needs. */
  destroy(): void {
    this.hide();
  }

  /** Adds the table's pane, its two primitives and the watch on the chart's height, then fits it. */
  private openPane(appearance: VolumeFootprintAppearance): void {
    const chart = this.seams.chart;
    const pane = chart.addPane(true);
    const table = new FootprintTablePrimitive(() => this.shownTablePaint());
    pane.attachPrimitive(table);
    const overlay = new IndicatorPaneOverlay(() => chart.options().rightPriceScale.borderColor);
    overlay.element.setAttribute('aria-label', OVERLAY_ARIA_LABEL);
    pane.attachPrimitive(overlay);
    this.shown = {
      pane,
      table,
      overlay,
      watch: this.watchChartHeight(),
      appearance,
      rows: appearance.summaryTable.rows.length,
    };
    this.fit();
  }

  /** Watches the chart element's height while the pane is shown, refitting the table when that height moves. */
  private watchChartHeight(): ResizeObserver {
    const watch = new ResizeObserver(() => this.refitOnChartResize());
    watch.observe(this.seams.chart.chartElement());
    return watch;
  }

  /** Refits the table's pane when the chart element's height changed since the last fit. */
  private refitOnChartResize(): void {
    if (this.seams.chart.chartElement().clientHeight === this.lastFitHeight) {
      return;
    }
    this.fit();
  }

  /** The table's paint model as the primitive reads it, or nothing while the pane is not shown. */
  private shownTablePaint(): FootprintTablePaint | null {
    const shown = this.shown;
    return shown === null ? null : this.tablePaint(shown);
  }

  /** What one paint of the table draws: the visible columns, the shown rows and the chart's colours and spacing. */
  private tablePaint(shown: ShownTablePane): FootprintTablePaint {
    const chart = this.seams.chart;
    const options = chart.options();
    const appearance = shown.appearance;
    return {
      columns: visibleColumns(this.seams, appearance),
      rows: appearance.summaryTable.rows,
      columnCentre: (index) => chart.timeScale().logicalToCoordinate(index as Logical),
      columnWidth: chart.timeScale().options().barSpacing,
      textColor: options.layout.textColor,
      buyShades: appearance.buyShades,
      sellShades: appearance.sellShades,
    };
  }
}

/** The chart's height left for its panes: the time scale and the separators between panes taken off. */
function availableHeight(chart: IChartApi, chartElementHeight: number): number {
  const separators = (chart.panes().length - 1) * PANE_SEPARATOR_HEIGHT;
  return chartElementHeight - chart.timeScale().height() - separators;
}

/** The stretch factors of every pane but `tablePane`, which share the rest of the chart's height between them. */
function otherStretchFactor(chart: IChartApi, tablePane: IPaneApi<Time>): number {
  return chart
    .panes()
    .filter((pane) => pane !== tablePane)
    .reduce((sum, pane) => sum + pane.getStretchFactor(), 0);
}

/** The table's columns for every bar the chart shows, or none while it shows no range. */
function visibleColumns(seams: FootprintTablePaneSeams, appearance: VolumeFootprintAppearance): FootprintTableColumn[] {
  const range = seams.chart.timeScale().getVisibleLogicalRange();
  if (range === null) {
    return [];
  }
  const source: FootprintTableSource = {
    bars: seams.bars(),
    footprintOf: seams.footprintOf,
    values: appearance.values,
    priceDigits: seams.priceDigits(),
    intervalSeconds: seams.intervalSeconds(),
  };
  return footprintTableColumns(source, { from: Math.floor(range.from), to: Math.ceil(range.to) });
}

/** One visible column as the test hook reads it, with the text of each shown row. */
function columnState(column: FootprintTableColumn, rows: readonly FootprintTableRow[]): FootprintTableColumnState {
  const cells = column.cells;
  if (cells === null) {
    return { index: column.index, texts: null };
  }
  const texts: Record<string, string> = {};
  for (const row of rows) {
    texts[row] = cells[row].text;
  }
  return { index: column.index, texts };
}
