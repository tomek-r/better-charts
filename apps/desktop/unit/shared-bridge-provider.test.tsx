// @vitest-environment jsdom
import { cleanup, render, renderHook, screen } from '@testing-library/react';
import { Component, useState, type ReactNode } from 'react';
import { afterEach, expect, test } from 'vitest';
import { SharedBridgeProvider, useSharedBridge } from '../src/features/bridge/SharedBridgeProvider';

afterEach(cleanup);

/** The refusal a chart reads when its hook runs where no provider is above it. */
const OUTSIDE_PROVIDER = 'useSharedBridge must be used inside SharedBridgeProvider.';

/** Mounts the provider above the hook under test, the way a page mounts it above its charts. */
function SharedBridgeWrapper({ children }: { children: ReactNode }): ReactNode {
  return <SharedBridgeProvider>{children}</SharedBridgeProvider>;
}

/** Renders what a chart reads from the shared connection store, so a case sees what the provider handed down. */
function ConnectionProbe(): ReactNode {
  const { stores } = useSharedBridge();
  const { status, tauriAvailable } = stores.connection.getState();
  return <span data-testid="connection-probe">{`${status.state} tauri=${String(tauriAvailable)}`}</span>;
}

/** Renders whether the bridge it reads stayed one object while the provider above it re-rendered. */
function BridgeIdentityProbe({ revision }: { revision: number }): ReactNode {
  const bridge = useSharedBridge();
  const [firstBridge] = useState(bridge);
  const identity = bridge === firstBridge ? 'same' : 'new';
  return <span data-testid="bridge-identity">{`revision ${revision}: ${identity}`}</span>;
}

/** Calls the hook where no provider is above it, so its refusal reaches the boundary around it. */
function UnbridgedChart(): ReactNode {
  useSharedBridge();
  return null;
}

interface RefusalBoundaryProps {
  readonly children: ReactNode;
  /** The message of every error the boundary caught, in the order the renders threw them. */
  readonly messages: string[];
}

interface RefusalBoundaryState {
  readonly failed: boolean;
}

/** Catches the error a render throws, so a case reads the message the hook refused the caller with. */
class RefusalBoundary extends Component<RefusalBoundaryProps, RefusalBoundaryState> {
  constructor(props: RefusalBoundaryProps) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError(): RefusalBoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: Error): void {
    this.props.messages.push(error.message);
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

test('renders every child it is given', () => {
  render(
    <SharedBridgeProvider>
      <span data-testid="chart-pane">chart pane</span>
      <span data-testid="status-bar">status bar</span>
    </SharedBridgeProvider>,
  );

  expect(screen.getByTestId('chart-pane').textContent).toBe('chart pane');
  expect(screen.getByTestId('status-bar').textContent).toBe('status bar');
});

test('a chart below it reads the shared connection the provider started', () => {
  render(
    <SharedBridgeProvider>
      <ConnectionProbe />
    </SharedBridgeProvider>,
  );

  expect(screen.getByTestId('connection-probe').textContent).toBe('disconnected tauri=true');
});

test('useSharedBridge hands out the shared stores at their starting values', () => {
  const { result } = renderHook(() => useSharedBridge(), { wrapper: SharedBridgeWrapper });

  expect(result.current.stores.connection.getState()).toStrictEqual({
    status: { state: 'disconnected', message: 'Waiting for the local bridge to start.' },
    tauriAvailable: true,
  });
  expect(result.current.stores.account.getState()).toStrictEqual({ account: undefined });
  expect(result.current.stores.portfolio.getState()).toStrictEqual({ portfolio: undefined });
});

test('useSharedBridge hands out a startup handshake its charts join', async () => {
  const { result } = renderHook(() => useSharedBridge(), { wrapper: SharedBridgeWrapper });
  const handed: string[] = [];

  result.current.startup.join(Promise.resolve('EURUSD bars'), (state) => {
    handed.push(state);
  });
  result.current.startup.settle(true);

  await expect(result.current.startup.settled).resolves.toBe(true);
  await expect(result.current.startup.joinedReads()).resolves.toBeUndefined();
  expect(handed).toStrictEqual(['EURUSD bars']);
});

test('the provider keeps the one bridge it created when its subtree re-renders', () => {
  const { rerender } = render(
    <SharedBridgeProvider>
      <BridgeIdentityProbe revision={0} />
    </SharedBridgeProvider>,
  );

  rerender(
    <SharedBridgeProvider>
      <BridgeIdentityProbe revision={1} />
    </SharedBridgeProvider>,
  );

  expect(screen.getByTestId('bridge-identity').textContent).toBe('revision 1: same');
});

test('a provider mounted after another unmounted holds a bridge of its own', () => {
  const first = renderHook(() => useSharedBridge(), { wrapper: SharedBridgeWrapper });
  const firstBridge = first.result.current;
  first.unmount();

  const second = renderHook(() => useSharedBridge(), { wrapper: SharedBridgeWrapper });

  expect(second.result.current).not.toBe(firstBridge);
  expect(second.result.current.stores.connection).not.toBe(firstBridge.stores.connection);
});

test('useSharedBridge refuses a caller with no provider above it', () => {
  const messages: string[] = [];

  render(
    <RefusalBoundary messages={messages}>
      <UnbridgedChart />
    </RefusalBoundary>,
  );

  expect(messages).toStrictEqual([OUTSIDE_PROVIDER]);
});
