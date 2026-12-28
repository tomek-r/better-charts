import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { MS_PER_SECOND, SECONDS_PER_DAY } from '../../../shared/time/units';
import { createFieldStore, useStoreField } from '../../../shared/store/fieldStore';
import { useBridgeChartState, useBridgeConnectionSelector } from '../../bridge/bridgeSelectors';
import { useChartPicks } from '../../open-charts/chartPicks';
import { useChartResources } from '../ChartWorkspaceProvider';
import { useChartSettings } from '../chartSettings/ChartSettingsProvider';
import type { ChartController } from '../engine/surface/chartController';
import type { ShownRange } from '../engine/viewport/syncedView';
import {
  computePresetRange,
  presetTargetTimeframe,
  type DateRangePreset,
  type DateRangePresetId,
} from './dateRangeModel';

/** The preset whose timeframe switch is on its way: its range is framed once that timeframe is on the chart. */
interface PendingPreset {
  readonly presetId: DateRangePresetId;
  readonly timeframe: string;
}

/** What the footer's date range remembers: the preset marked pressed and the switch it asked for. */
interface DateRangeState {
  activePreset: DateRangePresetId | null;
  pendingPreset: PendingPreset | null;
}

/** One shared empty list, so a bridge that advertises no timeframes allocates nothing per render. */
const NO_TIMEFRAMES: readonly string[] = [];

/** The newest bar's time on the chart, or the chart's clock while it holds no bar yet. */
function newestBarSeconds(chart: RefObject<ChartController | null>): number {
  const bars = chart.current?.getData() ?? [];
  const newest = bars[bars.length - 1];
  if (newest !== undefined) {
    return newest.time;
  }
  return Math.floor((chart.current?.clockNowMs() ?? Date.now()) / MS_PER_SECOND);
}

/** The range the chart shows now, else the span of its bars, else the last day of its clock. */
function currentRangeDefaultsOf(chart: RefObject<ChartController | null>): ShownRange {
  const shown = chart.current?.syncedView.shownRange();
  if (shown !== undefined && shown !== null) {
    return shown;
  }
  const bars = chart.current?.getData() ?? [];
  const oldest = bars[0];
  const newest = bars[bars.length - 1];
  if (oldest !== undefined && newest !== undefined) {
    return { fromSeconds: oldest.time, toSeconds: newest.time };
  }
  const nowSeconds = Math.floor((chart.current?.clockNowMs() ?? Date.now()) / MS_PER_SECOND);
  return { fromSeconds: nowSeconds - SECONDS_PER_DAY, toSeconds: nowSeconds };
}

/** Frames a preset's range once the bars of its timeframe are on the chart. */
function framePresetRange(chart: RefObject<ChartController | null>, presetId: DateRangePresetId): void {
  chart.current?.afterBarsDrawn(() => {
    chart.current?.syncedView.showRange(computePresetRange(presetId, newestBarSeconds(chart)));
  });
}

/**
 * The chart footer's date range: the presets that frame a span and pick the timeframe that shows it well, and the
 * custom range or single date the "Go to" dialog hands over. A range is framed once — the pane's live bars then
 * follow as they always do — and the dialog's own range never changes the timeframe.
 */
export function useChartDateRange() {
  const { chart } = useChartResources();
  const { symbol, timeframe, symbolLoading } = useBridgeChartState();
  // The advertised list arrives as one key, so a heartbeat repeating it re-renders nothing.
  const { connected, supportedTimeframesKey } = useBridgeConnectionSelector(({ status }) => ({
    connected: status.state === 'connected',
    supportedTimeframesKey: (status.supportedTimeframes ?? []).join(','),
  }));
  const brokerUtcOffsetMinutes = useBridgeConnectionSelector(({ status }) => status.brokerUtcOffsetMinutes) ?? null;
  const { requestInterval } = useChartPicks();
  const { settings } = useChartSettings();
  // One store per bar: the preset it marks and the switch it asked for belong to this chart alone.
  const [store] = useState(() => createFieldStore<DateRangeState>({ activePreset: null, pendingPreset: null }));
  const [activePreset, setActivePreset] = useStoreField(store, 'activePreset');
  const [pendingPreset, setPendingPreset] = useStoreField(store, 'pendingPreset');
  const framedSymbolRef = useRef(symbol);
  const framedTimeframeRef = useRef(timeframe);
  const supportedTimeframes = useMemo(
    () => (supportedTimeframesKey === '' ? NO_TIMEFRAMES : supportedTimeframesKey.split(',')),
    [supportedTimeframesKey],
  );

  // Another symbol is another series of bars, so no preset frames what the chart holds now.
  useEffect(() => {
    if (framedSymbolRef.current === symbol) {
      return;
    }
    framedSymbolRef.current = symbol;
    setPendingPreset(null);
    setActivePreset(null);
  }, [setActivePreset, setPendingPreset, symbol]);

  // A timeframe no preset asked for is the user's own pick, so no preset is what the chart shows any more.
  useEffect(() => {
    if (framedTimeframeRef.current === timeframe) {
      return;
    }
    framedTimeframeRef.current = timeframe;
    if (pendingPreset === null || pendingPreset.timeframe !== timeframe) {
      setActivePreset(null);
    }
  }, [pendingPreset, setActivePreset, timeframe]);

  // The preset's timeframe is on the chart now, so its range can be framed on the bars that came with it.
  useEffect(() => {
    if (pendingPreset === null || pendingPreset.timeframe !== timeframe) {
      return;
    }
    setPendingPreset(null);
    framePresetRange(chart, pendingPreset.presetId);
  }, [chart, pendingPreset, setPendingPreset, timeframe]);

  const selectPreset = useCallback(
    (preset: DateRangePreset) => {
      setActivePreset(preset.id);
      const targetTimeframe = presetTargetTimeframe(preset, supportedTimeframes, timeframe);
      if (targetTimeframe !== undefined && targetTimeframe !== timeframe) {
        setPendingPreset({ presetId: preset.id, timeframe: targetTimeframe });
        void requestInterval(targetTimeframe);
        return;
      }
      setPendingPreset(null);
      chart.current?.syncedView.showRange(computePresetRange(preset.id, newestBarSeconds(chart)));
    },
    [chart, requestInterval, setActivePreset, setPendingPreset, supportedTimeframes, timeframe],
  );

  /** A range or a date of the user's own replaces whatever preset the chart was framed on. */
  const clearPreset = useCallback(() => {
    setActivePreset(null);
    setPendingPreset(null);
  }, [setActivePreset, setPendingPreset]);

  const applyCustomRange = useCallback(
    (range: ShownRange) => {
      clearPreset();
      chart.current?.syncedView.showRange(range);
    },
    [chart, clearPreset],
  );

  const goToDate = useCallback(
    (timeSeconds: number) => {
      clearPreset();
      chart.current?.syncedView.goToMoment(timeSeconds);
    },
    [chart, clearPreset],
  );

  const currentRangeDefaults = useCallback(() => currentRangeDefaultsOf(chart), [chart]);

  return {
    activePreset,
    disabled: !symbol || !connected || symbolLoading,
    zone: settings.timeZone,
    brokerUtcOffsetMinutes,
    selectPreset,
    applyCustomRange,
    goToDate,
    currentRangeDefaults,
  };
}
