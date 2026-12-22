import { PRICE_PANE, type DrawingPaneId } from '../drawings/drawingPaneStore';
import { magnetPrice, type MagnetMode, type MagnetSettings } from './magnet';

/** Where the magnet reads the prices a bar offers: none for a slot without a bar to snap to. */
export interface MagnetPriceSource {
  magnetPrices(slot: number): readonly number[] | undefined;
}

/**
 * Where the magnet reads the prices the indicators of a pane offer at a bar slot, which is the logical index
 * of their series: the values of their visible plots, and none where no visible plot holds a value.
 */
export interface MagnetIndicatorSource {
  visiblePlotValuesAt(paneId: DrawingPaneId, slot: number): readonly number[];
}

/** What the magnet is asked to snap: the bar slot under the pointer, the price there, the pane it is on and
 * the pane's price to y. */
export interface MagnetSnapQuery {
  readonly slot: number | null;
  readonly price: number;
  readonly paneId: DrawingPaneId;
  readonly priceToY: (price: number) => number;
}

/** The pane-scoped geometry the magnet reads a bar slot, the pane and the pane's price scale through. */
export interface MagnetPaneGeometry {
  slotAt(x: number): number | null;
  currentPane(): DrawingPaneId;
  priceToY(price: number): number;
}

/** The price a host's pointer at pane x snaps to. */
export type MagnetPriceAt = (x: number, price: number) => number;

/** How the modifier keys held over a gesture steer the magnet: as saved, inverted, or off. */
export type MagnetKeyHold = 'none' | 'invert' | 'off';

/** The strength an inverted magnet snaps with, whatever strength the saved settings hold. */
const INVERTED_MAGNET_MODE: MagnetMode = 'strong';

/**
 * The settings in force: the saved settings as the held keys change them. Shift switches the magnet off, a
 * held Ctrl or Cmd inverts it, and the saved settings themselves — the indicator choice included — never
 * change.
 */
export function magnetSettingsInForce(saved: MagnetSettings, keyHold: MagnetKeyHold): MagnetSettings {
  if (keyHold === 'off') {
    return { ...saved, enabled: false };
  }
  if (keyHold === 'invert') {
    return invertMagnet(saved);
  }
  return saved;
}

/** The inverted magnet: one that is on switches off, and one that is off works as a strong magnet. */
function invertMagnet(saved: MagnetSettings): MagnetSettings {
  if (saved.enabled) {
    return { ...saved, enabled: false };
  }
  return { ...saved, enabled: true, mode: INVERTED_MAGNET_MODE };
}

/**
 * The drawing magnet: while it is on, a price placed or dragged on a pane snaps to the prices that pane offers
 * at the bar under the pointer — the bar's own prices on the price pane and, while the settings ask for them,
 * the values of the indicator plots shown there. It stays off until the app configures its settings; the
 * modifier keys held over a gesture steer the magnet through the settings in force without changing the saved
 * ones.
 */
export class DrawingMagnet {
  private settings: MagnetSettings | null = null;
  private keyHold: MagnetKeyHold = 'none';

  constructor(
    private readonly barPrices: MagnetPriceSource,
    private readonly indicatorPrices: MagnetIndicatorSource,
  ) {}

  configure(settings: MagnetSettings): void {
    this.settings = settings;
  }

  /** Holds the modifier keys in force, which steer the magnet without changing the settings it was given. */
  setKeyHold(keyHold: MagnetKeyHold): void {
    this.keyHold = keyHold;
  }

  /**
   * The host's magnet answer over one pane-scoped geometry: the price a pointer at pane x snaps to. The
   * geometry is read on every call, so the answer follows the pane the host has open around that call.
   */
  priceAt(geometry: MagnetPaneGeometry): MagnetPriceAt {
    return (x, price) =>
      this.snap({
        slot: geometry.slotAt(x),
        price,
        paneId: geometry.currentPane(),
        priceToY: (value) => geometry.priceToY(value),
      });
  }

  /**
   * The price `price` snaps to at `slot`, which is the price it came in with while the magnet is
   * unconfigured, the settings in force leave it off, the pane offers no candidate price at that slot, or no
   * bar slot lies under the pointer.
   */
  snap({ slot, price, paneId, priceToY }: MagnetSnapQuery): number {
    const saved = this.settings;
    if (saved === null || slot === null) {
      return price;
    }
    const settings = magnetSettingsInForce(saved, this.keyHold);
    if (!settings.enabled) {
      return price;
    }
    const candidates = this.candidatesAt(settings, paneId, slot);
    if (candidates.length === 0) {
      return price;
    }
    return magnetPrice({ price, candidates, mode: settings.mode, priceToY });
  }

  /**
   * The prices `paneId` offers the magnet at `slot`: the bar's own prices on the price pane, and while the
   * settings ask for the indicators the values of the visible plots shown on that pane. The bars' prices come
   * first, so a tie between the two keeps the bar's; an own pane offers its indicator's plots alone.
   */
  private candidatesAt(settings: MagnetSettings, paneId: DrawingPaneId, slot: number): readonly number[] {
    const plotValues = settings.snapToIndicators ? this.indicatorPrices.visiblePlotValuesAt(paneId, slot) : [];
    if (paneId !== PRICE_PANE) {
      return plotValues;
    }
    return [...(this.barPrices.magnetPrices(slot) ?? []), ...plotValues];
  }
}
