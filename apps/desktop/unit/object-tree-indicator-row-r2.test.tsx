// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { Component, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, expect, test } from 'vitest';
import { BridgeSessionScope } from '../src/features/bridge/BridgeSessionProvider';
import { ChartWorkspaceScope } from '../src/features/chart/ChartWorkspaceProvider';
import { ChartSettingsProvider } from '../src/features/chart/chartSettings/ChartSettingsProvider';
import type { SavedIndicator } from '../src/features/chart/chartSettings/savedIndicators';
import { INDICATOR_SETTINGS_LABEL } from '../src/features/chart/engine/legend/indicatorLegendLabels';
import { createChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import { IndicatorSettingsProvider } from '../src/features/indicators/IndicatorSettingsProvider';
import { IndicatorActionsMenuProvider } from '../src/features/indicators/indicatorActionsMenu/IndicatorActionsMenuProvider';
import { CHART_INDICATOR_PLUGINS } from '../src/features/indicators/registry';
import { ObjectTreeIndicatorRow } from '../src/features/object-tree/ObjectTreeIndicatorRow';
import { SideDrawerProvider } from '../src/features/side-drawers/SideDrawerProvider';
import { ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';
import { createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';

const PLUGIN = CHART_INDICATOR_PLUGINS[0];
const SAVED: SavedIndicator = { instanceId: 'indicator-1', definitionId: PLUGIN.id, settings: {} };

/** The text the boundary renders when the actions menu crashes on a missing return focus. */
const FAILED_TEXT = 'actions menu failed';

/** What the right press did, so the case proves it reached the row. */
interface RightPressLog {
  pressed: boolean;
}

/** Shows the crash of a menu opened before the name button attached, instead of failing inside React. */
class RightPressBoundary extends Component<{ readonly children: ReactNode }, { readonly failed: boolean }> {
  override state: { readonly failed: boolean } = { failed: false };

  static getDerivedStateFromError(): { readonly failed: boolean } {
    return { failed: true };
  }

  override render(): ReactNode {
    return this.state.failed ? FAILED_TEXT : this.props.children;
  }
}

/** Right-presses the row while React commits, before it has attached the name button's ref. */
function RightPressDuringCommit({ onRightPress }: { readonly onRightPress: (pressed: boolean) => void }) {
  useLayoutEffect(() => {
    const row = document.querySelector(`li[data-instance-id="${SAVED.instanceId}"]`);
    onRightPress(row !== null);
    row?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 12, clientY: 34 }));
  }, [onRightPress]);
  return null;
}

/** Mounts the row inside the providers it reads, with the right press ahead of it in the same commit. */
function renderRowWithRightPress(log: RightPressLog): void {
  const workspace = createChartWorkspace();
  const session = createIsolatedBridgeSession({ workspace });
  // The probe reports what it saw through this callback, so the component never writes the log it is given.
  const recordRightPress = (pressed: boolean): void => {
    log.pressed = pressed;
  };
  render(
    <RightPressBoundary>
      <ErrorNotificationsProvider>
        <ChartWorkspaceScope workspace={workspace}>
          <BridgeSessionScope session={session}>
            <ChartSettingsProvider>
              <IndicatorSettingsProvider>
                <SideDrawerProvider>
                  <IndicatorActionsMenuProvider>
                    <RightPressDuringCommit onRightPress={recordRightPress} />
                    <ul>
                      <ObjectTreeIndicatorRow saved={SAVED} plugin={PLUGIN} />
                    </ul>
                  </IndicatorActionsMenuProvider>
                </SideDrawerProvider>
              </IndicatorSettingsProvider>
            </ChartSettingsProvider>
          </BridgeSessionScope>
        </ChartWorkspaceScope>
      </ErrorNotificationsProvider>
    </RightPressBoundary>,
  );
}

afterEach(cleanup);

test('a right press landing before the name button attaches opens no actions menu', async () => {
  const log: RightPressLog = { pressed: false };

  renderRowWithRightPress(log);
  await act(async () => {
    await new Promise<void>((resolve) => {
      setTimeout(() => resolve(), 0);
    });
  });

  expect(log.pressed).toBe(true);
  expect(screen.queryByText(FAILED_TEXT)).toBeNull();
  expect(screen.queryByRole('button', { name: INDICATOR_SETTINGS_LABEL })).not.toBeNull();
});
