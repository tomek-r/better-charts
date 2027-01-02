import type { DropEdge, DropIndicator } from '../../shared/ui/reorder/rowDropTarget';
import type { WatchlistEntry } from './watchlists';

/** One section row of a list. */
type SectionRow = Extract<WatchlistEntry, { readonly kind: 'section' }>;

/** The key a row is addressed by: a symbol by its symbol, a section by its title. */
export function entryKey(entry: WatchlistEntry): string {
  return entry.kind === 'symbol' ? `symbol:${entry.symbol}` : `section:${entry.title}`;
}

/** The rows on screen: a folded section keeps its heading and hides the symbols it heads. */
export function visibleEntries(entries: readonly WatchlistEntry[]): readonly WatchlistEntry[] {
  const visible: WatchlistEntry[] = [];
  let isHidden = false;
  for (const entry of entries) {
    if (entry.kind === 'section') {
      isHidden = entry.isCollapsed;
    } else if (isHidden) {
      continue;
    }
    visible.push(entry);
  }
  return visible;
}

/**
 * Where a row dragged over the visible rows lands: a symbol on the hovered row's edge, a section beside the
 * whole section it hovers, and after the heading-less rows when it hovers above every section.
 */
export function landingAt(rows: readonly WatchlistEntry[], fromIndex: number, hovered: DropIndicator): DropIndicator {
  if (rows[fromIndex]?.kind !== 'section') {
    return hovered;
  }
  const heading = sectionHeadingFrom(rows, hovered.index, -1);
  if (heading === undefined) {
    const headingLessRows = sectionHeadingFrom(rows, 0, 1) ?? rows.length;
    return { index: headingLessRows - 1, edge: 'after' };
  }
  if (hovered.index < fromIndex) {
    return { index: heading, edge: 'before' };
  }
  return { index: sectionEnd(rows, heading), edge: 'after' };
}

/**
 * Where one keyboard step puts the dragged row of the visible rows, or undefined when the step leaves the
 * list: a symbol on its neighbour's edge, a section before the previous section or after the next one.
 */
export function keyboardLanding(
  rows: readonly WatchlistEntry[],
  fromIndex: number,
  step: 1 | -1,
): DropIndicator | undefined {
  const dragged = rows[fromIndex];
  if (dragged === undefined) {
    return undefined;
  }
  if (dragged.kind === 'symbol') {
    return neighbourLanding(rows, fromIndex + step, step);
  }
  return step === 1 ? nextSectionLanding(rows, fromIndex) : previousSectionLanding(rows, fromIndex);
}

/** A symbol lands after the row below it or before the row above it; no row there is the end. */
function neighbourLanding(rows: readonly WatchlistEntry[], index: number, step: 1 | -1): DropIndicator | undefined {
  if (rows[index] === undefined) {
    return undefined;
  }
  return { index, edge: step === 1 ? 'after' : 'before' };
}

/** A section lands before the previous section's heading, and nowhere when no section precedes it. */
function previousSectionLanding(rows: readonly WatchlistEntry[], fromIndex: number): DropIndicator | undefined {
  const heading = sectionHeadingFrom(rows, fromIndex - 1, -1);
  return heading === undefined ? undefined : { index: heading, edge: 'before' };
}

/** A section lands after the next section's last visible row, and nowhere when no section follows it. */
function nextSectionLanding(rows: readonly WatchlistEntry[], fromIndex: number): DropIndicator | undefined {
  const heading = sectionHeadingFrom(rows, fromIndex + 1, 1);
  return heading === undefined ? undefined : { index: sectionEnd(rows, heading), edge: 'after' };
}

/**
 * The rows with the row keyed `movedKey` moved to the `edge` of the row keyed `targetKey`: a symbol moves
 * alone, a section takes every row it heads along, hidden ones too. The rows given are answered when the
 * move changes nothing or either key is not in them.
 */
export function movedEntry(
  entries: readonly WatchlistEntry[],
  movedKey: string,
  targetKey: string,
  edge: DropEdge,
): readonly WatchlistEntry[] {
  const moved = entries.find((entry) => entryKey(entry) === movedKey);
  const target = entries.find((entry) => entryKey(entry) === targetKey);
  if (moved === undefined || target === undefined) {
    return entries;
  }
  const movedStart = entries.indexOf(moved);
  const movedEnd = moved.kind === 'section' ? sectionEnd(entries, movedStart) : movedStart;
  const targetPosition = landingPosition(entries, moved, entries.indexOf(target), edge);
  const liftAt = liftedIndex(movedStart, movedEnd, targetPosition);
  if (liftAt === undefined || liftAt === movedStart) {
    return entries;
  }
  const movedRows = entries.slice(movedStart, movedEnd + 1);
  const rest = [...entries.slice(0, movedStart), ...entries.slice(movedEnd + 1)];
  const rows = [...rest.slice(0, liftAt), ...movedRows, ...rest.slice(liftAt)];
  const receiver = moved.kind === 'symbol' ? sectionHeadingFrom(entries, targetPosition - 1, -1) : undefined;
  return openingReceiver(entries, rows, receiver);
}

/** Where the landing indicator points in the entries: before a row, or after the whole section it names. */
function landingPosition(
  entries: readonly WatchlistEntry[],
  moved: WatchlistEntry,
  targetIndex: number,
  edge: DropEdge,
): number {
  if (edge === 'before') {
    return targetIndex;
  }
  if (moved.kind === 'symbol') {
    return targetIndex + 1;
  }
  const owner = sectionHeadingFrom(entries, targetIndex, -1);
  return (owner === undefined ? targetIndex : sectionEnd(entries, owner)) + 1;
}

/** Where the lifted rows go among the rows left behind, or undefined when they stay inside themselves. */
function liftedIndex(movedStart: number, movedEnd: number, targetPosition: number): number | undefined {
  if (targetPosition <= movedStart) {
    return targetPosition;
  }
  if (targetPosition > movedEnd) {
    return targetPosition - (movedEnd - movedStart + 1);
  }
  return undefined;
}

/**
 * The rows with the section at `receiver` opened: a folded section receiving a symbol must show it, so no
 * row disappears from view.
 */
function openingReceiver(
  source: readonly WatchlistEntry[],
  rows: readonly WatchlistEntry[],
  receiver: number | undefined,
): readonly WatchlistEntry[] {
  const section = receiver === undefined ? undefined : source[receiver];
  if (section === undefined || section.kind !== 'section' || !section.isCollapsed) {
    return rows;
  }
  const key = entryKey(section);
  return rows.map((entry) =>
    entry.kind === 'section' && entryKey(entry) === key ? { ...entry, isCollapsed: false } : entry,
  );
}

/** The rows with a section of `title`, unfolded, appended as the last entry. */
export function withSection(entries: readonly WatchlistEntry[], title: string): readonly WatchlistEntry[] {
  return [...entries, { kind: 'section', title, isCollapsed: false }];
}

/** The rows without the section `title`: its symbols keep their place, under the section above them. */
export function withoutSection(entries: readonly WatchlistEntry[], title: string): readonly WatchlistEntry[] {
  const index = entries.findIndex((entry) => isSectionTitled(entry, title));
  if (index < 0) {
    return entries;
  }
  const remaining = [...entries.slice(0, index), ...entries.slice(index + 1)];
  if (entries[index + 1]?.kind !== 'symbol') {
    return remaining;
  }
  return openingReceiver(entries, remaining, sectionHeadingFrom(entries, index - 1, -1));
}

/** The rows with the section `title` named `nextTitle`, or the rows given when nothing changes. */
export function withSectionTitle(
  entries: readonly WatchlistEntry[],
  title: string,
  nextTitle: string,
): readonly WatchlistEntry[] {
  return replacingSection(entries, title, (section) =>
    section.title === nextTitle ? undefined : { ...section, title: nextTitle },
  );
}

/** The rows with the section `title` folded or unfolded, or the rows given when it already is. */
export function withSectionFolded(
  entries: readonly WatchlistEntry[],
  title: string,
  isCollapsed: boolean,
): readonly WatchlistEntry[] {
  return replacingSection(entries, title, (section) =>
    section.isCollapsed === isCollapsed ? undefined : { ...section, isCollapsed },
  );
}

/** The rows with the section `title` changed by `change`, or the rows given when it stays as it is. */
function replacingSection(
  entries: readonly WatchlistEntry[],
  title: string,
  change: (section: SectionRow) => SectionRow | undefined,
): readonly WatchlistEntry[] {
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (entry?.kind !== 'section' || entry.title !== title) {
      continue;
    }
    const replacement = change(entry);
    if (replacement === undefined) {
      return entries;
    }
    return [...entries.slice(0, index), replacement, ...entries.slice(index + 1)];
  }
  return entries;
}

/**
 * The rows with `symbol` appended, or the very rows given when the list holds it already: a symbol added
 * twice is still one row, and a section it joins opens so the symbol stays in view.
 */
export function withSymbol(entries: readonly WatchlistEntry[], symbol: string): readonly WatchlistEntry[] {
  if (entries.some((entry) => entry.kind === 'symbol' && entry.symbol === symbol)) {
    return entries;
  }
  const appended: readonly WatchlistEntry[] = [...entries, { kind: 'symbol', symbol }];
  return openingReceiver(entries, appended, sectionHeadingFrom(entries, entries.length - 1, -1));
}

/** Whether `entry` is the section titled `title`. */
function isSectionTitled(entry: WatchlistEntry, title: string): boolean {
  return entry.kind === 'section' && entry.title === title;
}

/**
 * The nearest section heading from row `start` on, `step` rows at a time: a negative step searches upward
 * and a positive one downward, and a list holding no such section answers undefined.
 */
function sectionHeadingFrom(rows: readonly WatchlistEntry[], start: number, step: 1 | -1): number | undefined {
  for (let row = start; row >= 0 && row < rows.length; row += step) {
    if (rows[row]?.kind === 'section') {
      return row;
    }
  }
  return undefined;
}

/** The last row the section heading at `heading` owns, the rows it hides or shows included. */
function sectionEnd(entries: readonly WatchlistEntry[], heading: number): number {
  let end = heading;
  while (entries[end + 1]?.kind === 'symbol') {
    end += 1;
  }
  return end;
}
