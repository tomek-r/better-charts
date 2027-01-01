import { Component, type ReactNode } from 'react';
import { errorText } from '../../errorText';

interface AppErrorBoundaryProps {
  readonly children: ReactNode;
  readonly onReload: () => void;
}

interface AppErrorBoundaryState {
  readonly failure: { readonly message: string } | undefined;
}

function AppErrorScreen({ message, onReload }: { message: string; onReload: () => void }) {
  return (
    <div className="app-error-screen" role="alert" data-tauri-drag-region="">
      <h1>Better Charts has stopped</h1>
      <p>
        A part of the window failed. Reload to open it again. If you were sending an order, check it in MetaTrader 5
        first.
      </p>
      {message !== '' && <pre>{message}</pre>}
      <button type="button" className="primary-button" onClick={onReload}>
        Reload
      </button>
    </div>
  );
}

/**
 * Shows a readable screen with a Reload button instead of a blank window: React unmounts the whole
 * tree for an error no boundary catches, so one thrown while rendering or in an effect would
 * otherwise leave nothing on screen. It catches render and effect errors only, not those of event
 * handlers or promises, and it stands outside every provider because a provider can throw too.
 */
export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { failure: undefined };

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    return { failure: { message: errorText(error) } };
  }

  render(): ReactNode {
    const { failure } = this.state;
    if (failure === undefined) {
      return this.props.children;
    }
    return <AppErrorScreen message={failure.message} onReload={this.props.onReload} />;
  }
}
