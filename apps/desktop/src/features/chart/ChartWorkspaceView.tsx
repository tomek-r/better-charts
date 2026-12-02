import { ChartTitle } from './header/ChartTitle';
import { ChartQuotes } from './header/ChartQuotes';
import { ChartHeaderEndButtons } from './header/ChartHeaderEndButtons';
import { ChartTimeframes } from './timeframes/ChartTimeframes';
import { IndicatorsButton } from '../indicators/IndicatorsButton';
import { ChartBarStyleMenu } from './barStyleMenu/ChartBarStyleMenu';
import { ChartCanvas } from './ChartCanvas';
import { ChartTimeZoneControl } from './timeZone/ChartTimeZoneControl';
import { ChartPartialClose } from '../partial-close/ChartPartialClose';
import { useChartDrawn } from './useChartDrawn';
import { ChartDrawingPersistence } from './drawingPersistence/ChartDrawingPersistence';
import { ChartDrawingToolbar } from '../tools/drawingToolbar/ChartDrawingToolbar';
import { FavoriteDrawingToolsBar } from '../tools/favorites/FavoriteDrawingToolsBar';
import { ChartSettingsDialogHost } from './chartSettings/dialog/ChartSettingsDialogHost';

import { ChartIndicatorLegendCommands } from '../indicators/ChartIndicatorLegendCommands';
import { ChartIndicatorSelectionKeys } from '../indicators/ChartIndicatorSelectionKeys';
import { ChartIndicatorSync } from '../indicators/ChartIndicatorSync';

export function ChartWorkspaceView() {
  const chartDrawn = useChartDrawn();
  return (
    <ChartSettingsDialogHost>
      <div className="chart-workspace">
        <section className={chartDrawn ? 'chart-section' : 'chart-section chart-section-waiting'}>
          <div className="chart-heading">
            <ChartTitle />
            <ChartQuotes />
          </div>
          <div className="chart-header-tools">
            <ChartTimeframes />
            <ChartBarStyleMenu />
            <IndicatorsButton />
            <ChartHeaderEndButtons />
          </div>
          <ChartCanvas>
            <ChartDrawingPersistence />
            <ChartIndicatorSync />
            <ChartIndicatorLegendCommands />
            <ChartIndicatorSelectionKeys />
            <ChartPartialClose />
            <ChartDrawingToolbar />
            <FavoriteDrawingToolsBar />
          </ChartCanvas>
        </section>
        <div className="chart-footer">
          <ChartTimeZoneControl />
        </div>
      </div>
    </ChartSettingsDialogHost>
  );
}
