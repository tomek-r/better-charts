import { useEffect, useRef } from 'react';
import type { BridgeState } from '../../shared/bridge/types';
import { useBridgeConnectionSelector } from '../bridge/bridgeSelectors';
import { AppSettingsDialog } from './AppSettingsDialog';
import { useAppSettingsActions, useAppSettingsView, useSetupGuideOpen } from './AppSettingsProvider';
import { LazySetupGuideModal } from './setup/setup-guide-modal/LazySetupGuideModal';

export function AppSettingsView() {
  const settings = useAppSettingsView();
  // The state alone decides this, so a heartbeat that repeats it reaches no effect.
  const state = useBridgeConnectionSelector(({ status }) => status.state);
  const setupGuideOpen = useSetupGuideOpen();
  const { completeSetup } = useAppSettingsActions();
  const stateWhileGuideOpen = useRef<BridgeState | undefined>(undefined);

  // The guide has nothing left to do once the bridge answers, so reaching "connected" while it is open finishes
  // the setup and shows the finished screen. Only a state change during the guide counts: a guide opened on an
  // already connected bridge stays open.
  useEffect(() => {
    if (!setupGuideOpen) {
      stateWhileGuideOpen.current = undefined;
      return;
    }
    const previousState = stateWhileGuideOpen.current;
    stateWhileGuideOpen.current = state;
    if (previousState !== undefined && previousState !== 'connected' && state === 'connected') {
      completeSetup();
    }
  }, [completeSetup, setupGuideOpen, state]);

  if (!settings.isOpen) {
    // The guide also opens on its own (a first launch without the EA, or a notice offering the
    // install), with no settings dialog underneath it.
    return settings.setupGuideOpen ? (
      <LazySetupGuideModal
        onClose={settings.closeSetupGuide}
        onFinished={settings.finishSetupGuide}
        finishing={settings.setupGuideFinishing}
        standalone
      />
    ) : null;
  }

  return (
    <AppSettingsDialog
      settings={settings.settings}
      loadRequest={settings.loadRequest}
      closing={settings.closing}
      guideOpen={settings.setupGuideOpen}
      guideFinishing={settings.setupGuideFinishing}
      loadError={settings.loadError}
      onClose={settings.close}
      onOpenGuide={settings.openSetupGuide}
      onCloseGuide={settings.closeSetupGuide}
      onGuideFinished={settings.finishSetupGuide}
      onExited={settings.exited}
      onSaved={settings.saved}
    />
  );
}
