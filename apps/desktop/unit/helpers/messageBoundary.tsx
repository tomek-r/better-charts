import { Component, type ReactNode } from 'react';

interface MessageBoundaryProps {
  readonly children: ReactNode;
  /** The role the fallback paragraph carries, for a case that finds it by role. */
  readonly role?: 'alert';
}

interface MessageBoundaryState {
  readonly caught: boolean;
  readonly message: string;
}

/**
 * Shows the message of the error its children throw, so a case can read the exact text. `caught` keeps the
 * fallback rendered even when the message is empty, so the failing child is never rendered again in a loop.
 */
export class MessageBoundary extends Component<MessageBoundaryProps, MessageBoundaryState> {
  state: MessageBoundaryState = { caught: false, message: '' };

  static getDerivedStateFromError(error: Error): MessageBoundaryState {
    return { caught: true, message: error.message };
  }

  render(): ReactNode {
    const { caught, message } = this.state;
    return caught ? <p role={this.props.role}>{message}</p> : this.props.children;
  }
}
