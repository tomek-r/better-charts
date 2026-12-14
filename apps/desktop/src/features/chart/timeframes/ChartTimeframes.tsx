import { Fragment, useCallback, useRef, useState } from 'react';
import { timeframeOptions } from '../../../shared/bridge/timeframes';
import {
  RANGE_INTERVALS,
  TICK_INTERVALS,
  intervalGroup,
  intervalLabel,
  intervalOrderKey,
  isTickBuiltInterval,
  seriesTimeframeOf,
} from '../../../shared/bridge/chartIntervals';
import { CaretIcon } from '../../../shared/ui/icons/CaretIcon';
import { useEscapeDismissal, useOutsidePointerDismissal } from '../../../shared/ui/popup/useDismissal';
import { toggledString } from '../../../shared/storedValue';
import { useBridgeActions } from '../../bridge/BridgeSessionProvider';
import { useBridgeChartState, useBridgeConnectionSelector } from '../../bridge/bridgeSelectors';
import { loadCustomIntervals, saveCustomIntervals, withCustomInterval, withoutCustomInterval } from './customIntervals';
import { TimeframeMenu } from './menu/TimeframeMenu';
import { loadTimeframeFavorites, saveTimeframeFavorites } from './timeframeFavorites';
import { useSlowIntervalRequest } from './useSlowIntervalRequest';

/** One shared empty list, so a bridge that advertises no timeframes allocates nothing per render. */
const NO_TIMEFRAMES: readonly string[] = [];

/** A hairline before a button that opens a new group, so the header's groups read apart at a glance. */
function TimeframeGroupSeparator() {
  return <span className="timeframe-group-separator" aria-hidden="true" />;
}

/** Whether `wire` opens a group of its own after `previousWire`: the first button divides from nothing. */
function startsNewGroup(previousWire: string | undefined, wire: string): boolean {
  return previousWire !== undefined && intervalGroup(previousWire) !== intervalGroup(wire);
}

/** The wire of the button before `index`, or undefined for the first button of the row. */
function wireBefore(entries: readonly { wire: string }[], index: number): string | undefined {
  return entries[index - 1]?.wire;
}

/** Closes on Escape (returning focus to the trigger) and on a pointer press outside `anchor`. */
function useDismiss(open: boolean, anchor: React.RefObject<HTMLElement | null>, close: (refocus: boolean) => void) {
  const dismissOnEscape = useCallback(() => {
    if (open) {
      close(true);
    }
  }, [open, close]);
  const dismissOnOutside = useCallback(() => {
    if (open) {
      close(false);
    }
  }, [open, close]);
  useEscapeDismissal(dismissOnEscape);
  useOutsidePointerDismissal(anchor, dismissOnOutside);
}

export function ChartTimeframes() {
  const { symbol, timeframe, symbolLoading, chartError } = useBridgeChartState();
  // Only primitives: the advertised list arrives as a key, so a heartbeat that repeats it re-renders nothing.
  const { connected, supportedTimeframesKey } = useBridgeConnectionSelector(({ status }) => ({
    connected: status.state === 'connected',
    supportedTimeframesKey: (status.supportedTimeframes ?? []).join(','),
  }));
  const { requestInterval } = useBridgeActions();
  const { pendingInterval, slowInterval, trackRequest } = useSlowIntervalRequest({ timeframe, symbol, chartError });
  const [favorites, setFavorites] = useState(() => loadTimeframeFavorites());
  const toggleFavorite = useCallback((wire: string) => {
    setFavorites((current) => {
      const next = toggledString(current, wire);
      saveTimeframeFavorites(next);
      return next;
    });
  }, []);
  const [customIntervals, setCustomIntervals] = useState<readonly string[]>(() => loadCustomIntervals());
  const addCustomInterval = useCallback((wire: string) => {
    setCustomIntervals((current) => {
      const next = withCustomInterval(current, wire);
      saveCustomIntervals(next);
      return next;
    });
  }, []);
  const removeCustomInterval = useCallback((wire: string) => {
    setCustomIntervals((current) => {
      const next = withoutCustomInterval(current, wire);
      saveCustomIntervals(next);
      return next;
    });
  }, []);
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);
  const chevronRef = useRef<HTMLButtonElement>(null);
  // Stable, so `useDismiss` keeps its document listeners instead of re-attaching them on every render.
  const closeMenu = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) {
      chevronRef.current?.focus();
    }
  }, []);
  useDismiss(open, anchorRef, closeMenu);

  const supported = supportedTimeframesKey === '' ? NO_TIMEFRAMES : supportedTimeframesKey.split(',');
  const disabled = !symbol || !connected || symbolLoading;
  // The tick and range intervals are this app's own, so they are offered whatever the EA advertises, and first.
  const tickOptions = TICK_INTERVALS.map((interval) => ({ wire: interval.code }));
  const rangeOptions = RANGE_INTERVALS.map((interval) => ({ wire: interval.code }));
  const isFavoriteOption = (option: { wire: string }) => favorites.includes(option.wire);

  if (supported.length === 0) {
    // supportedTimeframes arrives with the handshake. Reserve the exact rows the
    // buttons will occupy (they wrap with the viewport width) using the same
    // buttons, separators and styles, so no breakpoint-specific height can drift.
    const reserved = [...tickOptions, ...rangeOptions, ...timeframeOptions].filter(isFavoriteOption);
    return (
      <div className="timeframe-tabs placeholder" aria-hidden="true">
        <div className="timeframe-favorites">
          {reserved.map((option, index) => (
            <Fragment key={option.wire}>
              {startsNewGroup(wireBefore(reserved, index), option.wire) ? <TimeframeGroupSeparator /> : null}
              <button disabled tabIndex={-1} data-label={intervalLabel(option.wire)}>
                {intervalLabel(option.wire)}
              </button>
            </Fragment>
          ))}
        </div>
        <button className="timeframe-chevron" disabled tabIndex={-1}>
          <CaretIcon className="timeframe-caret" />
        </button>
      </div>
    );
  }

  const supportedOptions = timeframeOptions.filter((option) => supported.includes(option.wire));
  // A typed interval is drawable whenever the chart can build it: a tick-built one always, and an
  // aggregated one only when the bridge advertises the timeframe it is grouped from.
  const canDraw = (wire: string) => isTickBuiltInterval(wire) || supported.includes(seriesTimeframeOf(wire));
  const customOptions = customIntervals.filter((wire) => canDraw(wire)).map((wire) => ({ wire }));
  const options = [...tickOptions, ...rangeOptions, ...customOptions, ...supportedOptions].sort(
    (first, second) => intervalOrderKey(first.wire) - intervalOrderKey(second.wire),
  );
  const favoriteOptions = options.filter(isFavoriteOption);
  // Favourites keep their order; one interval that is not a favourite sits last, next to the menu:
  // the one just picked, else the one shown.
  const lastWire = [pendingInterval, timeframe].find((wire) => wire !== undefined && !favorites.includes(wire));
  const lastOptions = options.filter((option) => option.wire === lastWire);
  const shown = [...favoriteOptions, ...lastOptions];
  const pick = (wire: string) => {
    trackRequest(wire);
    void requestInterval(wire);
  };
  const select = (wire: string) => {
    closeMenu(false);
    pick(wire);
  };
  // A typed interval is remembered in the menu and drawn at once.
  const addInterval = (wire: string) => {
    addCustomInterval(wire);
    select(wire);
  };
  // Removing a typed interval unstars it too, so no header button is left without a menu row.
  const removeInterval = (wire: string) => {
    removeCustomInterval(wire);
    if (favorites.includes(wire)) {
      toggleFavorite(wire);
    }
  };

  return (
    <div className="timeframe-tabs">
      <div className="timeframe-favorites" role="group" aria-label="Chart timeframe">
        {shown.map((option, index) => {
          const isActive = timeframe === option.wire;
          const isLoading = slowInterval === option.wire;
          return (
            <Fragment key={option.wire}>
              {startsNewGroup(wireBefore(shown, index), option.wire) ? <TimeframeGroupSeparator /> : null}
              <button
                className={isActive ? 'active' : ''}
                disabled={disabled}
                aria-pressed={isActive}
                aria-busy={isLoading}
                data-label={intervalLabel(option.wire)}
                onClick={() => pick(option.wire)}
              >
                {intervalLabel(option.wire)}
                {isLoading ? <span className="timeframe-spinner" aria-hidden="true" /> : null}
              </button>
            </Fragment>
          );
        })}
      </div>
      <div className="timeframe-menu-anchor" ref={anchorRef}>
        <button
          ref={chevronRef}
          className="timeframe-chevron"
          aria-label="More timeframes"
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
        >
          <CaretIcon className="timeframe-caret" />
        </button>
        {open && (
          <TimeframeMenu
            options={options}
            active={timeframe}
            favorites={favorites}
            customIntervals={customIntervals}
            canDraw={canDraw}
            disabled={disabled}
            onSelect={select}
            onAddInterval={addInterval}
            onToggleFavorite={toggleFavorite}
            onRemoveCustomInterval={removeInterval}
          />
        )}
      </div>
    </div>
  );
}
