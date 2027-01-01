import { useEffect, useState } from 'react';
import { BridgeRefusal, bridgeRefusal } from '../../../shared/bridge/bridgeRefusal';
import type { BridgeStatus } from '../../../shared/bridge/types';
import { useDelayedReveal } from '../../../shared/ui/animation/useDelayedReveal';
import { useBridgeConnectionSelector, useTauriAvailable } from '../../bridge/bridgeSelectors';
import { useBridgeRefusal } from '../../bridge/useBridgeRefusal';
import {
  forgetMt5VersionsVerified,
  rememberMt5VersionsVerified,
  requiredMt5VersionsVerified,
} from './verifiedMt5Versions';

/** How long the bridge's own wait keeps the window before the notices beside it take the problem over. */
export const AWAITING_DATA_LIMIT_MS = 15_000;

/** Whether the bridge accepted this device's MT5 files: connected, its history reader bound, and no refusal. */
function bridgeAcceptedFiles(status: BridgeStatus): boolean {
  if (status.state !== 'connected' || status.historyReaderConnected === false) {
    return false;
  }
  return bridgeRefusal(status) === undefined;
}

/**
 * Whether the launch still waits for the bridge to accept this device's MT5 files, so a chart that already drew
 * stays covered until the handshake answers. An answer ends the wait, a refusal ends it too — except an outdated
 * component's, whose update screen the next render stands ahead of this wait, so that window is never uncovered —
 * and the limit ends it as well; once ended, the wait never returns in this session. Only the answer that accepts
 * the files is remembered, and an outdated component forgets the ones an earlier launch trusted.
 */
export function useMt5VersionCheckPending(): boolean {
  const [unverified, setUnverified] = useState(() => !requiredMt5VersionsVerified());
  const refusal = useBridgeRefusal();
  const passed = useBridgeConnectionSelector(({ status }) => bridgeAcceptedFiles(status));
  const tauriAvailable = useTauriAvailable();
  const outdated = refusal === BridgeRefusal.ComponentOutdated;
  const answered = passed || (refusal !== undefined && !outdated);
  const waitedTooLong = useDelayedReveal(unverified && !answered, AWAITING_DATA_LIMIT_MS);
  // The wait ends for good: the state adjustment React documents for a value the render derives retires the check
  // itself, so no later refusal or heartbeat brings the wait back.
  if (unverified && (answered || waitedTooLong)) {
    setUnverified(false);
  }
  useEffect(() => {
    if (passed) {
      rememberMt5VersionsVerified();
      return;
    }
    if (outdated) {
      forgetMt5VersionsVerified();
    }
  }, [passed, outdated]);
  return tauriAvailable && unverified && !answered && !waitedTooLong;
}
