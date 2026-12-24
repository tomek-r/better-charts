import type { OpenChart } from './openChart';

/** Hands what one chart reported to every chart of `charts` but the one whose key is `originKey`. */
export function handToOtherCharts(
  charts: readonly OpenChart[],
  originKey: string,
  hand: (chart: OpenChart) => void,
): void {
  for (const chart of charts) {
    if (chart.key !== originKey) {
      hand(chart);
    }
  }
}
