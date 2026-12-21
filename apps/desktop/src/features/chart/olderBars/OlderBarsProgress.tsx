import type { CSSProperties } from 'react';
import { useBridgeConnectionSelector, useOlderBarsProgress } from '../../bridge/bridgeSelectors';
import { PERCENT } from '../../../shared/percent';
import { useDelayedReveal } from '../../../shared/ui/animation/useDelayedReveal';

/** How long a fill runs before its bar shows, so a load that finishes at once never flashes it. */
const OLDER_BARS_PROGRESS_DELAY_MS = 500;

/** A thin bar along the chart frame's top edge showing the share of older bars a tick-built chart has loaded. */
export function OlderBarsProgress() {
  const progress = useOlderBarsProgress();
  const connected = useBridgeConnectionSelector(({ status }) => status.state === 'connected');
  const revealed = useDelayedReveal(progress !== undefined && connected, OLDER_BARS_PROGRESS_DELAY_MS);
  if (progress === undefined || !connected || !revealed) {
    return null;
  }
  const percent = Math.round(progress * PERCENT);
  const progressStyle = { '--older-bars-progress': progress } as CSSProperties;
  return (
    <div
      className="older-bars-progress"
      role="progressbar"
      aria-label="Loading older bars"
      aria-valuemin={0}
      aria-valuemax={PERCENT}
      aria-valuenow={percent}
      style={progressStyle}
    >
      <div className="older-bars-progress-fill" />
    </div>
  );
}
