import { useState } from 'react';
import type { CSSProperties } from 'react';
import { useBridgeConnectionSelector, useOlderBarsProgress } from '../../bridge/bridgeSelectors';
import { PERCENT } from '../../../shared/percent';
import { useDelayedReveal } from '../../../shared/ui/animation/useDelayedReveal';

/** How long a fill runs before its bar shows, so a load that finishes at once never flashes it. */
const OLDER_BARS_PROGRESS_DELAY_MS = 500;

/** How long a completed fill keeps its 100% bar on screen before the bar leaves. */
const OLDER_BARS_PROGRESS_COMPLETED_MS = 400;

/**
 * A thin bar along the chart frame's top edge showing the share of older bars a tick-built chart has loaded.
 */
export function OlderBarsProgress() {
  const progress = useOlderBarsProgress();
  const connected = useBridgeConnectionSelector(({ status }) => status.state === 'connected');
  const completed = connected && progress === 1;
  const loading = connected && progress !== undefined && !completed;
  const revealed = useDelayedReveal(loading, OLDER_BARS_PROGRESS_DELAY_MS);
  // Kept through completion, so a fill that completes before its bar was ever shown stays unseen.
  const [wasRevealed, setWasRevealed] = useState(false);
  if (!completed && wasRevealed !== revealed) {
    setWasRevealed(revealed);
  }
  const completionShown = useDelayedReveal(completed, OLDER_BARS_PROGRESS_COMPLETED_MS);
  const visible = completed ? wasRevealed && !completionShown : revealed;
  if (progress === undefined || !visible) {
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
