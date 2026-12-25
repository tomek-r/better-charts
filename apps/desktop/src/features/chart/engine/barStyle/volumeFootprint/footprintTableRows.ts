/**
 * The rows a footprint summary table writes, in the order it writes them, and what each one is called.
 */

/** Every row a summary table can write, the rows a bar's own volume comes first. */
export const FOOTPRINT_TABLE_ROWS = [
  'volume',
  'volumeChange',
  'buy',
  'buyShare',
  'sell',
  'sellShare',
  'delta',
  'deltaShare',
  'sessionDelta',
  'poc',
  'range',
] as const;

/** One row of the summary table. */
export type FootprintTableRow = (typeof FOOTPRINT_TABLE_ROWS)[number];

/** What the table calls each row it writes. */
export const FOOTPRINT_TABLE_ROW_LABELS: Readonly<Record<FootprintTableRow, string>> = {
  volume: 'Volume',
  volumeChange: 'Volume change %',
  buy: 'Buy',
  buyShare: 'Buy %',
  sell: 'Sell',
  sellShare: 'Sell %',
  delta: 'Delta',
  deltaShare: 'Delta %',
  sessionDelta: 'Session CVD',
  poc: 'POC',
  range: 'Range',
};

/** The rows a summary table shows until the reader picks their own. */
export const FOOTPRINT_DEFAULT_TABLE_ROWS: readonly FootprintTableRow[] = [
  'volume',
  'volumeChange',
  'buy',
  'sell',
  'delta',
  'deltaShare',
];
