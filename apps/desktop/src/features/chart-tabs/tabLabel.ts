import type { ChartGroup } from '../chart-groups/chartGroups';

/** What a tab reads as while it has neither a name nor a symbol to show. */
export const NEW_TAB_LABEL = 'New chart';

/** Between the symbol a tab reads as and how many panes its layout splits into. */
const PANE_COUNT_MARK = ' · ';

/** The symbol `accountKey` last showed the chart `group` shows, absent for no account or no saved selection. */
function savedSymbolOf(group: ChartGroup, accountKey: string | undefined): string | undefined {
  if (accountKey === undefined) {
    return undefined;
  }
  const shownChart = group.charts.find((chart) => chart.chartId === group.activeChartId);
  return shownChart?.selections.get(accountKey)?.symbol;
}

/** The symbol a tab reads as: the live one while the window draws that chart, else the saved one. */
function symbolOf(
  group: ChartGroup,
  liveSymbol: string | undefined,
  accountKey: string | undefined,
): string | undefined {
  if (liveSymbol !== undefined && liveSymbol !== '') {
    return liveSymbol;
  }
  return savedSymbolOf(group, accountKey);
}

/**
 * What `group`'s tab reads as: its own name when it has one, else the symbol it shows — the live symbol for the
 * tab on screen, the saved symbol of `accountKey` for the others — carrying how many panes a split layout has,
 * and the placeholder of a tab with no symbol at all.
 */
export function tabLabel(group: ChartGroup, liveSymbol: string | undefined, accountKey: string | undefined): string {
  const name = group.name?.trim();
  if (name !== undefined && name !== '') {
    return name;
  }
  const symbol = symbolOf(group, liveSymbol, accountKey);
  if (symbol === undefined) {
    return NEW_TAB_LABEL;
  }
  // A group keeps the charts its layout hides, so the panes its layout splits into count, never its charts.
  const paneCount = group.layout.paneCount;
  return paneCount > 1 ? `${symbol}${PANE_COUNT_MARK}${paneCount}` : symbol;
}
