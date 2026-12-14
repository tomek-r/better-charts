import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { MS_PER_SECOND } from '../../../shared/time/units';
import { useBridgeConnectionSelector } from '../../bridge/bridgeSelectors';
import { useChartResources } from '../ChartWorkspaceProvider';
import { useChartSettings } from '../chartSettings/ChartSettingsProvider';
import { chartTimeLabelsOf } from '../chartSettings/scalesAppearanceSetting';
import type { ChartController } from '../engine/surface/chartController';
import { createChartTimeFormat, type ChartTimeFormat } from './chartTimeFormat';
import { ChartTimeZoneMenu } from './ChartTimeZoneMenu';

/** The label the button falls back to while the zone has no clock of its own. */
const EXCHANGE_BUTTON_LABEL = 'Exchange';

/**
 * The live clock of the chart's time zone, under the chart's right corner; clicking it opens the
 * zone list. The zone is one of the chart's settings: its template's, unless this chart overrides
 * it for the account and symbol on screen. Its hours follow the Scales and lines tab's hour format,
 * which the axis and the pointer labels write with too.
 */
export function ChartTimeZoneControl() {
  const { settings, selectTimeZone } = useChartSettings();
  const brokerUtcOffsetMinutes = useBridgeConnectionSelector(({ status }) => status.brokerUtcOffsetMinutes) ?? null;
  const zone = settings.timeZone;
  const scales = settings.scales;
  const labels = useMemo(() => chartTimeLabelsOf(scales), [scales]);
  const format = useMemo(
    () => createChartTimeFormat(zone, brokerUtcOffsetMinutes, labels),
    [brokerUtcOffsetMinutes, labels, zone],
  );
  const [open, setOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const closeMenu = useCallback(() => setOpen(false), []);
  const chooseZone = useCallback(
    (next: string) => {
      setOpen(false);
      selectTimeZone(next);
    },
    [selectTimeZone],
  );

  return (
    <div className="chart-time-zone-picker" ref={pickerRef}>
      <button
        ref={buttonRef}
        className="chart-time-zone-button"
        aria-label="Time zone"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <ChartClockLabel format={format} />
      </button>
      {open && (
        <ChartTimeZoneMenu
          anchorRef={buttonRef}
          pickerRef={pickerRef}
          zone={zone}
          brokerUtcOffsetMinutes={brokerUtcOffsetMinutes}
          onSelect={chooseZone}
          onClose={closeMenu}
        />
      )}
    </div>
  );
}

/**
 * How long until the chart clock's next whole second, so the label never reads a second behind.
 * Broker time differs from UTC by whole minutes only, so its second boundaries are UTC's.
 */
function msUntilNextSecond(nowMs: number): number {
  return MS_PER_SECOND - (nowMs % MS_PER_SECOND);
}

/** The chart's broker time, or the desktop clock until a live tick and the broker's offset are known. */
function chartNowMs(chart: RefObject<ChartController | null>): number {
  return chart.current?.clockNowMs() ?? Date.now();
}

/** The button's face as its own leaf, so the one-second tick re-renders the label and nothing else. */
function ChartClockLabel({ format }: { format: ChartTimeFormat }) {
  const { chart } = useChartResources();
  const [nowMs, setNowMs] = useState(() => chartNowMs(chart));

  // One timer per tick, each scheduled from the clock rather than from the previous fire: a late
  // timer then costs one tick instead of drifting a second further every second.
  useEffect(() => {
    const timer = setTimeout(() => setNowMs(chartNowMs(chart)), msUntilNextSecond(nowMs));
    return () => clearTimeout(timer);
  }, [chart, nowMs]);

  // Broker time has no clock until the broker's offset is known; the label reads the fallback instead.
  const clock = format.clockLabel(nowMs);
  return <>{clock ?? EXCHANGE_BUTTON_LABEL}</>;
}
