import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { useBridgeChartState, useBridgePortfolio } from '../bridge/bridgeSelectors';
import { useExecutionActions } from '../execution/ExecutionProvider';
import { PartialCloseMenu } from './PartialCloseMenu';
import { PartialCloseVolumePopover } from './PartialCloseVolumePopover';
import { partialCloseLimits, partialCloseTitle } from '../../shared/trading/partialCloseVolume';
import { usePartialCloseAvailable } from './usePartialCloseAvailable';
import { ChartAnchoredPanel } from './ChartAnchoredPanel';
import { useChartResources } from '../chart/ChartWorkspaceProvider';
import type { PartialCloseMenuRequest } from '../chart/engine/trading/partialCloseChipPort';

type PartialCloseStage = PartialCloseMenuRequest & { view: 'menu' | 'custom-volume' };

type StageChange = Dispatch<SetStateAction<PartialCloseStage | undefined>>;

/**
 * DOM side of the painted ▾ chip: the preset menu and the custom-volume form, over the chart.
 * The stage and the chip port stay here so the chip can open a panel; only the panel that is
 * actually on screen reads the portfolio.
 */
export function ChartPartialClose() {
  const { partialCloseChipPortRef } = useChartResources();
  const [stage, setStage] = useState<PartialCloseStage>();
  // A custom-volume form keeps its place: the ▾ must not silently swap it for the menu.
  const customVolumePositionId = stage?.view === 'custom-volume' ? stage.positionId : undefined;

  useEffect(() => {
    partialCloseChipPortRef.current = {
      openMenu: (request) =>
        setStage((current) => (current?.view === 'custom-volume' ? current : { ...request, view: 'menu' })),
      isFullCloseBlocked: (positionId) => positionId === customVolumePositionId,
      dismiss: () => setStage(undefined),
    };
    return () => {
      partialCloseChipPortRef.current = undefined;
    };
  }, [partialCloseChipPortRef, customVolumePositionId]);

  return stage ? <ActiveChartPartialClose stage={stage} onStageChange={setStage} /> : null;
}

/** The open panel: the only part that subscribes to the portfolio, so an idle chart reads none of it. */
function ActiveChartPartialClose({ stage, onStageChange }: { stage: PartialCloseStage; onStageChange: StageChange }) {
  const { symbol } = useBridgeChartState();
  const portfolio = useBridgePortfolio();
  const available = usePartialCloseAvailable();
  const { requestClosePosition, confirmPositionClose } = useExecutionActions();

  const position = portfolio?.positions.find((item) => (item.positionId || item.ticket) === stage.positionId);
  const limits = position && position.symbol === symbol ? partialCloseLimits(position, available) : undefined;
  const active = position && limits ? stage : undefined;

  // A stage whose window is gone — the position closed, the symbol changed, or the volume became
  // unavailable — must be dropped: a stage left behind would keep the ▾ chip's full close blocked.
  useEffect(() => {
    if (!active) {
      onStageChange(undefined);
    }
  }, [active, onStageChange]);

  // The window is `position` and `limits`: `active` above is `stage` only while both are present.
  if (!position || !limits) {
    return null;
  }
  // A preset asks first while one-click trading is off. The custom-volume form has already shown
  // the volume it will close, so its own Close button is the confirmation.
  const closePreset = (volume: string | null) => {
    onStageChange(undefined);
    confirmPositionClose(stage.positionId, volume);
  };
  const closeCustomVolume = (volume: string | null) => {
    onStageChange(undefined);
    void requestClosePosition('portfolio', stage.positionId, undefined, volume);
  };
  return (
    <ChartAnchoredPanel x={stage.x} y={stage.y} onDismiss={() => onStageChange(undefined)}>
      {stage.view === 'menu' ? (
        <PartialCloseMenu
          limits={limits}
          onClosePart={closePreset}
          onCustomVolume={() => onStageChange({ ...stage, view: 'custom-volume' })}
        />
      ) : (
        <PartialCloseVolumePopover
          title={partialCloseTitle(position)}
          limits={limits}
          onConfirm={closeCustomVolume}
          onDismiss={() => onStageChange(undefined)}
        />
      )}
    </ChartAnchoredPanel>
  );
}
