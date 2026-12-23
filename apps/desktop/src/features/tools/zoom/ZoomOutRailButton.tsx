import { useSyncExternalStore } from 'react';
import { useChartResources } from '../../chart/ChartWorkspaceProvider';
import { RailButton } from '../rail/RailButton';
import { RailControlIcon } from '../rail/RailControlIcon';

/** What a control hearing no chart unsubscribes with: a chart that is not drawn yet has nothing to undo. */
const unsubscribeNothing = (): void => undefined;

/** The chart's zoom steps as the rail reads them: whether one is left to take back, and the press that takes it. */
interface ZoomSteps {
  readonly canZoomOut: boolean;
  readonly zoomOut: () => void;
}

/**
 * Reads the chart's zoom steps as an external store: a step announces the moment its stack crosses empty,
 * which is the only change that flips whether one is left to take back, so nothing polls for it. A chart that
 * is not drawn yet reads as no step to take back, and a press on it does nothing.
 */
function useZoomSteps(): ZoomSteps {
  const { chart } = useChartResources();
  const subscribe = (onChange: () => void) => chart.current?.zoom.subscribe(onChange) ?? unsubscribeNothing;
  const canZoomOut = useSyncExternalStore(subscribe, () => chart.current?.zoom.canZoomOut() ?? false);
  return { canZoomOut, zoomOut: () => chart.current?.zoom.zoomOut() };
}

/**
 * The rail's Zoom out control: it stands right after the Zoom in tool, shows only while the chart can step a
 * zoom back, and takes one step back per press. It is a control and no tool, so the active tool stays put.
 */
export function ZoomOutRailButton() {
  const { canZoomOut, zoomOut } = useZoomSteps();
  if (!canZoomOut) {
    return null;
  }
  return (
    <RailButton label="Zoom out" active={false} onPress={zoomOut}>
      <RailControlIcon name="zoom-out" />
    </RailButton>
  );
}
