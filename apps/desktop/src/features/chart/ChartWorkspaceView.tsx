import { SettingsIcon } from '../../shared/ui/icons/sharedIcons';
import { ChartTitle } from './header/ChartTitle';
import { ChartQuotes } from './header/ChartQuotes';
import { ChartTimeframes } from './timeframes/ChartTimeframes';
import { IndicatorsButton } from '../indicators/IndicatorsButton';
import { ChartBarStyleMenu } from './barStyleMenu/ChartBarStyleMenu';
import { ChartTimeZoneControl } from './timeZone/ChartTimeZoneControl';
import { ChartDateRangeBar } from './dateRange/ChartDateRangeBar';
import { useAnyOpenChartHasSavedBars, useNoOpenChartDrawn } from './useChartDrawn';
import { ChartHistoryButtons } from './history/ChartHistoryButtons';
import { ChartGrid } from '../open-charts/chart-grid/ChartGrid';
import { ChartLayoutMenu } from '../open-charts/layoutMenu/ChartLayoutMenu';
import { ChartSettingsDialogHost, useOpenChartSettings } from './chartSettings/dialog/ChartSettingsDialogHost';

/** The chart's settings, in the dialog the chart's own menu and its scales menu open. */
function ChartSettingsHeaderButton() {
  const openChartSettings = useOpenChartSettings();
  return (
    <button
      type="button"
      className="chart-header-button chart-header-icon-button"
      aria-label="Settings"
      title="Settings"
      onClick={() => openChartSettings()}
    >
      <SettingsIcon className="chart-header-icon" />
    </button>
  );
}

/** The buttons at the far right of the chart header: the layout menu and the chart's settings dialog. */
function ChartHeaderEndButtons() {
  return (
    <div className="chart-header-end">
      <ChartLayoutMenu />
      <ChartSettingsHeaderButton />
    </div>
  );
}

function chartSectionClassName(waiting: boolean, savedBarsOnly: boolean): string {
  if (waiting) {
    return 'chart-section chart-section-waiting';
  }
  if (savedBarsOnly) {
    return 'chart-section chart-section-saved-bars';
  }
  return 'chart-section';
}

/**
 * The chart card: its header, the grid the window's open charts draw in, and the footer under them. The header and
 * the footer stay only while some open chart draws, since a window with nothing drawn has no chart to head.
 */
export function ChartWorkspaceView() {
  const noChartDrawn = useNoOpenChartDrawn();
  const anySavedBars = useAnyOpenChartHasSavedBars();
  const showingSavedBarsOnly = noChartDrawn && anySavedBars;
  const sectionWaiting = noChartDrawn && !anySavedBars;
  return (
    <ChartSettingsDialogHost>
      <div className="chart-workspace">
        <section className={chartSectionClassName(sectionWaiting, showingSavedBarsOnly)}>
          <div className="chart-heading">
            <ChartTitle />
            <ChartQuotes />
          </div>
          <div className="chart-header-tools" inert={showingSavedBarsOnly}>
            <ChartTimeframes />
            <ChartBarStyleMenu />
            <IndicatorsButton />
            <ChartHistoryButtons />
            <ChartHeaderEndButtons />
          </div>
          <ChartGrid />
        </section>
        <div className="chart-footer" inert={showingSavedBarsOnly}>
          <ChartDateRangeBar />
          <ChartTimeZoneControl />
        </div>
      </div>
    </ChartSettingsDialogHost>
  );
}
