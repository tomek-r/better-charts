import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import type { Mt5BackendStatus, TerminalProcess } from '../../../shared/bridge/types';

/** While the notice is up the user may start MT5 or attach the EA, so its wording follows what they do. */
const TERMINAL_PROCESS_RECHECK_MS = 5_000;

/** Whether the MetaTrader 5 terminal process runs; a rejected inspection is `unknown`, not a stopped terminal. */
async function loadTerminalProcess(): Promise<TerminalProcess> {
  try {
    const status = await invoke<Mt5BackendStatus>('get_mt5_backend_status');
    return status.terminalProcess;
  } catch {
    return 'unknown';
  }
}

/**
 * The terminal process state while `active`: asked once at once, then every 5 s. An answer that arrives
 * after the hook went inactive, or after a newer question, is dropped; nothing is asked while inactive.
 */
export function useTerminalProcess(active: boolean): TerminalProcess | undefined {
  const [terminalProcess, setTerminalProcess] = useState<TerminalProcess | undefined>(undefined);

  useEffect(() => {
    if (!active) {
      return undefined;
    }
    let latestRequest: symbol | undefined;
    let stillActive = true;
    const ask = () => {
      const request = Symbol('terminal-process-question');
      latestRequest = request;
      void loadTerminalProcess().then((answer) => {
        if (stillActive && request === latestRequest) {
          setTerminalProcess(answer);
        }
      });
    };
    ask();
    const recheck = setInterval(ask, TERMINAL_PROCESS_RECHECK_MS);
    return () => {
      stillActive = false;
      clearInterval(recheck);
      // A later show must not flash the previous show's wording before its own answer.
      setTerminalProcess(undefined);
    };
  }, [active]);

  return terminalProcess;
}
