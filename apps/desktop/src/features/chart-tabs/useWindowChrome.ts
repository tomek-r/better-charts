import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface WindowChromeState {
  readonly maximized: boolean;
  readonly fullscreen: boolean;
  minimize(): void;
  toggleMaximize(): void;
  close(): void;
}

type UnlistenFn = () => void | Promise<void>;

// macOS exits fullscreen asynchronously: WKWebView can fire DOM resize while tao still reports
// fullscreen=true, and windowDidExitFullScreen emits native resize/move events afterwards.
const SETTLE_DELAYS_MS = [150, 500] as const;

function currentAppWindow() {
  if (!isTauri()) {
    return null;
  }
  try {
    return getCurrentWindow();
  } catch {
    return null;
  }
}

function registerTauriListener(
  register: (() => Promise<UnlistenFn>) | undefined,
  isDisposed: () => boolean,
  unlisteners: UnlistenFn[],
): void {
  if (!register) {
    return;
  }
  void register()
    .then((unlisten) => {
      if (isDisposed()) {
        void Promise.resolve(unlisten()).catch(() => undefined);
      } else {
        unlisteners.push(unlisten);
      }
    })
    .catch(() => undefined);
}

/** Tracks native window maximize/fullscreen state and exposes minimize, maximize/restore, and close actions. */
export function useWindowChrome(enabled: boolean): WindowChromeState {
  const [maximized, setMaximized] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const maximizedSeqRef = useRef(0);
  const fullscreenSeqRef = useRef(0);

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    const appWindow = currentAppWindow();
    if (appWindow === null) {
      return undefined;
    }
    let disposed = false;
    const settleTimers: number[] = [];
    const unlisteners: UnlistenFn[] = [];

    const clearSettleTimers = (): void => {
      while (settleTimers.length > 0) {
        const timerId = settleTimers.pop();
        if (timerId !== undefined) {
          window.clearTimeout(timerId);
        }
      }
    };

    const syncState = (): void => {
      const maximizedSeq = ++maximizedSeqRef.current;
      void appWindow
        .isMaximized()
        .then((next) => {
          if (!disposed && maximizedSeq === maximizedSeqRef.current) {
            setMaximized(next);
          }
        })
        .catch(() => undefined);
      const fullscreenSeq = ++fullscreenSeqRef.current;
      void appWindow
        .isFullscreen()
        .then((next) => {
          if (!disposed && fullscreenSeq === fullscreenSeqRef.current) {
            setFullscreen(next);
          }
        })
        .catch(() => undefined);
    };

    const syncWithSettle = (): void => {
      syncState();
      clearSettleTimers();
      for (const delay of SETTLE_DELAYS_MS) {
        const timerId = window.setTimeout(() => {
          if (!disposed) {
            syncState();
          }
        }, delay);
        settleTimers.push(timerId);
      }
    };

    // Initial sync runs without settle timers so idle startup does not schedule delayed IPC calls.
    syncState();
    window.addEventListener('resize', syncWithSettle);
    window.addEventListener('focus', syncWithSettle);
    document.addEventListener('visibilitychange', syncWithSettle);
    const fullscreenQuery =
      typeof window.matchMedia === 'function' ? window.matchMedia('(display-mode: fullscreen)') : undefined;
    fullscreenQuery?.addEventListener('change', syncWithSettle);

    const isDisposed = () => disposed;
    registerTauriListener(
      typeof appWindow.onResized === 'function' ? () => appWindow.onResized(syncWithSettle) : undefined,
      isDisposed,
      unlisteners,
    );
    registerTauriListener(
      typeof appWindow.onMoved === 'function' ? () => appWindow.onMoved(syncWithSettle) : undefined,
      isDisposed,
      unlisteners,
    );
    registerTauriListener(
      typeof appWindow.onFocusChanged === 'function' ? () => appWindow.onFocusChanged(syncWithSettle) : undefined,
      isDisposed,
      unlisteners,
    );

    return () => {
      disposed = true;
      clearSettleTimers();
      window.removeEventListener('resize', syncWithSettle);
      window.removeEventListener('focus', syncWithSettle);
      document.removeEventListener('visibilitychange', syncWithSettle);
      fullscreenQuery?.removeEventListener('change', syncWithSettle);
      for (const unlisten of unlisteners) {
        void Promise.resolve(unlisten()).catch(() => undefined);
      }
    };
  }, [enabled]);

  const minimize = useCallback(() => {
    void currentAppWindow()
      ?.minimize()
      .catch(() => undefined);
  }, []);

  const toggleMaximize = useCallback(() => {
    const appWindow = currentAppWindow();
    if (appWindow === null) {
      return;
    }
    const seq = ++maximizedSeqRef.current;
    void appWindow
      .toggleMaximize()
      .then(() => appWindow.isMaximized())
      .then((next) => {
        if (seq === maximizedSeqRef.current) {
          setMaximized(next);
        }
      })
      .catch(() => undefined);
  }, []);

  const close = useCallback(() => {
    void currentAppWindow()
      ?.close()
      .catch(() => undefined);
  }, []);

  return { maximized, fullscreen, minimize, toggleMaximize, close };
}
