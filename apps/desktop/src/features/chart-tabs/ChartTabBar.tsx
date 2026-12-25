import { useShownTabId } from '../open-charts/chartTabs';
import { ChartTabStrip } from './ChartTabStrip';
import './chart-tabs.css';

/**
 * The bar of saved chart groups above the header: one tab per group, the tab the window shows marked as
 * selected. A window with no group on screen draws no bar at all.
 */
export function ChartTabBar() {
  const shownTabId = useShownTabId();
  if (shownTabId === undefined) {
    return null;
  }
  return <ChartTabStrip shownTabId={shownTabId} />;
}
