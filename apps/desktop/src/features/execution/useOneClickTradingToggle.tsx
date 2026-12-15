import { useState } from 'react';
import type { ReactNode } from 'react';

import { EnableOneClickDialog } from './EnableOneClickDialog';
import { setOneClickTrading, useOneClickTrading } from './oneClickTrading';

export type OneClickTradingToggle = {
  readonly enabled: boolean;
  readonly requestChange: (nextEnabled: boolean) => void;
  readonly confirmation: ReactNode;
};

/**
 * Shared checkbox state for the app-wide one-click trading switch: enabling asks for
 * confirmation, disabling applies immediately.
 */
export function useOneClickTradingToggle(): OneClickTradingToggle {
  const enabled = useOneClickTrading();
  const [confirming, setConfirming] = useState(false);

  function requestChange(nextEnabled: boolean): void {
    if (!nextEnabled) {
      setOneClickTrading(false);
      return;
    }
    setConfirming(true);
  }

  const confirmation = confirming ? (
    <EnableOneClickDialog onConfirm={() => setOneClickTrading(true)} onCancel={() => setConfirming(false)} />
  ) : null;

  return { enabled, requestChange, confirmation };
}
