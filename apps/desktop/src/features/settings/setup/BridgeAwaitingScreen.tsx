import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useBridgeRefusal } from '../../bridge/useBridgeRefusal';
import { useChartCannotBeDrawn } from '../../bridge/useChartCannotBeDrawn';
import { useReportBlurredScreen } from '../AppSettingsProvider';
import { useDelayedReveal } from '../../../shared/ui/animation/useDelayedReveal';
import { afterExitAnimation } from '../../../shared/ui/animation/afterExitAnimation';
import { LoadingMessage } from '../../../shared/ui/loading/LoadingMessage';

/** How long the bridge's own wait keeps the window before the notices beside it take the problem over. */
const AWAITING_DATA_LIMIT_MS = 15_000;

/**
 * What the screen says: the name it is labelled with — the title of its message too — and the hint under it.
 * Every wait keeps the same title, so that name never changes; the hint follows the stage the app is in.
 */
export interface WaitCopy {
  title: string;
  hint: string;
  /**
   * Set on the copy that only an update of MetaTrader 5 ends: its screen stands above the workspace the lock
   * covers, on the update layer of tokens.css.
   */
  update?: boolean;
}

/** The wait of a completed setup, as both of its surfaces need it: the screen, and its notice. */
export interface AwaitingBridgeData {
  /** No chart can be drawn yet and the bridge has not refused: the blurred screen stands in for the chart. */
  screenShown: boolean;
  /** The wait outlasted its limit, so the screen goes and a notice says what to check. */
  waitingTooLong: boolean;
}

/**
 * Measures the bridge's wait once for its two surfaces, so its limit is never timed twice. Every part is a
 * primitive subscription, so a heartbeat that keeps the same state reaches neither of them.
 */
export function useAwaitingBridgeData(): AwaitingBridgeData {
  const noChartToDraw = useChartCannotBeDrawn();
  // The refusal kind alone; each surface names the refusal it reports.
  const refusal = useBridgeRefusal();
  const awaitingData = noChartToDraw && refusal === undefined;
  const waitingTooLong = useDelayedReveal(awaitingData, AWAITING_DATA_LIMIT_MS);
  return { screenShown: awaitingData && !waitingTooLong, waitingTooLong };
}

/** Identity of one stretch of the screen's visibility, so an exit cannot outlive the stretch it began in. */
interface ShownStretch {
  shown: boolean;
}

/** Where the screen stands: what it says, and whether it is in the window — on its way out or not. */
interface ExitPresence {
  copy: WaitCopy | undefined;
  rendered: boolean;
  leaving: boolean;
  screenRef: RefObject<HTMLDivElement | null>;
}

/** Whether two copies say the same thing, so a copy rebuilt on every render reads as no change at all. */
function sameCopy(copy: WaitCopy, other: WaitCopy | undefined): boolean {
  return copy.title === other?.title && copy.hint === other?.hint && copy.update === other?.update;
}

/**
 * Keeps the screen in the window for as long as its own exit animation plays, so the blur lifts off the chart
 * instead of vanishing, and keeps the words it was read with until the fade-out ends. Arriving is immediate;
 * only the way out is animated.
 */
function useExitPresence(copy: WaitCopy | undefined): ExitPresence {
  const screenRef = useRef<HTMLDivElement>(null);
  const shown = copy !== undefined;
  // A fresh token per stretch of `shown` keeps the reset out of the effect: an exit that finishes
  // belongs to the stretch it started in and cannot outlive it.
  const stretch = useMemo<ShownStretch>(() => ({ shown }), [shown]);
  // A screen hidden from the start was never on its way out, so a drawn chart gets no fade-out flash.
  const [exitedStretch, setExitedStretch] = useState<ShownStretch | undefined>(shown ? undefined : stretch);
  // The leaving screen keeps the words it was read with, so its fade-out does not blank the message first. The
  // copy is a prop, so this is the state adjustment React documents for a changed prop, made while rendering.
  const [lastCopy, setLastCopy] = useState(copy);
  if (copy !== undefined && !sameCopy(copy, lastCopy)) {
    setLastCopy(copy);
  }

  useEffect(() => {
    if (shown || exitedStretch === stretch) {
      return;
    }
    return afterExitAnimation(screenRef.current, () => setExitedStretch(stretch));
  }, [exitedStretch, shown, stretch]);

  const rendered = shown || exitedStretch !== stretch;
  return { copy: copy ?? lastCopy, rendered, leaving: !shown && rendered, screenRef };
}

/**
 * The blurred screen over the workspace, saying whichever wait holds the window: it stands in for the chart — the
 * window covered and its top bar emptied — for as long as it is given a copy, and leaves once the copy is gone,
 * fading out so the blur lifts off the chart rather than vanishing. Which wait holds it is its parent's to decide,
 * and the copy keeps its title while its hint follows the app's stage, so the screen never changes its name while
 * it holds the window.
 *
 * The screen covers the window whole and takes the pointer events: a wait it says is a wait nothing behind it can
 * shorten, so a click on the workspace under it would only reach what the user cannot see.
 *
 * `children` are what else reports the wait the screen says, read under its message: the history-wait notice of a
 * slow chart load, which this blur would otherwise hide where the chart frame draws it. A wait with nothing to add
 * passes none.
 */
export function BridgeAwaitingScreen({ copy, children }: { copy: WaitCopy | undefined; children?: ReactNode }) {
  const { copy: shownCopy, rendered, leaving, screenRef } = useExitPresence(copy);
  // Rendered rather than shown: the blur stays until the fade-out ends, so it never blinks off.
  useReportBlurredScreen(rendered);
  if (!rendered || shownCopy === undefined) {
    return null;
  }
  const classes = ['bridge-screen', 'bridge-awaiting-screen'];
  if (leaving) {
    classes.push('is-leaving');
  }
  if (shownCopy.update === true) {
    classes.push('bridge-update-screen');
  }
  return (
    <div className={classes.join(' ')} ref={screenRef} role="region" aria-label={shownCopy.title}>
      <div className="bridge-screen-content">
        <LoadingMessage title={shownCopy.title} hint={shownCopy.hint} />
        {children}
      </div>
    </div>
  );
}
