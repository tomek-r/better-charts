import { useEffect, useMemo } from 'react';
import { errorText } from '../../../shared/errorText';
import { useFieldSetterSelector, useStoreField } from '../../../shared/store/fieldStore';
import { useNotifyError } from '../../../shared/ui/notification/ErrorNotifications';
import { useBridgeChartState, useBridgeConnectionSelector } from '../../bridge/bridgeSelectors';
import { useBridgeSessionHandles } from '../../bridge/BridgeSessionProvider';
import { useChartFootprint } from '../../footprint/useChartFootprint';
import { useChartResources } from '../ChartWorkspaceProvider';
import { chartScopeKey, useChartScope } from '../useChartScope';
import { barStyleAppearanceOf, volumeFootprintAppearance } from './barStyleAppearanceSetting';
import { chartAppearanceOf } from './canvasAppearanceSetting';
import { priceBasisOf } from './chartPrice';
import { useChartSettings } from './ChartSettingsProvider';
import { loadedSettings, type ChartSettingsRecord } from './chartSettingsRecord';
import { scalesAppearanceOf } from './scalesAppearanceSetting';
import { statusLineAppearanceOf } from './statusLineAppearanceSetting';
import { tradingDisplayOptionsOf } from './tradingAppearanceSetting';
import { usePriceScaleModeRequests } from './usePriceScaleModeRequests';

/**
 * Every effect the chart's settings have, run once per chart: the id the saved layout names, the
 * settings loaded for the scope on screen, and each of them applied to the engine. It renders
 * nothing, so the scopes that show a chart read one state while the effects stay out of their way.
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
  const [chartId, setChartId] = useStoreField(fieldStore, 'chartId');
  const setState = useFieldSetterSelector(fieldStore, ({ setState: writeState }) => writeState);

  // One chart per window: the first of the layout, which the store guarantees is there. A layout
  // that cannot be read leaves the id unknown, so no chart state is saved under an invented chart.
  useEffect(() => {
    if (chartId !== undefined) {
      return;
    }
    let layoutRead = false;
    settingsStore
      .loadLayout()
      .then((layout) => {
        if (!layoutRead) {
          setChartId(layout[0].chartId);
        }
      })
      .catch((error: unknown) => {
        if (!layoutRead) {
          notifyError(errorText(error));
        }
      });
    return () => {
      layoutRead = true;
    };
  }, [chartId, notifyError, setChartId, settingsStore]);

  // The chart opens on the settings of the account and symbol on screen. A load the backend
  // refuses is reported, and the chart falls back to its template defaults rather than to settings
  // of a scope it could not read.
  useEffect(() => {
    if (!scope) {
      return;
    }
    let scopeChanged = false;
    settingsStore
      .load(scope)
      .then((stored) => {
        // A load that lands after the scope moved on belongs to another window.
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

  // The L toggle on the chart asks for the other price scale mode; the mode is one of the scales
  // settings, so the request is kept like an edit of the Scales and lines tab's own rows.
  usePriceScaleModeRequests(settings, keep);

  // The Symbol tab's chart price rebuilds the shown tick interval's bars from the price it names. The choice
  // lives in the session's ref rather than in a run's `ChartTickBars`, because a run may not have published its
  // source yet; every read that source starts afterwards asks the ref.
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

  // The engine draws the chart's bar style: the candles, or the bar style series that draws every
  // other style. The chosen style's values object is the dependency, so every preview and every keep
  // reaches the chart, and a change to another bar style's settings leaves it alone.
  const barStyle = settings.barStyle;
  const barStyleValues = settings.barStyles[barStyle];
  useEffect(() => {
    chart.current?.setBarStyle(barStyleAppearanceOf(barStyle, barStyleValues));
  }, [barStyle, barStyleValues, chart]);

  // The footprint style draws rows the host computes from the bars' ticks, so the host's chart footprint
  // follows the style: on with the settings of its appearance while it draws, off while another style does.
  const footprintAppearance = useMemo(
    () => (barStyle === 'volumeFootprint' ? volumeFootprintAppearance(barStyleValues) : null),
    [barStyle, barStyleValues],
  );
  useChartFootprint({ chart, appearance: footprintAppearance, symbol, timeframe, bridge: chartBridge });

  // The engine draws the price bars while the object tree's bars row shows them. Hiding stops the bars
  // and the last price they label; the drawings and indicators keep drawing on the chart.
  const priceBarsHidden = settings.priceBarsHidden;
  useEffect(() => {
    chart.current?.setPriceBarsHidden(priceBarsHidden);
  }, [chart, priceBarsHidden]);

  // The engine paints the chart itself with the Canvas tab's settings. The canvas values object is
  // the dependency, so every preview and every keep reaches the chart, and a change to another tab's
  // settings leaves the chart's own paint alone.
  const canvasSettings = settings.canvas;
  useEffect(() => {
    chart.current?.setChartAppearance(chartAppearanceOf(canvasSettings));
  }, [canvasSettings, chart]);

  // The engine draws what the scales settings set: the A/L row, the price scale's direction and spacing,
  // the symbol name tag, the countdown tag, the Bid/Ask quote and the labels of the time axis, the pointer
  // and the footer clock. The scales values object is the dependency, so every preview and every keep
  // reaches the chart.
  const scalesSettings = settings.scales;
  useEffect(() => {
    chart.current?.setScalesAppearance(scalesAppearanceOf(scalesSettings));
  }, [chart, scalesSettings]);

  // The engine writes the OHLC line and the indicator legend rows with the Status line tab's settings.
  // The status line values object is the dependency, so every preview and every keep reaches the chart.
  const statusLineSettings = settings.statusLine;
  useEffect(() => {
    chart.current?.statusLine().setAppearance(statusLineAppearanceOf(statusLineSettings));
  }, [chart, statusLineSettings]);

  // The engine draws the trading overlays with the Trading tab's settings: the positions and orders,
  // the controls they reveal, the P&L they label and the width of their price lines. The trading values
  // object is the dependency, so every preview and every keep reaches the chart.
  const tradingSettings = settings.trading;
  useEffect(() => {
    chart.current?.setTradingDisplayOptions(tradingDisplayOptionsOf(tradingSettings));
  }, [chart, tradingSettings]);

  return null;
}
