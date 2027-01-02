import type { WatchlistColumn, WatchlistPriceColumn, WatchlistSort } from './watchlistSort';

/** The text and accessible name of one column's heading. */
interface ColumnHeading {
  readonly column: WatchlistColumn;
  readonly text: string;
  readonly name: string;
}

/** Every column heading the table can show, in the order the columns stand. */
const HEADINGS: Record<WatchlistColumn, ColumnHeading> = {
  symbol: { column: 'symbol', text: 'Symbol', name: 'Symbol' },
  last: { column: 'last', text: 'Last', name: 'Last' },
  change: { column: 'change', text: 'Chg', name: 'Change' },
  changePercent: { column: 'changePercent', text: 'Chg%', name: 'Change %' },
};

/** The heading of the symbol column, which is always shown first. */
const SYMBOL_HEADING = HEADINGS.symbol;

/** The name of a heading's sort button: its column's name and, while it holds the sort, the direction. */
function headingName(heading: ColumnHeading, sort: WatchlistSort | undefined): string {
  if (sort?.column !== heading.column) {
    return heading.name;
  }
  return `${heading.name}, sorted ${sort.direction}`;
}

export interface WatchlistColumnHeadingsProps {
  readonly columns: readonly WatchlistPriceColumn[];
  readonly sort: WatchlistSort | undefined;
  readonly onSort: (column: WatchlistColumn) => void;
}

/**
 * The sortable heading row of a watchlist: the symbol heading and one heading per visible price column.
 * A heading names the sort it holds and shows a small arrow for its direction.
 */
export function WatchlistColumnHeadings({ columns, sort, onSort }: WatchlistColumnHeadingsProps) {
  const headings = [SYMBOL_HEADING, ...columns.map((column) => HEADINGS[column])];
  return (
    <div className="watchlist-headings" role="group" aria-label="Sort by">
      {headings.map((heading) => (
        <button
          key={heading.column}
          type="button"
          className="watchlist-heading"
          aria-label={headingName(heading, sort)}
          onClick={() => onSort(heading.column)}
        >
          {heading.text}
          {sort?.column === heading.column ? (
            <span className="watchlist-heading-arrow" aria-hidden="true">
              {sort.direction === 'ascending' ? '\u2191' : '\u2193'}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}
