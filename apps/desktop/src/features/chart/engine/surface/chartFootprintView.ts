import type { IChartApi } from 'lightweight-charts';
import type { BarSeriesController } from '../bars/barSeriesController';
import type { BarStyleAppearance } from '../barStyle/barStyleAppearance';
import type { BarFootprint } from '../barStyle/volumeFootprint/footprintData';
import { FootprintTablePane, type FootprintTablePaneState } from '../barStyle/volumeFootprint/footprintTablePane';
import { FootprintNotice, footprintNoticeText, type FootprintNotices } from '../legend/footprintNotice';
import { HeldFootprints } from './heldFootprints';

/** The one pane the summary table takes while it is shown. */
const SHOWN_TABLE_PANE_COUNT = 1;

/**
 * Everything the footprint bar style asks of the chart surface: the footprints the host published for the
 * bars it read whole, which the bar series paints its columns from, the legend notice of the ticks the
 * footprints only partly cover, and the summary table's own pane. The controller owns one, so the style's
 * setters leave it.
 */
export class ChartFootprintView {
  // What the footprint ticks do not cover; hidden while the host read every bar whole.
  private readonly notice: FootprintNotice;
  // The summary table's pane, shown while the style, its table and the bars all ask for it.
  private readonly table: FootprintTablePane;
  // The footprints the host publishes, drawn at once while the chart is visible and held while it is hidden.
  private readonly heldFootprints: HeldFootprints;
  // The text the notice last wrote, so a report the legend already carries costs it no write.
  private noticeText = '';
  // The appearance the host last set, whose summary table settings decide whether the table shows.
  private appearance: BarStyleAppearance | null = null;
  private barsHidden = false;

  /**
   * Puts the notice beside `container`, the legend's OHLC readout, and writes its dates with `timeLabel`,
   * the chart's own time format, so it reads like the axis and the pointer. `chart` places the summary
   * table's own pane, `barSeries` receives the footprints and holds what the table reads, and `isRemoved`
   * keeps every write off a controller that is already torn down.
   */
  constructor(
    container: HTMLElement,
    chart: IChartApi,
    private readonly timeLabel: (atMs: number) => string,
    private readonly barSeries: BarSeriesController,
    private readonly isRemoved: () => boolean,
  ) {
    this.notice = new FootprintNotice(container);
    this.table = new FootprintTablePane({
      chart,
      bars: () => barSeries.bars,
      footprintOf: (barTime) => barSeries.footprintOf(barTime),
      priceDigits: () => barSeries.pricePrecision,
      intervalSeconds: () => barSeries.intervalSeconds,
    });
    this.heldFootprints = new HeldFootprints({
      footprints: (footprints) => this.drawFootprints(footprints),
      formingFootprint: (footprint) => this.drawFormingFootprint(footprint),
    });
  }

  /**
   * Draws the footprints the host published for the bars it read whole: the footprint style paints each
   * bar's columns from them, and every other style is left alone. A republish of the same footprints
   * draws nothing new, so it reaches the series no further than the map it already holds. While the chart
   * is hidden they are held until the chart is shown again.
   */
  setFootprints(footprints: readonly BarFootprint[]): void {
    this.heldFootprints.footprints(footprints);
  }

  /**
   * Draws the footprint the host republished for its forming bar. The forming bar is the newest of the
   * window, so the bar series writes that one point rather than every bar's columns again. While the chart
   * is hidden it is held beside the footprints already held.
   */
  setFormingFootprint(footprint: BarFootprint): void {
    this.heldFootprints.formingFootprint(footprint);
  }

  /** Draws the footprints held while the chart was hidden, once the chart is on screen again. */
  setVisible(visible: boolean): void {
    this.heldFootprints.setVisible(visible);
  }

  /** The legend notice of the newest bar the host read only part way in, hidden once it reads one whole. */
  setNotices(notices: FootprintNotices): void {
    if (this.isRemoved()) {
      return;
    }
    const text = footprintNoticeText(notices, this.timeLabel);
    if (text === this.noticeText) {
      // Writing the text the legend already shows would take the notice out and put it back for no new paint:
      // the DOM write re-lays the legend out, which the chart answers with a whole repaint.
      return;
    }
    this.noticeText = text;
    this.notice.set(notices, this.timeLabel);
  }

  /** Shows the summary table while `appearance` asks for it and the bars are drawn, or hides it. */
  setAppearance(appearance: BarStyleAppearance): void {
    if (this.isRemoved()) {
      return;
    }
    this.appearance = appearance;
    this.syncTable();
  }

  /** Shows the summary table while the bars are drawn, or hides it with them. */
  setBarsHidden(hidden: boolean): void {
    if (this.isRemoved()) {
      return;
    }
    this.barsHidden = hidden;
    this.syncTable();
  }

  /** Fits the summary table's pane to its rows after the chart's own panes changed. */
  fitTable(): void {
    if (this.isRemoved()) {
      return;
    }
    this.table.fit();
  }

  /** How many panes the summary table takes: one while it is shown and none otherwise. */
  tablePaneCount(): number {
    if (this.isRemoved()) {
      return 0;
    }
    return this.table.isShown() ? SHOWN_TABLE_PANE_COUNT : 0;
  }

  /** The summary table as the test hook reads it, or null while it is hidden. */
  summaryTable(): FootprintTablePaneState | null {
    if (this.isRemoved()) {
      return null;
    }
    return this.table.state();
  }

  destroy(): void {
    this.table.destroy();
    this.notice.destroy();
  }

  /** Shows the summary table while the style, its table and the bars all ask for it, or hides it. */
  private syncTable(): void {
    const appearance = this.appearance;
    if (
      this.barsHidden ||
      appearance === null ||
      appearance.style !== 'volumeFootprint' ||
      !appearance.summaryTable.visible ||
      appearance.summaryTable.rows.length === 0
    ) {
      this.table.hide();
      return;
    }
    this.table.show(appearance);
  }

  /** Draws a whole set of footprints, unless the chart is already torn down. */
  private drawFootprints(footprints: readonly BarFootprint[]): void {
    if (this.isRemoved()) {
      return;
    }
    this.barSeries.setFootprints(footprints);
  }

  /** Draws one forming bar's footprint, unless the chart is already torn down. */
  private drawFormingFootprint(footprint: BarFootprint): void {
    if (this.isRemoved()) {
      return;
    }
    this.barSeries.setFormingFootprint(footprint);
  }
}
