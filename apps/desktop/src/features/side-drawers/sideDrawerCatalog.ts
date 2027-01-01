import type { ReactElement } from 'react';
import { ObjectTreeIcon, TradePanelIcon } from './sideDrawerIcons';

/** The places a drawer can stand in: the trade place beside the chart, the companion place beside the strip. */
export type SideDrawerPlace = 'trade' | 'companion';

export type SideDrawerId = 'tradePanel' | 'objectTree';

/** One drawer's chrome: the table the strip's buttons and the resize handles both read. */
export interface SideDrawerSpec {
  readonly place: SideDrawerPlace;
  readonly label: string;
  readonly resizeLabel: string;
  readonly Icon: () => ReactElement;
}

/** Every drawer by id, in strip display order. The object tree's place later holds the watchlist instead. */
export const SIDE_DRAWERS: Readonly<Record<SideDrawerId, SideDrawerSpec>> = {
  tradePanel: { place: 'trade', label: 'Trade panel', resizeLabel: 'Resize trade panel', Icon: TradePanelIcon },
  objectTree: { place: 'companion', label: 'Object tree', resizeLabel: 'Resize object tree', Icon: ObjectTreeIcon },
};

/** The strip's buttons, in display order. */
export const SIDE_DRAWER_ORDER: readonly SideDrawerId[] = ['tradePanel', 'objectTree'];

/** The other place: the one whose open panel shares the chart's width with this place's panel. */
export function otherSideDrawerPlace(place: SideDrawerPlace): SideDrawerPlace {
  return place === 'trade' ? 'companion' : 'trade';
}

/** A copy of a per-place record with `place`'s entry replaced, leaving the other place as it is. */
export function withPlaceEntry<T>(
  entries: Readonly<Record<SideDrawerPlace, T>>,
  place: SideDrawerPlace,
  value: T,
): Record<SideDrawerPlace, T> {
  const next = { ...entries };
  next[place] = value;
  return next;
}
