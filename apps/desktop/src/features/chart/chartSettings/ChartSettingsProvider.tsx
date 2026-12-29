import { createContext, useCallback, useMemo, useState, type ReactNode } from 'react';
import { useRequiredContext } from '../../../shared/context/useRequiredContext';
import { errorText } from '../../../shared/errorText';
import { useFieldSetterSelector, useStoreField } from '../../../shared/store/fieldStore';
import { useAppTheme } from '../../../shared/theme/appTheme';
import { useNotifyError } from '../../../shared/ui/notification/ErrorNotifications';
import { chartScopeKey, useChartScope } from '../useChartScope';
import { chartSettingsOverrides, defaultChartSettings, withTimeZone, type ChartSettings } from './chartSettings';
import { ChartSettingsEffects } from './ChartSettingsEffects';
import {
  createChartSettingsRecord,
  scopeSettings,
  type ChartSettingsRecord,
  type SettingsState,
} from './chartSettingsRecord';
import type { StoredChartSettings } from './chartSettingsStore';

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

const ChartIdentityContext = createContext<ChartIdentity | null>(null);
const ChartSettingsContext = createContext<ChartSettingsChoice | null>(null);

/** The settings of the scope the chart shows, kept for the account and symbol they were chosen on. */
function useChartSettingsChoice(
  { fieldStore, settingsStore }: ChartSettingsRecord,
  state: SettingsState | undefined,
): ChartSettingsChoice {
  const scope = useChartScope();
  const scopeKey = chartScopeKey(scope);
  const notifyError = useNotifyError();
  const { resolved: resolvedTheme } = useAppTheme();
  const setState = useFieldSetterSelector(fieldStore, ({ setState: writeState }) => writeState);

  const defaults = useMemo(() => {
    void resolvedTheme;
    return defaultChartSettings();
  }, [resolvedTheme]);
  const loaded = state !== undefined && state.scopeKey === scopeKey ? state : undefined;
  const kept = loaded?.kept ?? defaults;
  const settings = loaded?.preview ?? kept;
  const templateSettings = loaded?.template ?? defaults;

  const preview = useCallback(
    (next: ChartSettings) => {
      setState((current) => ({ ...scopeSettings(current, scopeKey), preview: next, chosenByUser: true }));
    },
    [scopeKey, setState],
  );

  // The choice reaches the chart first, so a store that refuses the save costs the user nothing but
  // the notice: what the chart shows stays what was chosen.
  const keep = useCallback(
    (next: ChartSettings) => {
      const overrides = chartSettingsOverrides(templateSettings, next);
      setState((current) => {
        const base = scopeSettings(current, scopeKey);
        const stored: StoredChartSettings = {
          templateId: base.stored?.templateId ?? '',
          template: base.stored?.template ?? {},
          overrides: chartSettingsOverrides(base.template, next),
        };
        return {
          ...base,
          stored,
          kept: next,
          preview: undefined,
          chosenByUser: true,
        };
      });
      if (!scope) {
        return;
      }
      settingsStore.saveOverrides(scope, overrides).catch((error: unknown) => notifyError(errorText(error)));
    },
    [notifyError, scope, scopeKey, setState, settingsStore, templateSettings],
  );

  const revert = useCallback(() => {
    setState((current) => (current === undefined ? current : { ...current, preview: undefined }));
  }, [setState]);

  const selectTimeZone = useCallback((zone: string) => keep(withTimeZone(kept, zone)), [keep, kept]);

  return useMemo<ChartSettingsChoice>(
    () => ({ settings, kept: loaded?.kept, preview, keep, revert, selectTimeZone }),
    [keep, loaded?.kept, preview, revert, selectTimeZone, settings],
  );
}

/**
 * The settings of the scope on screen, read inside the identity context that names the chart: a
 * scope is the chart id with the account and symbol the bridge shows, so the id is known first.
 */
function ChartSettingsChoiceProvider({ record, children }: { record: ChartSettingsRecord; children: ReactNode }) {
  const [state] = useStoreField(record.fieldStore, 'state');
  const choice = useChartSettingsChoice(record, state);
  return <ChartSettingsContext value={choice}>{children}</ChartSettingsContext>;
}

/** The settings one chart record holds, for every component that draws that chart. */
export function ChartSettingsScope({ record, children }: { record: ChartSettingsRecord; children: ReactNode }) {
  const [chartId] = useStoreField(record.fieldStore, 'chartId');
  const identity = useMemo<ChartIdentity>(() => ({ chartId }), [chartId]);

  return (
    <ChartIdentityContext value={identity}>
      <ChartSettingsChoiceProvider record={record}>{children}</ChartSettingsChoiceProvider>
    </ChartIdentityContext>
  );
}

/**
 * The chart the app draws and the settings it is drawn with: the template of its first saved chart,
 * and the overrides of the account and symbol it shows. Every chart component below reads them, so
 * a zone or a bar style chosen once is the one the whole chart draws with.
 */
export function ChartSettingsProvider({ children }: { children: ReactNode }) {
  // One record for the lifetime of the chart, so every load and save here reaches the same backend.
  const [record] = useState<ChartSettingsRecord>(() => createChartSettingsRecord());
  return (
    <ChartSettingsScope record={record}>
      {children}
      <ChartSettingsEffects record={record} />
    </ChartSettingsScope>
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
