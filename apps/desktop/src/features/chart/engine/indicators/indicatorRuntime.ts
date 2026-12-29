/**
 * The indicators attached to one chart: the engine feeds them every bar they need and
 * never imports a concrete indicator or the registry they are registered in.
 */
import type { ISeriesApi } from 'lightweight-charts';
import { isPositiveFinite } from '../../../../shared/finiteNumber';
import type { RenderBar } from '../bars/renderBar';
import type { SettingValues } from '../settings/settingInputs';
import { resolveSettingValues } from '../settings/settingsSchema';
import {
  indicatorWarmupBars,
  type ChartIndicator,
  type ChartIndicatorDefinition,
  type ChartIndicatorOutlet,
  type HistoryReplacedOptions,
} from './indicatorContract';
import { indicatorDisplayOf, indicatorSettingsSchema } from './indicatorDisplaySettings';
import type { IndicatorFrame } from './indicatorFrame';
import type { IndicatorLayer, IndicatorZOrders } from './indicatorLayer';
import type { IndicatorSeriesSource } from './indicatorSeriesSource';
import type { IndicatorTickSource } from './indicatorTickSource';
import type { OwnPanePlacement } from './ownPaneLayout';

export interface AttachedIndicatorState {
  readonly instanceId: string;
  readonly definitionId: string;
  readonly settings: SettingValues;
  readonly hidden: boolean;
}

interface AttachedIndicator {
  readonly definition: ChartIndicatorDefinition;
  readonly indicator: ChartIndicator;
  /** The height of its own pane relative to the price pane, as it was saved; undefined until the user resized it. */
  readonly paneHeight: number | undefined;
  settings: SettingValues;
  hidden: boolean;
}

export class IndicatorRuntime {
  private readonly attached = new Map<string, AttachedIndicator>();
  /** Whether every attached indicator is hidden at once, on top of each indicator's own hidden flag. */
  private allHidden = false;

  constructor(
    private readonly layer: IndicatorLayer,
    private readonly definitions: readonly ChartIndicatorDefinition[],
    private readonly bars: () => readonly RenderBar[],
    /** The chart's own timeframe, which its indicators are told their bars are of. */
    private readonly timeframe: () => string,
    /** Called after the attached indicators changed, so the legend rows and the history follow. */
    private readonly changed: () => void,
    private readonly priceSeries: ISeriesApi<'Candlestick'>,
    /** Another timeframe's candles, which an indicator reads through this chart; undefined without a bridge. */
    private readonly seriesSource?: IndicatorSeriesSource,
    /** The chart symbol's raw ticks, which an indicator reads through this chart; undefined without a bridge. */
    private readonly tickSource?: IndicatorTickSource,
    /**
     * Called after a live bar or a pushed update frame changed only the drawn values, so the legend rewrites
     * the values already shown instead of running the whole attached-state refresh; omitted calls `changed`.
     */
    private readonly valuesChanged?: () => void,
  ) {}

  /**
   * Attaches `definitionId` as `instanceId`, replacing one already attached; false when unknown. `paneHeight`
   * is the height its own pane was saved with, relative to the price pane, and is left out while it has none.
   */
  attach(instanceId: string, definitionId: string, stored: unknown, paneHeight?: number): boolean {
    const definition = this.definitions.find((candidate) => candidate.id === definitionId);
    if (!definition) {
      return false;
    }
    // A replaced indicator is disposed like a detached one, so it releases what it holds.
    this.detach(instanceId);
    const entry: AttachedIndicator = {
      definition,
      indicator: new definition.indicatorClass(),
      paneHeight,
      settings: resolveSettingValues(indicatorSettingsSchema(definition), stored),
      hidden: false,
    };
    this.attached.set(instanceId, entry);
    entry.indicator.connect?.(this.outletOf(instanceId, entry));
    if (this.isOffChart(entry)) {
      // An indicator attached while every indicator is hidden at once starts off the chart.
      entry.indicator.setHidden?.(true);
    }
    this.reload(instanceId, entry);
    this.changed();
    return true;
  }

  /** Detaches the indicator `instanceId`; an unknown id does nothing. */
  detach(instanceId: string): void {
    const entry = this.attached.get(instanceId);
    if (!entry) {
      return;
    }
    // `chart.removeSeries` fires `crosshairMove` synchronously, so `attached` must drop the id before detaching.
    this.attached.delete(instanceId);
    entry.indicator.dispose?.();
    this.layer.remove(instanceId);
    this.changed();
  }

  /** Resolves `stored` again and reloads `instanceId`; an unknown id does nothing. */
  setSettings(instanceId: string, stored: unknown): void {
    const entry = this.attached.get(instanceId);
    if (!entry) {
      return;
    }
    entry.settings = resolveSettingValues(indicatorSettingsSchema(entry.definition), stored);
    this.reload(instanceId, entry);
    this.changed();
  }

  /**
   * Hides or shows `instanceId` without reloading it; an unknown id or an unchanged state does nothing.
   * The indicator's own flag is stored either way, while the chart-wide switch keeps it off the chart.
   */
  setHidden(instanceId: string, hidden: boolean): void {
    const entry = this.attached.get(instanceId);
    if (!entry || entry.hidden === hidden) {
      return;
    }
    const wasOffChart = this.isOffChart(entry);
    entry.hidden = hidden;
    if (this.isOffChart(entry) !== wasOffChart) {
      entry.indicator.setHidden?.(hidden);
      this.layer.setHidden(instanceId, hidden);
    }
    this.changed();
  }

  /**
   * Hides or shows every attached indicator at once, on top of each indicator's own hidden flag, which
   * stays as it was; an unchanged switch does nothing.
   */
  setAllHidden(hidden: boolean): void {
    if (this.allHidden === hidden) {
      return;
    }
    this.allHidden = hidden;
    for (const [instanceId, entry] of this.attached) {
      // An indicator its own flag hides was off the chart already, so neither it nor its layer is told.
      if (entry.hidden) {
        continue;
      }
      entry.indicator.setHidden?.(hidden);
      this.layer.setHidden(instanceId, hidden);
    }
    this.changed();
  }

  /**
   * Paints the attached indicators at the heights the settings give them; the layer hands those heights to the price
   * pane, which merges them with the drawings' heights. An indicator reloaded later keeps the place its height gives
   * it.
   */
  setPaintOrder(zOrders: IndicatorZOrders): void {
    this.layer.setPaintOrder(zOrders);
  }

  /**
   * Gives the open own panes the heights and the order the saved indicators carry, so a pane whose indicator is
   * shown again takes the height it was saved with and its saved place among the panes.
   */
  setPaneLayout(placements: readonly OwnPanePlacement[]): void {
    this.layer.setPaneLayout(placements);
  }

  /** A whole new history replaced the series: every attached indicator is told so, then loads again. */
  historyReplaced(options?: HistoryReplacedOptions): void {
    for (const entry of this.attached.values()) {
      entry.indicator.historyReplaced?.(options);
    }
    this.historyChanged();
  }

  /**
   * Loads every attached indicator again over the bars it holds now: after an older page, or after a new
   * history once its indicators were told.
   */
  historyChanged(): void {
    for (const [instanceId, entry] of this.attached) {
      this.reload(instanceId, entry);
    }
    this.changed();
  }

  /** Hands the live bar to every attached indicator, each of which keeps its own state. */
  barChanged(bar: RenderBar): void {
    for (const [instanceId, entry] of this.attached) {
      this.layer.update(instanceId, entry.indicator.update(bar, entry.settings));
    }
    (this.valuesChanged ?? this.changed)();
  }

  /** The settings `instanceId` is attached with, or undefined while it is not attached. */
  settingsOf(instanceId: string): SettingValues | undefined {
    return this.attached.get(instanceId)?.settings;
  }

  /** The newest bar changed or a new one opened: hands that bar to every attached indicator. */
  liveBarChanged(): void {
    const bar = this.bars().at(-1);
    if (!bar) {
      return;
    }
    this.barChanged(bar);
  }

  /** An older page widened the history: every attached indicator loads again; returns `added`. */
  olderBarsAdded(added: number): number {
    if (added > 0) {
      this.historyChanged();
    }
    return added;
  }

  /**
   * The warm-up the first history request must add to the pane's own window: the deepest lookback among the
   * attached indicators, each read with the settings it holds. An indicator hidden by its own flag draws
   * nothing, so it needs no bars of its own; one the chart-wide switch hides keeps its warm-up, so showing
   * every indicator again needs no reload. An indicator whose lookback the host cannot know warms up the
   * host default.
   */
  warmupBars(): number {
    let warmup = 0;
    for (const entry of this.attached.values()) {
      if (entry.hidden) {
        continue;
      }
      const needed = indicatorWarmupBars(entry.indicator, entry.settings);
      if (isPositiveFinite(needed)) {
        warmup = Math.max(warmup, Math.ceil(needed));
      }
    }
    return warmup;
  }

  /**
   * Every attached indicator in attach order, with its resolved settings, as plain copies; `hidden` is the
   * indicator's own flag, whatever the chart-wide switch says.
   */
  attachedState(): AttachedIndicatorState[] {
    return [...this.attached].map(([instanceId, entry]) => ({
      instanceId,
      definitionId: entry.definition.id,
      settings: { ...entry.settings },
      hidden: entry.hidden,
    }));
  }

  /** Detaches every attached indicator. */
  destroy(): void {
    for (const instanceId of [...this.attached.keys()]) {
      this.detach(instanceId);
    }
  }

  /** What `instanceId` pushes frames through; it stops drawing once this entry is detached or replaced. */
  private outletOf(instanceId: string, entry: AttachedIndicator): ChartIndicatorOutlet {
    return {
      showFrame: (frame) => {
        this.drawWhileAttached(instanceId, entry, () => this.showFrameOf(instanceId, entry, frame));
      },
      updateFrame: (frame) => {
        this.drawWhileAttached(
          instanceId,
          entry,
          () => this.layer.update(instanceId, frame),
          this.valuesChanged ?? this.changed,
        );
      },
      priceSeries: this.priceSeries,
      seriesSource: this.seriesSource,
      tickSource: this.tickSource,
    };
  }

  /** Draws a frame an indicator handed over, unless that indicator has been detached or replaced. */
  private drawWhileAttached(
    instanceId: string,
    entry: AttachedIndicator,
    draw: () => void,
    notify: () => void = this.changed,
  ): void {
    if (this.attached.get(instanceId) !== entry) {
      return;
    }
    draw();
    notify();
  }

  /** Loads the whole history into `instanceId` and draws the frame that comes back, in the indicator's pane. */
  private reload(instanceId: string, entry: AttachedIndicator): void {
    this.showFrameOf(instanceId, entry, entry.indicator.load(this.bars(), entry.settings, this.timeframe()));
  }

  /** Draws a whole frame in the indicator's pane. */
  private showFrameOf(instanceId: string, entry: AttachedIndicator, frame: IndicatorFrame): void {
    this.layer.show(instanceId, frame, entry.definition.pane, {
      priceLabelsVisible: indicatorDisplayOf(entry.settings).labelsOnPriceScale,
      paneHeight: entry.paneHeight,
    });
    if (this.isOffChart(entry)) {
      // A new frame is drawn visible, so an indicator off the chart has to be hidden again after every reload.
      this.layer.setHidden(instanceId, true);
    }
  }

  /** Whether the indicator is off the chart: hidden by its own flag, or every indicator hidden at once. */
  private isOffChart(entry: AttachedIndicator): boolean {
    return entry.hidden || this.allHidden;
  }
}
