import { createContext, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useRequiredContext } from '../../../shared/context/useRequiredContext';
import { errorText } from '../../../shared/errorText';
import { useNotifyError } from '../../../shared/ui/notification/ErrorNotifications';
import { useBridgeChartState, useBridgeConnectionSelector } from '../../bridge/bridgeSelectors';
import { useBridgeSessionHandles } from '../../bridge/BridgeSessionProvider';
import { useChartFootprint } from '../../footprint/useChartFootprint';
import { useChartResources } from '../ChartWorkspaceProvider';
import { chartScopeKey, useChartScope } from '../useChartScope';
import { barStyleAppearanceOf, volumeFootprintAppearance } from './barStyleAppearanceSetting';
import { chartAppearanceOf } from './canvasAppearanceSetting';
import { priceBasisOf } from './chartPrice';
import {
  chartSettingsOverrides,
  DEFAULT_CHART_SETTINGS,
  resolveChartSettings,
  withTimeZone,
  type ChartSettings,
} from './chartSettings';
import { createTauriChartSettingsStore, type ChartSettingsStore, type StoredChartSettings } from './chartSettingsStore';
import { scalesAppearanceOf } from './scalesAppearanceSetting';
import { statusLineAppearanceOf } from './statusLineAppearanceSetting';
import { tradingDisplayOptionsOf } from './tradingAppearanceSetting';
import { usePriceScaleModeRequests } from './usePriceScaleModeRequests';

/** What the settings of the chart on screen offer: what it shows, and the ways to change it. */
interface ChartSettingsChoice {
  /** The settings the chart shows now, the settings dialog's preview included. */
  readonly settings: ChartSettings;
  /**
   * The settings the chart keeps for the scope on screen, without a dialog's preview; undefined until
   * they are loaded.
   */
  readonly kept: ChartSettings | undefined;
  /** Shows `next` without saving it, so the chart follows the dialog. */
  preview(next: ChartSettings): void;
  /** Shows `next` and stores it as this chart's overrides for the account and symbol on screen. */
  keep(next: ChartSettings): void;
  /** Drops the preview and shows the settings the chart kept. */
  revert(): void;
  /** Keeps the chart in `zone` by storing it among this chart's overrides. */
  selectTimeZone(zone: string): void;
}

/** Which chart the app draws, held apart from its settings so naming it costs no re-render. */
interface ChartIdentity {
  readonly chartId: string | undefined;
}

/** The settings the chart holds for the scope on screen, and the preview the dialog is trying. */
interface SettingsState {
  /** The scope the settings were loaded for; undefined while the chart had none to load. */
  readonly scopeKey: string | undefined;
  readonly template: ChartSettings;
  readonly kept: ChartSettings;
  readonly preview: ChartSettings | undefined;
  /** Whether the user already chose settings for this scope, which a late load must not overwrite. */
  readonly chosenByUser: boolean;
}

const ChartIdentityContext = createContext<ChartIdentity | null>(null);
const ChartSettingsContext = createContext<ChartSettingsChoice | null>(null);

/** The state one scope's settings start as: its template, and the kept settings it resolves to. */
function settingsState(scopeKey: string | undefined, stored: StoredChartSettings | undefined): SettingsState {
  const template = stored === undefined ? resolveChartSettings([]) : resolveChartSettings([stored.template]);
  const kept = stored === undefined ? template : resolveChartSettings([stored.template, stored.overrides]);
  return { scopeKey, template, kept, preview: undefined, chosenByUser: false };
}

/** The state a load answers with, unless the user already chose settings for this same scope. */
function loadedSettings(
  current: SettingsState | undefined,
  scopeKey: string | undefined,
  stored: StoredChartSettings | undefined,
): SettingsState {
  if (current !== undefined && current.chosenByUser && current.scopeKey === scopeKey) {
    return current;
  }
  return settingsState(scopeKey, stored);
}

/** The state of the scope on screen: the one loaded for it, or the defaults while it has none. */
function scopeSettings(current: SettingsState | undefined, scopeKey: string | undefined): SettingsState {
  if (current !== undefined && current.scopeKey === scopeKey) {
    return current;
  }
  return settingsState(scopeKey, undefined);
}

/** The saved chart whose id the app draws, read once per provider. */
function useStoredChartId(store: ChartSettingsStore): string | undefined {
  const notifyError = useNotifyError();
  const [chartId, setChartId] = useState<string | undefined>(undefined);

  // One chart per window: the first of the layout, which the store guarantees is there. A layout
  // that cannot be read leaves the id unknown, so no chart state is saved under an invented chart.
  useEffect(() => {
    let layoutRead = false;
    store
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
  }, [notifyError, store]);

  return chartId;
}

/** The settings of the scope the chart shows, kept for the account and symbol they were chosen on. */
function useChartSettingsChoice(store: ChartSettingsStore): ChartSettingsChoice {
  const { chart, chartBridge } = useChartResources();
  const brokerUtcOffsetMinutes = useBridgeConnectionSelector(({ status }) => status.brokerUtcOffsetMinutes) ?? null;
  const { symbol, timeframe } = useBridgeChartState();
  const scope = useChartScope();
  const scopeKey = chartScopeKey(scope);
  const notifyError = useNotifyError();
  const [state, setState] = useState<SettingsState | undefined>(undefined);

  // The chart opens on the settings of the account and symbol on screen. A load the backend
  // refuses is reported, and the chart falls back to its template defaults rather than to settings
  // of a scope it could not read.
  useEffect(() => {
    if (!scope) {
      return;
    }
    let scopeChanged = false;
    store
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
  }, [notifyError, scope, scopeKey, store]);

  const loaded = state !== undefined && state.scopeKey === scopeKey ? state : undefined;
  const kept = loaded?.kept ?? DEFAULT_CHART_SETTINGS;
  const settings = loaded?.preview ?? kept;
  const templateSettings = loaded?.template ?? DEFAULT_CHART_SETTINGS;

  const preview = useCallback(
    (next: ChartSettings) => {
      setState((current) => ({ ...scopeSettings(current, scopeKey), preview: next, chosenByUser: true }));
    },
    [scopeKey],
  );

  // The choice reaches the chart first, so a store that refuses the save costs the user nothing but
  // the notice: what the chart shows stays what was chosen.
  const keep = useCallback(
    (next: ChartSettings) => {
      setState((current) => ({
        ...scopeSettings(current, scopeKey),
        kept: next,
        preview: undefined,
        chosenByUser: true,
      }));
      if (!scope) {
        return;
      }
      store
        .saveOverrides(scope, chartSettingsOverrides(templateSettings, next))
        .catch((error: unknown) => notifyError(errorText(error)));
    },
    [notifyError, scope, scopeKey, store, templateSettings],
  );

  const revert = useCallback(() => {
    setState((current) => (current === undefined ? current : { ...current, preview: undefined }));
  }, []);

  const selectTimeZone = useCallback((zone: string) => keep(withTimeZone(kept, zone)), [keep, kept]);

  // The L toggle on the chart asks for the other price scale mode; the mode is one of the scales
  // settings, so the request is kept like an edit of the Scales and lines tab's own rows.
  usePriceScaleModeRequests(settings, keep);

  // The Symbol tab's chart price rebuilds the shown tick interval's bars from the price it names. The choice
  // lives in the session's ref rather than in a run's `ChartTickBars`, because a run may not have published its
  // source yet; every read that source starts afterwards asks the ref.
  const chartTickPriceBasis = priceBasisOf(settings.chartPrice);
  const { chartPriceBasisRef, tickBarsRef } = useBridgeSessionHandles();
  useEffect(() => {
    if (chartPriceBasisRef.current === chartTickPriceBasis) {
      return;
    }
    chartPriceBasisRef.current = chartTickPriceBasis;
    // The bars on screen were built from the price before this one: the host reads that interval again.
    tickBarsRef.current?.restart();
  }, [chartTickPriceBasis, chartPriceBasisRef, tickBarsRef]);

  const choice = useMemo<ChartSettingsChoice>(
    () => ({ settings, kept: loaded?.kept, preview, keep, revert, selectTimeZone }),
    [keep, loaded?.kept, preview, revert, selectTimeZone, settings],
  );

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

  return choice;
}

/** The settings of the chart named above, for every component that draws with them. */
function ChartSettingsScope({ store, children }: { store: ChartSettingsStore; children: ReactNode }) {
  const choice = useChartSettingsChoice(store);
  return <ChartSettingsContext value={choice}>{children}</ChartSettingsContext>;
}

/**
 * The chart the app draws and the settings it is drawn with: the template of its first saved chart,
 * and the overrides of the account and symbol it shows. Every chart component below reads them, so
 * a zone or a bar style chosen once is the one the whole chart draws with.
 */
export function ChartSettingsProvider({ children }: { children: ReactNode }) {
  // One store for the lifetime of the chart, so every load and save here reaches the same backend.
  const [store] = useState<ChartSettingsStore>(createTauriChartSettingsStore);
  const chartId = useStoredChartId(store);
  const identity = useMemo<ChartIdentity>(() => ({ chartId }), [chartId]);
  return (
    <ChartIdentityContext value={identity}>
      <ChartSettingsScope store={store}>{children}</ChartSettingsScope>
    </ChartIdentityContext>
  );
}

/** The id of the chart on screen, undefined until the saved layout could be read. */
export function useChartId(): string | undefined {
  return useRequiredContext(ChartIdentityContext, 'useChartId must be used inside ChartSettingsProvider.').chartId;
}

/** The settings of the chart on screen, with the actions the settings dialog and pickers use. */
export function useChartSettings(): ChartSettingsChoice {
  return useRequiredContext(ChartSettingsContext, 'useChartSettings must be used inside ChartSettingsProvider.');
}
