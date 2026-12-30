import type { OverlayGrab, TradingChipKind } from './tradingOverlayGestures';

/** The hint the chart host shows while the pointer rests on each trading chip. */
const CHIP_HINTS: Readonly<Record<TradingChipKind, string>> = {
  posClose: 'Close position',
  posPartial: 'Close part of position',
  posReverse: 'Reverse position',
  orderCancel: 'Cancel order',
  slClear: 'Remove stop loss',
  tpClear: 'Remove take profit',
};

/** The hint of the chip a grab points at; null for a draggable line or no grab. */
export function chipHintFor(grab: OverlayGrab | null): string | null {
  if (!grab || grab.kind === 'line') {
    return null;
  }
  return CHIP_HINTS[grab.kind];
}

/** Writes the chip hint into the host's native title, touching the DOM only when the hint changes. */
export function showChipHint(host: HTMLElement, hint: string | null): void {
  if (host.getAttribute('title') === hint) {
    return;
  }
  if (hint === null) {
    host.removeAttribute('title');
    return;
  }
  host.setAttribute('title', hint);
}
