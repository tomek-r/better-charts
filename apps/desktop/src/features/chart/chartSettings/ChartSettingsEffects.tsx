import { useEffect, useMemo, useRef } from 'react';
import { errorText } from '../../../shared/errorText';
import { useFieldSetterSelector } from '../../../shared/store/fieldStore';
import { useAppTheme } from '../../../shared/theme/appTheme';
import { useNotifyError } from '../../../shared/ui/notification/ErrorNotifications';
import {
  useBridgeChartState,
  useBridgeConnectionSelector,
  useBridgeMarketSelector,
} from '../../bridge/bridgeSelectors';
import { useBridgeSessionHandles } from '../../bridge/BridgeSessionProvider';
import { useChartFootprint } from '../../footprint/useChartFootprint';
import { useChartResources } from '../ChartWorkspaceProvider';
import { chartScopeKey, useChartScope } from '../useChartScope';
import { barStyleAppearanceOf, volumeFootprintAppearance } from './barStyleAppearanceSetting';
import { chartAppearanceOf } from './canvasAppearanceSetting';
import { candlesFollowLast, priceBasisOf } from './chartPrice';
import { useChartSettings } from './ChartSettingsProvider';
import { loadedSettings, rethemeSettings, type ChartSettingsRecord } from './chartSettingsRecord';
import { scalesAppearanceOf } from './scalesAppearanceSetting';
import { statusLineAppearanceOf } from './statusLineAppearanceSetting';
import { tradingDisplayOptionsOf } from './tradingAppearanceSetting';
import { usePriceScaleModeRequests } from './usePriceScaleModeRequests';

/**
 * Applies the chart's settings effects without rendering, so the scopes that show a chart read one
 * state while the effects stay out of their way.
 */
export function ChartSettingsEffects({ record }: { record: ChartSettingsRecord }) {
  const { chart, chartBridge } = useChartResources();
  const brokerUtcOffsetMinutes = useBridgeConnectionSelector(({ status }) => status.brokerUtcOffsetMinutes) ?? null;
  const { symbol, timeframe } = useBridgeChartState();
  const { chartPriceBasisRef, tickBarsRef } = useBridgeSessionHandles();
  const scope = useChartScope();
  const scopeKey = chartScopeKey(scope);
  const notifyError = useNotifyError();
  const { settings, keep } = useChartSettings();
  const { fieldStore, settingsStore } = record;
  const setState = useFieldSetterSelector(fieldStore, ({ setState: writeState }) => writeState);
  const { resolved: resolvedTheme } = useAppTheme();
  const prevThemeRef = useRef(resolvedTheme);
  const symbolPriceBasis = useBridgeMarketSelector(({ instrument }) =>
    instrument?.symbol === symbol ? instrument?.priceBasis : undefined,
  );
  const followsLast = candlesFollowLast(settings.chartPrice, timeframe, symbolPriceBasis);

  // Re-resolve un-overridden chart defaults and repaint canvas overlays when the resolved app theme changes.
  useEffect(() => {
    if (prevThemeRef.current === resolvedTheme) {
      return;
    }
    prevThemeRef.current = resolvedTheme;
    setState((current) => rethemeSettings(current));
    chart.current?.refreshTheme();
  }, [chart, resolvedTheme, setState]);

  // The chart opens on the settings of the account and symbol on screen; a refused load is reported
  // and the chart falls back to template defaults, not to a scope it could not read.
  useEffect(() => {
    if (!scope) {
      return;
    }
    let scopeChanged = false;
    settingsStore
      .load(scope)
      .then((stored) => {
        if (scopeChanged) {
          return;
        }
        setState((current) => loadedSettings(current, scopeKey, stored));
      })
      .catch((error: unknown) => {
        if (scopeChanged) {
          return;
        }
        notifyError(errorText(error));
        setState((current) => loadedSettings(current, scopeKey, undefined));
      });
    return () => {
      scopeChanged = true;
    };
  }, [notifyError, scope, scopeKey, setState, settingsStore]);

  // The L toggle asks for the other price scale mode, kept like an edit of the Scales rows so it
  // reaches the engine the same way.
  usePriceScaleModeRequests(settings, keep);

  // The shown tick interval's bars are rebuilt from the price it names; the session ref holds the
  // choice because a run may not have published its source yet, and every later read asks the ref.
  const chartTickPriceBasis = priceBasisOf(settings.chartPrice);
  useEffect(() => {
    if (chartPriceBasisRef.current === chartTickPriceBasis) {
      return;
    }
    chartPriceBasisRef.current = chartTickPriceBasis;
    // The bars on screen were built from the price before this one: the host reads that interval again.
    tickBarsRef.current?.restart();
  }, [chartTickPriceBasis, chartPriceBasisRef, tickBarsRef]);

  // The engine formats its axis and readout in the chart's zone; the bars themselves never move.
  useEffect(() => {
    chart.current?.setTimeZone(settings.timeZone, brokerUtcOffsetMinutes);
  }, [brokerUtcOffsetMinutes, chart, settings.timeZone]);

  // The bar style values object is the dependency, so every preview and every keep reaches the
  // chart, while a change to another bar style leaves it alone.
  const barStyle = settings.barStyle;
  const barStyleValues = settings.barStyles[barStyle];
  useEffect(() => {
    chart.current?.setBarStyle(barStyleAppearanceOf(barStyle, barStyleValues));
  }, [barStyle, barStyleValues, chart]);

  // The host computes the footprint rows from the bars' ticks, so its footprint follows the style:
  // on with its appearance while it draws, off while another style does.
  const footprintAppearance = useMemo(
    () => (barStyle === 'volumeFootprint' ? volumeFootprintAppearance(barStyleValues) : null),
    [barStyle, barStyleValues],
  );
  useChartFootprint({ chart, appearance: footprintAppearance, symbol, timeframe, bridge: chartBridge });

  // Hiding stops the price bars and the last price they label; the drawings and indicators keep
  // drawing.
  useEffect(() => {
    chart.current?.setPriceBarsHidden(settings.priceBarsHidden);
  }, [chart, settings.priceBarsHidden]);

  // The canvas object is the dependency, so every preview and every keep reaches the chart, while a
  // change to another tab's settings leaves it alone.
  useEffect(() => {
    chart.current?.setChartAppearance(chartAppearanceOf(settings.canvas));
  }, [chart, settings.canvas]);

  // The scales object is the dependency, so every preview and every keep reaches the chart: the A/L
  // row, the price scale's direction and spacing, the symbol and countdown tags, the Bid/Ask quote,
  // the last price, the time axis labels, the pointer and the footer clock.
  useEffect(() => {
    chart.current?.setScalesAppearance(scalesAppearanceOf(settings.scales));
  }, [chart, settings.scales]);

  // The last price is drawn beside the quote only while the candles end on it, so the chart is told
  // whether its candles are built from it: a price the user pinned counts only on the tick-built
  // intervals, while a regular timeframe comes from MT5 already built from the symbol's chart mode.
  useEffect(() => {
    chart.current?.setCandlesFollowLast(followsLast);
  }, [chart, followsLast]);

  // The status line object is the dependency, so every preview and every keep reaches the chart's
  // OHLC line and indicator legend rows.
  useEffect(() => {
    chart.current?.statusLine().setAppearance(statusLineAppearanceOf(settings.statusLine));
  }, [chart, settings.statusLine]);

  // The trading object is the dependency, so every preview and every keep reaches the chart's
  // positions, orders, their controls, P&L labels and price line widths.
  useEffect(() => {
    chart.current?.setTradingDisplayOptions(tradingDisplayOptionsOf(settings.trading));
  }, [chart, settings.trading]);

  return null;
}
