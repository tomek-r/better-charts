import { useEffect, useRef } from 'react';
import { BridgeRefusal } from '../../shared/bridge/bridgeRefusal';
import type { BridgeState } from '../../shared/bridge/types';
import { useBridgeConnectionSelector } from '../bridge/bridgeSelectors';
import { useBridgeRefusal, useBridgeRefusalMessage } from '../bridge/useBridgeRefusal';
import { useAppSettingsActions, useSetupGuideOpen } from './AppSettingsProvider';
import { AppSettingsSurfaces } from './AppSettingsSurfaces';

/** What the guide says when the bridge refuses an outdated component without words of its own. */
const UPDATE_REASON_FALLBACK = 'MetaTrader 5 runs an outdated Better Charts component.';

export function AppSettingsView() {
  // The state alone decides this, so a heartbeat that repeats it reaches no effect.
  const state = useBridgeConnectionSelector(({ status }) => status.state);
  // The refusal kind alone too, and `undefined` for every status the bridge does not refuse.
  const refusal = useBridgeRefusal();
  const refusalMessage = useBridgeRefusalMessage(BridgeRefusal.ComponentOutdated);
  const setupGuideOpen = useSetupGuideOpen();
  const { completeSetup, finishMt5Update, requireMt5Update } = useAppSettingsActions();
  const stateWhileGuideOpen = useRef<BridgeState | undefined>(undefined);
  const updateRequired = refusal === BridgeRefusal.ComponentOutdated;

  // MetaTrader 5 has to be updated before the app can be used: the guide locks the window with the
  // reason, every time the bridge reports that refusal, including one reported again after a restart.
  useEffect(() => {
    if (updateRequired) {
      requireMt5Update(refusalMessage ?? UPDATE_REASON_FALLBACK);
    }
  }, [refusalMessage, requireMt5Update, updateRequired]);

  // The bridge answers with a session that refuses nothing, so the update is done and the setup finishes.
  useEffect(() => {
    if (state === 'connected' && refusal === undefined) {
      finishMt5Update();
    }
  }, [finishMt5Update, refusal, state]);

  // The guide has nothing left to do once the bridge answers, so reaching "connected" while it is open finishes
  // the setup and shows the finished screen. Only a state change during the guide counts: a guide opened on an
  // already connected bridge stays open, and a session that still refuses the outdated component is no answer.
  useEffect(() => {
    if (!setupGuideOpen) {
      stateWhileGuideOpen.current = undefined;
      return;
    }
    const previousState = stateWhileGuideOpen.current;
    stateWhileGuideOpen.current = state;
    const connectedNow = previousState !== undefined && previousState !== 'connected' && state === 'connected';
    if (connectedNow && refusal === undefined) {
      completeSetup();
    }
  }, [completeSetup, refusal, setupGuideOpen, state]);

  return <AppSettingsSurfaces />;
}
