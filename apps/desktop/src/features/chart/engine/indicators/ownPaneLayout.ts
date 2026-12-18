import type { IChartApi } from 'lightweight-charts';
import type { IndicatorOwnPane, OwnPaneSource } from './indicatorOwnPanes';
import { ownPaneStretchFactor, PRICE_PANE_INDEX } from './indicatorPanes';

/** A saved instance with the height its own pane was saved at, relative to the price pane. */
export interface OwnPanePlacement {
  readonly instanceId: string;
  readonly paneHeight?: number;
}

/**
 * Keeps the panes indicators hold of their own at the heights and in the order the saved indicators give them:
 * the listed panes stand under the price pane in the order of their placements, and the panes no placement lists
 * follow them in the order they already have.
 */
export class OwnPaneLayout {
  private placements: readonly OwnPanePlacement[] = [];

  constructor(
    private readonly chart: IChartApi,
    private readonly source: OwnPaneSource,
  ) {}

  /**
   * Keeps the placements, gives every open pane a placement lists the height it was saved with, then puts the
   * panes in the saved order. Heights are applied here alone because a frame drawn again only restores the order:
   * a separator the user is dragging must not slip out of their hand when a frame is drawn again.
   */
  set(placements: readonly OwnPanePlacement[]): void {
    this.placements = placements;
    this.applyHeights();
    this.restoreOrder();
  }

  /**
   * Stands the open panes under the price pane in the order of the placements, the unlisted ones after them in the
   * order they have now. A pane already at its index is left where it is, so the chart is not told a move it needs
   * not make, and no height is written here.
   */
  restoreOrder(): void {
    const openPanes = this.source.ownPanes();
    for (const [position, own] of this.orderedPanes(openPanes).entries()) {
      this.movePane(own, PRICE_PANE_INDEX + 1 + position);
    }
  }

  private applyHeights(): void {
    for (const own of this.source.ownPanes()) {
      const placement = this.placements.find((candidate) => candidate.instanceId === own.instanceId);
      if (placement === undefined) {
        continue;
      }
      const factor = ownPaneStretchFactor(this.chart, placement.paneHeight);
      if (own.pane.getStretchFactor() !== factor) {
        own.pane.setStretchFactor(factor);
      }
    }
  }

  /** The open panes in the order they should stand: the listed ones as their placements list them, the rest after. */
  private orderedPanes(openPanes: readonly IndicatorOwnPane[]): IndicatorOwnPane[] {
    const listed = this.placements.flatMap((placement) => {
      const own = openPanes.find((candidate) => candidate.instanceId === placement.instanceId);
      return own === undefined ? [] : [own];
    });
    const listedIds = new Set(listed.map((own) => own.instanceId));
    const unlisted = openPanes
      .filter((own) => !listedIds.has(own.instanceId))
      .sort((left, right) => left.pane.paneIndex() - right.pane.paneIndex());
    return [...listed, ...unlisted];
  }

  private movePane(own: IndicatorOwnPane, index: number): void {
    if (own.pane.paneIndex() !== index) {
      own.pane.moveTo(index);
    }
  }
}
