import { createContext, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { createFieldStore } from '../../shared/store/fieldStore';
import { useRequiredContext } from '../../shared/context/useRequiredContext';
import {
  useAppSettings,
  initialAppSettingsState,
  type AppSettingsHandlers,
  type AppSettingsState,
  type AppSettingsStore,
  type Mt5InstallState,
  type SetupGuideStep,
} from './useAppSettings';
import type { AppSettingsData } from './appSettingsData';

export type AppSettingsViewState = AppSettingsHandlers & {
  settings: AppSettingsData | undefined;
  loadRequest: Promise<void>;
  isOpen: boolean;
  closing: boolean;
  setupGuideOpen: boolean;
  setupGuideStep: SetupGuideStep;
  setupGuideFinishing: boolean;
  setupCompleteShown: boolean;
  setupCompleteOverSetupScreen: boolean;
  setupCompleted: boolean;
  loadError: string | undefined;
  notificationRevision: number;
  configurationNotice: string | null | undefined;
};

interface AppSettingsContextValue {
  store: AppSettingsStore;
  actions: AppSettingsHandlers;
}

const AppSettingsContext = createContext<AppSettingsContextValue | null>(null);

/** One message per caller, so a hook used outside the provider names itself in its error. */
function useSettingsContext(hookName: string): AppSettingsContextValue {
  return useRequiredContext(AppSettingsContext, `${hookName} must be used within AppSettingsProvider.`);
}

function useSettingsStore(hookName: string): AppSettingsStore {
  return useSettingsContext(hookName).store;
}

export function AppSettingsProvider({ children, tauriAvailable }: { children: ReactNode; tauriAvailable: boolean }) {
  const [store] = useState(() => createFieldStore(initialAppSettingsState));
  const handlers = useAppSettings(store, tauriAvailable);
  const contextValue = useMemo(() => ({ store, actions: handlers }), [handlers, store]);

  return <AppSettingsContext value={contextValue}>{children}</AppSettingsContext>;
}

const selectConfigurationNotice = (state: AppSettingsState) =>
  state.settings?.configurationError !== state.dismissedConfigurationError
    ? state.settings?.configurationError
    : undefined;

export function useAppSettingsView(): AppSettingsViewState {
  const { store, actions } = useSettingsContext('useAppSettingsView');
  const view = useStore(
    store,
    useShallow((state) => ({
      settings: state.settings,
      loadRequest: state.loadRequest,
      isOpen: state.isOpen,
      closing: state.closing,
      setupGuideOpen: state.setupGuideOpen,
      setupGuideStep: state.setupGuideStep,
      setupGuideFinishing: state.setupGuideFinishing,
      setupCompleteShown: state.setupCompleteShown,
      setupCompleteOverSetupScreen: state.setupCompleteOverSetupScreen,
      setupCompleted: state.setupCompleted,
      loadError: state.loadError,
      notificationRevision: state.notificationRevision,
      configurationNotice: selectConfigurationNotice(state),
    })),
  );

  return { ...view, ...actions };
}

/** The handlers object is stable, so its identity never changes and no consumer re-renders through it. */
export function useAppSettingsActions(): AppSettingsHandlers {
  return useSettingsContext('useAppSettingsActions').actions;
}

/**
 * One primitive subscription to the settings store per hook below, so a settings change reaches only
 * the components that ask for it, never the whole header.
 */
function useSettingsSelector<T>(hookName: string, selector: (state: AppSettingsState) => T): T {
  const store = useSettingsStore(hookName);
  return useStore(store, selector);
}

/** The step of the setup guide on screen. */
export function useSetupGuideStep(): SetupGuideStep {
  return useSettingsSelector('useSetupGuideStep', (state) => state.setupGuideStep);
}

/** Whether the setup guide is open, over the settings dialog or over the window. */
export function useSetupGuideOpen(): boolean {
  return useSettingsSelector('useSetupGuideOpen', (state) => state.setupGuideOpen);
}

/** Why MetaTrader 5 must be updated before the app can be used; `undefined` once the update is done. */
export function useMt5UpdateReason(): string | undefined {
  return useSettingsSelector('useMt5UpdateReason', (state) => state.mt5UpdateReason);
}

/** Changes whenever the guide must come back whole, so a guide already fading out is remounted. */
export function useSetupGuideRevision(): number {
  return useSettingsSelector('useSetupGuideRevision', (state) => state.setupGuideRevision);
}

/** Whether the finished screen stands over the chart. */
export function useSetupCompleteShown(): boolean {
  return useSettingsSelector('useSetupCompleteShown', (state) => state.setupCompleteShown);
}

/** Whether the settings dialog is open. */
export function useSettingsDialogOpen(): boolean {
  return useSettingsSelector('useSettingsDialogOpen', (state) => state.isOpen);
}

/** Whether the finished screen replaces a blurred screen, so its backdrop stands at once. */
export function useSetupCompleteOverSetupScreen(): boolean {
  return useSettingsSelector('useSetupCompleteOverSetupScreen', (state) => state.setupCompleteOverSetupScreen);
}

/** The bridge token of the saved settings; `undefined` until the settings load. */
export function useBridgeToken(): string | undefined {
  return useSettingsSelector('useBridgeToken', (state) => state.settings?.mt5BridgeSettings.token);
}

/** The configuration error to show, `undefined` once dismissed. */
export function useConfigurationNotice(): string | null | undefined {
  return useSettingsSelector('useConfigurationNotice', selectConfigurationNotice);
}

/** Changes whenever settings are saved, so a notice that was dismissed shows again. */
export function useNotificationRevision(): number {
  return useSettingsSelector('useNotificationRevision', (state) => state.notificationRevision);
}

/** Operating system the app runs on; `undefined` until the settings load. */
export function useAppPlatform(): AppSettingsData['platform'] | undefined {
  return useSettingsSelector('useAppPlatform', (state) => state.settings?.platform);
}

/** Whether this device finished the setup, so the guide never opens on its own again. */
export function useSetupCompleted(): boolean {
  return useSettingsSelector('useSetupCompleted', (state) => state.setupCompleted);
}

/** Whether the setup guide stands over the window rather than inside App settings. */
export function useStandaloneGuideOpen(): boolean {
  return useSettingsSelector('useStandaloneGuideOpen', (state) => state.setupGuideOpen && !state.isOpen);
}

/**
 * Whether the guide's exit keeps an already blurred screen on the window until the finished screen
 * takes it over; the finish itself never brings a blur in.
 */
export function useBlurHeldWhileGuideFinishes(): boolean {
  return useSettingsSelector(
    'useBlurHeldWhileGuideFinishes',
    (state) => state.setupGuideFinishing && state.blurredScreenShown,
  );
}

/** Whether the setup guide, its exit or its finished screen holds the window. */
export function useSetupFlowOnScreen(): boolean {
  return useSettingsSelector(
    'useSetupFlowOnScreen',
    (state) => state.setupGuideOpen || state.setupGuideFinishing || state.setupCompleteShown,
  );
}

/**
 * Tells the settings store that a blurred screen sits on the window, so the finished screen knows
 * whether it replaces a blur or has to fade its own in.
 */
export function useReportBlurredScreen(shown: boolean): void {
  const store = useSettingsStore('useReportBlurredScreen');
  useEffect(() => {
    store.setField('blurredScreenShown', shown);
    return () => store.setField('blurredScreenShown', false);
  }, [shown, store]);
}

/** The setup guide's install state, with the ways to change it and to read it back from the store. */
export interface Mt5InstallHandle {
  mt5Install: Mt5InstallState;
  /** Merges a change into the field, so a patch never drops the run another copy has in flight. */
  setMt5Install: (patch: Partial<Mt5InstallState>) => void;
  /** The store's current value, which a press reads instead of the run its own render saw. */
  readMt5Install: () => Mt5InstallState;
}

/**
 * The install state of the setup guide, held by the settings store so a run goes on when the guide
 * closes and a reopened guide shows it. Every mounted copy of the guide reads the same field, so no
 * second press can start a second run.
 */
export function useMt5Install(): Mt5InstallHandle {
  const store = useSettingsStore('useMt5Install');
  const mt5Install = useStore(store, (state) => state.mt5Install);
  const setMt5Install = useCallback(
    (patch: Partial<Mt5InstallState>) => store.setField('mt5Install', (previous) => ({ ...previous, ...patch })),
    [store],
  );
  const readMt5Install = useCallback(() => store.getState().mt5Install, [store]);
  return useMemo(() => ({ mt5Install, setMt5Install, readMt5Install }), [mt5Install, readMt5Install, setMt5Install]);
}
