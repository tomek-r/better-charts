import { invoke, isTauri } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { errorText } from '../../../../../shared/errorText';
import type { Mt5InstallationView, Mt5InstallReport, Mt5RestartReport } from '../../../../../shared/bridge/types';
import { useMt5Install } from '../../../AppSettingsProvider';
import type { InstallButton } from '../../../useAppSettings';
import { chooseTarget, installTargets, type InstallTarget } from './installTargets';
import { everyFileCompiledClean } from './installText';

/** Everything the install steps render: the folders, the step in flight and the last report. */
export interface InstallToMt5View {
  shellAvailable: boolean;
  installations: Mt5InstallationView[] | undefined;
  targets: InstallTarget[];
  selected: InstallTarget | undefined;
  withoutDataFolder: Mt5InstallationView[];
  results: Mt5InstallReport | undefined;
  pressed: InstallButton | undefined;
  restarting: boolean;
  busy: boolean;
  error: string | undefined;
  chooseDataFolder: (key: string) => void;
  adoptInstallations: (found: Mt5InstallationView[]) => void;
  /** Both presses install into the selected folder; without a selection they do nothing. */
  install: () => Promise<void>;
  installAndRestart: () => Promise<void>;
}

/** Both commands name the same folder: the install writes it and the restart reopens that terminal on it. */
function targetArgs(target: InstallTarget): { terminalPath: string; mql5Path: string } {
  return { terminalPath: target.terminalPath, mql5Path: target.mql5Path };
}

/**
 * The install state: the list of folders belongs to the guide that shows them, while the chosen
 * folder, the run in flight, the last report and the last error live in the settings store, so a
 * run goes on when the guide closes, a reopened guide shows it, and a retry installs into the
 * folder the user chose. The list, install and restart commands are its only ways to reach the
 * backend. `onCleanInstall` runs once either button has left nothing to fix: the guide then asks
 * for the connection.
 */
export function useInstallToMt5(onCleanInstall: () => void): InstallToMt5View {
  const shellAvailable = isTauri();
  const [installations, setInstallations] = useState<Mt5InstallationView[]>();
  // The list is asked again on every open, so its failure belongs to the guide that asked.
  const [listError, setListError] = useState<string>();
  const { mt5Install, setMt5Install, readMt5Install } = useMt5Install();

  useEffect(() => {
    if (!shellAvailable) {
      return;
    }
    let mounted = true;
    invoke<Mt5InstallationView[]>('list_mt5_installations')
      .then((found) => {
        if (mounted) {
          setInstallations(found);
        }
      })
      .catch((failure: unknown) => {
        if (mounted) {
          setListError(errorText(failure));
        }
      });
    return () => {
      mounted = false;
    };
  }, [shellAvailable]);

  const targets = installations ? installTargets(installations) : [];
  const selected = chooseTarget(targets, mt5Install.selectedKey);
  const withoutDataFolder = (installations ?? []).filter((installation) => installation.dataFolders.length === 0);
  // A clean run says nothing and shows no rows; anything left to fix keeps the detailed rows below the buttons.
  const results =
    mt5Install.report !== undefined && everyFileCompiledClean(mt5Install.report.files) ? undefined : mt5Install.report;

  /** Another folder clears the report and refusal of the one before it; a run in flight stays. */
  function clearResults() {
    setListError(undefined);
    setMt5Install({ report: undefined, error: undefined });
  }

  /** Chooses the folder both presses install into, dropping the last run's report and refusal. */
  function chooseDataFolder(key: string) {
    setMt5Install({ selectedKey: key });
    clearResults();
  }

  /** The list a folder pick produced: the picked installation comes first, so it is the selected one. */
  function adoptInstallations(found: Mt5InstallationView[]) {
    setInstallations(found);
    setMt5Install({ selectedKey: undefined });
    clearResults();
  }

  /**
   * One press installs both files; the restart button adds the restart once every file compiled
   * clean. A report with something to fix ends the run there, so the rows can say what; a refusal
   * leaves the terminal as it was, with only the error. A clean run of either button hands the
   * guide on to the connection step. Without a selected folder there is nothing to install into,
   * so the press does nothing, and the run is read from the store, so a press in one mounted copy
   * of the guide sees the run another one started.
   */
  async function runInstall(button: InstallButton): Promise<void> {
    if (readMt5Install().run !== undefined || selected === undefined) {
      return;
    }
    setMt5Install({ run: { button, restarting: false }, report: undefined, error: undefined });
    try {
      const installed = await invoke<Mt5InstallReport>('install_to_mt5', targetArgs(selected));
      setMt5Install({ report: installed });
      if (!everyFileCompiledClean(installed.files)) {
        return;
      }
      if (button === 'install') {
        onCleanInstall();
        return;
      }
      setMt5Install({ run: { button, restarting: true } });
      await invoke<Mt5RestartReport>('restart_mt5_with_ea', targetArgs(selected));
      onCleanInstall();
    } catch (failure) {
      setMt5Install({ error: errorText(failure) });
    } finally {
      setMt5Install({ run: undefined });
    }
  }

  return {
    shellAvailable,
    installations,
    targets,
    selected,
    withoutDataFolder,
    results,
    pressed: mt5Install.run?.button,
    restarting: mt5Install.run?.restarting ?? false,
    busy: mt5Install.run !== undefined,
    error: mt5Install.error ?? listError,
    chooseDataFolder,
    adoptInstallations,
    install: () => runInstall('install'),
    installAndRestart: () => runInstall('installAndRestart'),
  };
}
