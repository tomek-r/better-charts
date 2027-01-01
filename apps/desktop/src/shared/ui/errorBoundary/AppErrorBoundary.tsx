import type { ReactNode } from 'react';
import { ErrorBoundary } from './ErrorBoundary';

interface AppErrorBoundaryProps {
  readonly children: ReactNode;
  readonly onReload: () => void;
  readonly toolbar: ReactNode;
}

interface AppErrorScreenProps {
  readonly onReload: () => void;
  readonly toolbar: ReactNode;
}

function AppErrorScreen({ onReload, toolbar }: AppErrorScreenProps) {
  return (
    <div className="app-error-screen" data-tauri-drag-region="">
      {/* The crash may come from what the toolbar shows, and its own boundary keeps Reload reachable. */}
      <ErrorBoundary fallback={null}>{toolbar}</ErrorBoundary>
      <div className="app-error-message" role="alert" data-tauri-drag-region="">
        <h1>Better Charts has stopped</h1>
        <p>
          A part of the window failed. Reload to open it again. If you were sending an order, check it in MetaTrader 5
          first.
        </p>
        <button type="button" className="primary-button" onClick={onReload}>
          Reload
        </button>
      </div>
    </div>
  );
}

/**
 * Shows the app's error screen instead of a blank window. It stands outside every provider because a
 * provider can throw too.
 */
export function AppErrorBoundary({ children, onReload, toolbar }: AppErrorBoundaryProps) {
  return <ErrorBoundary fallback={<AppErrorScreen onReload={onReload} toolbar={toolbar} />}>{children}</ErrorBoundary>;
}
