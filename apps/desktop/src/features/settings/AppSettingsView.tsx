import { useEffect, useRef } from 'react';
import type { BridgeState } from '../../shared/bridge/types';
import { useBridgeConnectionSelector } from '../bridge/bridgeSelectors';
import { useAppSettingsActions, useSetupGuideOpen } from './AppSettingsProvider';
import { AppSettingsSurfaces } from './AppSettingsSurfaces';

export function AppSettingsView() {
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

  return <AppSettingsSurfaces />;
}
