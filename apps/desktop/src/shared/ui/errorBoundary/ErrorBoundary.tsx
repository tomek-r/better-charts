import { Component, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  readonly children: ReactNode;
  readonly fallback: ReactNode;
}

interface ErrorBoundaryState {
  readonly failed: boolean;
}

/**
 * Replaces its children with the fallback once one of them throws: React unmounts the whole tree for
 * an error no boundary catches, so one thrown while rendering or in an effect would otherwise leave
 * nothing on screen. It catches render and effect errors only, not those of event handlers or
 * promises, and the fallback never shows the error's own text, which React writes to the console.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { failed: true };
  }

  render(): ReactNode {
    if (!this.state.failed) {
      return this.props.children;
    }
    return this.props.fallback;
  }
}
