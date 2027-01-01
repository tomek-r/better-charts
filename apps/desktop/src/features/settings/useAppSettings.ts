import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { Mt5InstallReport } from '../../shared/bridge/types';
import type { FieldStore } from '../../shared/store/fieldStore';
import { loadAppSettings } from './appSettingsCommands';
import type { AppSettingsData } from './appSettingsData';
import { everyFileCompiledClean } from './setup/setup-guide-modal/installation/installText';

/** Where this device remembers that the setup finished, so the guide never returns on its own. */
const SETUP_COMPLETION_KEY = 'better-charts.setup-completed';

/** Stored value of a completed setup; any other value, and missing storage, reads as not completed. */
const COMPLETED_VALUE = 'true';

/** Whether this device has already finished the setup. Unavailable storage reads as not completed. */
function readSetupCompleted(): boolean {
  try {
    return window.localStorage.getItem(SETUP_COMPLETION_KEY) === COMPLETED_VALUE;
  } catch {
    return false;
  }
}

/** Remembers the completed setup for this device. Unavailable storage forgets it on the next launch. */
function saveSetupCompleted(): void {
  try {
    window.localStorage.setItem(SETUP_COMPLETION_KEY, COMPLETED_VALUE);
  } catch {
    // Storage is unavailable: the next launch shows the setup screen again.
  }
}

/** The three steps of the setup guide, in the order it walks them. */
export enum SetupGuideStep {
  Find = 'find',
  Install = 'install',
  Connect = 'connect',
}

/** The two presses the guide offers: the plain install, and the install that then restarts MT5. */
export type InstallButton = 'install' | 'installAndRestart';

/** The call in flight: which button started it, and whether it has reached the restart. */
export interface InstallRun {
  button: InstallButton;
  restarting: boolean;
}

/**
 * The setup guide's install, kept here rather than by the guide so a run outlives its
 * closing: the call in flight, the last report, the last refusal and the folder the user
 * chose, which a retry after reopening installs into again.
 */
export interface Mt5InstallState {
  run: InstallRun | undefined;
  report: Mt5InstallReport | undefined;
  error: string | undefined;
  /** The folder both presses install into, remembered so a reopened guide keeps the choice. */
  selectedKey: string | undefined;
}

/** Nothing has been installed yet. */
const emptyMt5InstallState: Mt5InstallState = {
  run: undefined,
  report: undefined,
  error: undefined,
  selectedKey: undefined,
};

/** The last run left something to fix: it failed, or one of its files did not compile clean. */
function lastRunLeftSomethingToFix({ report, error }: Mt5InstallState): boolean {
  return error !== undefined || (report !== undefined && !everyFileCompiledClean(report.files));
}

export interface AppSettingsState {
  settings: AppSettingsData | undefined;
  loadRequest: Promise<void>;
  isOpen: boolean;
  closing: boolean;
  /** The setup guide is open: over the settings dialog when that is open, over the window otherwise. */
  setupGuideOpen: boolean;
  /** The step of the guide on screen; the other steps keep their own state while it is elsewhere. */
  setupGuideStep: SetupGuideStep;
  /** Why MetaTrader 5 must be updated before the app can be used; latched until the update is finished. */
  mt5UpdateReason: string | undefined;
  /** Raised whenever the update guide must come back whole, so a guide already fading out is remounted. */
  setupGuideRevision: number;
  /**
   * The guide's install: the chosen folder, the run in flight, the last report and the last
   * error, so they outlive the guide.
   */
  mt5Install: Mt5InstallState;
  /** The setup completed while the guide was open: it is playing its slow exit before it goes. */
  setupGuideFinishing: boolean;
  /** The bridge connected while the guide was open: the finished screen stands over the chart. */
  setupCompleteShown: boolean;
  /** The finished screen replaces the blurred setup screen, so its backdrop stands at once instead of fading in. */
  setupCompleteOverSetupScreen: boolean;
  /** A blurred screen (the first-run setup screen or the after-setup waiting screen) is on the window right now. */
  blurredScreenShown: boolean;
  /** This device finished the setup, so the guide never opens on its own again. */
  setupCompleted: boolean;
  loadError: string | undefined;
  dismissedConfigurationError: string | undefined;
  notificationRevision: number;
}

export const initialAppSettingsState: AppSettingsState = {
  settings: undefined,
  loadRequest: Promise.resolve(),
  isOpen: false,
  closing: false,
  setupGuideOpen: false,
  setupGuideStep: SetupGuideStep.Find,
  mt5UpdateReason: undefined,
  setupGuideRevision: 0,
  mt5Install: emptyMt5InstallState,
  setupGuideFinishing: false,
  setupCompleteShown: false,
  setupCompleteOverSetupScreen: false,
  blurredScreenShown: false,
  setupCompleted: readSetupCompleted(),
  loadError: undefined,
  dismissedConfigurationError: undefined,
  notificationRevision: 0,
};

export type AppSettingsStore = FieldStore<AppSettingsState>;

/**
 * First launch: the app has just generated the bridge token, so an EA already attached in MT5
 * cannot know it. No dialog opens by itself; the setup screen's guide, once the user opens it,
 * hands the EA the new token. Every handler is stable, and so is the object carrying them, so the
 * provider hands the same identity to every consumer.
 */
export function useAppSettings(store: AppSettingsStore, tauriAvailable: boolean) {
  const settingsLoadGeneration = useRef(0);

  const loadSettings = useCallback(
    (errorMessage: string, onLoaded?: (next: AppSettingsData) => void) => {
      const generation = ++settingsLoadGeneration.current;
      const loadRequest = loadAppSettings()
        .then((next) => {
          if (generation !== settingsLoadGeneration.current) {
            return;
          }
          store.setField('settings', next);
          onLoaded?.(next);
        })
        .catch(() => {
          if (generation === settingsLoadGeneration.current) {
            store.setField('loadError', errorMessage);
          }
        });
      store.setField('loadRequest', loadRequest);
    },
    [store],
  );

  useEffect(
    () => () => {
      settingsLoadGeneration.current += 1;
    },
    [],
  );
  useEffect(() => {
    if (!tauriAvailable) {
      return;
    }
    loadSettings('Could not load app settings. Reopen settings to try again.', (next) => {
      if (next.configurationError && store.getState().mt5UpdateReason === undefined) {
        store.setField('isOpen', true);
      }
    });
    return () => {
      settingsLoadGeneration.current += 1;
    };
  }, [loadSettings, store, tauriAvailable]);

  // The guide stays on the window while MetaTrader 5 has to be updated first, whatever asks it to close.
  const closeSetupGuide = useCallback(() => {
    if (store.getState().mt5UpdateReason === undefined) {
      store.setField('setupGuideOpen', false);
    }
  }, [store]);
  const openSettings = useCallback(() => {
    // The lock owns the window: the guide stands alone and no settings dialog opens over it.
    if (store.getState().mt5UpdateReason !== undefined) {
      return;
    }
    store.setField('closing', false);
    closeSetupGuide();
    store.setField('dismissedConfigurationError', undefined);
    store.setField('loadError', undefined);
    loadSettings('Could not load app settings. Close and reopen settings to try again.');
    store.setField('isOpen', true);
  }, [closeSetupGuide, loadSettings, store]);
  // The guide stands on its own window, so any surface can open it without App settings
  // beneath it (e.g. a connection error offering to reinstall the bundled MT5 files);
  // App settings renders it nested when that dialog is already open.
  // A reopened guide returns the user where they left it: a run in flight keeps the step it
  // was left on, a failure or a file that did not compile clean opens at Install so it is on
  // screen, and with neither the guide starts at the first step, because the later steps build
  // on what that step finds.
  const openSetupGuide = useCallback(() => {
    const mt5Install = store.getState().mt5Install;
    if (mt5Install.run === undefined) {
      store.setField(
        'setupGuideStep',
        lastRunLeftSomethingToFix(mt5Install) ? SetupGuideStep.Install : SetupGuideStep.Find,
      );
    }
    store.setField('setupGuideOpen', true);
  }, [store]);
  const showSetupGuideStep = useCallback((step: SetupGuideStep) => store.setField('setupGuideStep', step), [store]);
  // The dialog keeps its focus trap mounted while the exit animation plays and
  // calls `exited` when it ends (AppSettingsDialog), which finishes the close.
  const close = useCallback(() => {
    if (!store.getState().closing) {
      store.setField('closing', true);
    }
  }, [store]);
  const exited = useCallback(() => {
    store.setField('isOpen', false);
    store.setField('closing', false);
    closeSetupGuide();
  }, [closeSetupGuide, store]);
  const showSetupComplete = useCallback(() => store.setField('setupCompleteShown', true), [store]);
  // "Happy trading" is the one place the setup counts as done: this device remembers it,
  // so the setup screen and the guide stay away from then on, connected or not.
  const dismissSetupComplete = useCallback(() => {
    saveSetupCompleted();
    store.setField('setupCompleted', true);
    store.setField('setupCompleteShown', false);
  }, [store]);
  // The guide has played its exit animation: it goes, and the finished screen takes the window.
  // The guide never shares the window with that screen, so it takes App settings with it when that
  // dialog sits beneath (its own exit animation still plays).
  const finishSetupGuide = useCallback(() => {
    const state = store.getState();
    // The finished screen takes the blur over at once when a blurred screen is still beneath it.
    store.setField('setupCompleteOverSetupScreen', state.blurredScreenShown);
    store.setField('setupGuideFinishing', false);
    closeSetupGuide();
    if (state.isOpen) {
      close();
    }
    showSetupComplete();
  }, [close, closeSetupGuide, showSetupComplete, store]);
  // The guide fades out first and `finishSetupGuide` runs once it is gone; with no guide on screen
  // there is nothing to fade, so the finish runs straight away.
  const completeSetup = useCallback(() => {
    if (store.getState().setupGuideOpen) {
      store.setField('setupGuideFinishing', true);
      return;
    }
    finishSetupGuide();
  }, [finishSetupGuide, store]);
  // An outdated MT5 component locks the window: the guide comes back whole, with its reason, and stays
  // until the update is finished, so an exit in flight, a finished screen and App settings all make way for it.
  const requireMt5Update = useCallback(
    (reason: string) => {
      store.setField('mt5UpdateReason', reason);
      store.setField('isOpen', false);
      store.setField('closing', false);
      store.setField('setupGuideFinishing', false);
      store.setField('setupCompleteShown', false);
      store.setField('setupGuideRevision', (revision) => revision + 1);
      openSetupGuide();
    },
    [openSetupGuide, store],
  );
  // The bridge answers without the refusal, so the update is done and the setup finishes as it always does.
  const finishMt5Update = useCallback(() => {
    if (store.getState().mt5UpdateReason === undefined) {
      return;
    }
    store.setField('mt5UpdateReason', undefined);
    completeSetup();
  }, [completeSetup, store]);
  const dismissConfigurationNotice = useCallback(
    () => store.setField('dismissedConfigurationError', store.getState().settings?.configurationError ?? undefined),
    [store],
  );
  const saved = useCallback(
    (next: AppSettingsData) => {
      settingsLoadGeneration.current += 1;
      store.setField('settings', next);
      store.setField('notificationRevision', (revision) => revision + 1);
      store.setField('dismissedConfigurationError', undefined);
      close();
    },
    [close, store],
  );

  return useMemo(
    () => ({
      openSettings,
      openSetupGuide,
      showSetupGuideStep,
      closeSetupGuide,
      close,
      exited,
      saved,
      dismissConfigurationNotice,
      dismissSetupComplete,
      completeSetup,
      finishSetupGuide,
      requireMt5Update,
      finishMt5Update,
    }),
    [
      openSettings,
      openSetupGuide,
      showSetupGuideStep,
      closeSetupGuide,
      close,
      exited,
      saved,
      dismissConfigurationNotice,
      dismissSetupComplete,
      completeSetup,
      finishSetupGuide,
      requireMt5Update,
      finishMt5Update,
    ],
  );
}

/** The handlers the settings dialog, the header notices and the setup flow call, stable across state changes. */
export type AppSettingsHandlers = ReturnType<typeof useAppSettings>;
