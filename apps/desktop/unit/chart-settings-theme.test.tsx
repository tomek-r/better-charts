// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { BridgeSessionScope } from '../src/features/bridge/BridgeSessionProvider';
import { ChartWorkspaceScope } from '../src/features/chart/ChartWorkspaceProvider';
import { ChartSettingsEffects } from '../src/features/chart/chartSettings/ChartSettingsEffects';
import { ChartSettingsScope, useChartSettings } from '../src/features/chart/chartSettings/ChartSettingsProvider';
import {
  chartSettingsOverrides,
  resolveChartSettings,
  withTimeZone,
  type ChartSettings,
} from '../src/features/chart/chartSettings/chartSettings';
import {
  createChartSettingsRecord,
  rethemeSettings,
  settingsState,
} from '../src/features/chart/chartSettings/chartSettingsRecord';
import { statusLineAppearanceOf } from '../src/features/chart/chartSettings/statusLineAppearanceSetting';
import { barCountdownDefaultOptions } from '../src/features/chart/engine/barCountdown/barCountdownOptions';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import { TRADING_COLORS } from '../src/features/chart/engine/trading/tradingOverlayDrawing';
import { createChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import { DEFAULT_LOADER_COLORS } from '../src/shared/canvas/loader';
import { resetAppThemeForTests, setThemePreference } from '../src/shared/theme/appTheme';
import { darkPalette, lightPalette, setActivePalette, type ThemePalette } from '../src/shared/theme/palette';
import { ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';
import { createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';

type SettingsHandle = ReturnType<typeof useChartSettings>;

function SettingsProbe({ onReady }: { readonly onReady: (handle: SettingsHandle) => void }) {
  const handle = useChartSettings();
  useEffect(() => {
    onReady(handle);
  }, [handle, onReady]);
  return null;
}

function expectThemeResolvedSettings(settings: ChartSettings, expected: ThemePalette): void {
  expect(settings.canvas.background).toEqual({
    mode: 'solid',
    color: expected.overlay,
    bottomColor: expected.overlay,
  });
  expect(settings.canvas.verticalGrid).toEqual({
    visible: true,
    color: expected.borderSubtle,
    style: 'solid',
  });
  expect(settings.canvas.scaleText).toEqual({ color: expected.mutedStrong, fontSize: 11 });
  expect(settings.canvas.scaleLines).toBe(expected.border);
  expect(settings.statusLine.background).toEqual({ visible: true, color: expected.overlay });
  expect(settings.barStyles.candles.body).toEqual({ visible: true, up: expected.up, down: expected.down });
  expect(settings.scales.bidAsk).toEqual({ mode: 'lineAndLabel', bid: expected.down, ask: expected.up });
  expect(settings.scales.lastPriceColor).toBe(expected.textTertiary);
}

afterEach(() => {
  cleanup();
  resetAppThemeForTests();
  vi.restoreAllMocks();
});

test('resolveChartSettings switches un-overridden chart defaults across dark and light themes', () => {
  expectThemeResolvedSettings(resolveChartSettings([]), darkPalette);

  setThemePreference('light');
  expectThemeResolvedSettings(resolveChartSettings([]), lightPalette);

  setThemePreference('dark');
  expectThemeResolvedSettings(resolveChartSettings([]), darkPalette);
});

test('rethemeSettings switches un-overridden defaults while preserving explicit user overrides', () => {
  expect(rethemeSettings(undefined)).toBeUndefined();

  const customCandleBody = { visible: true, up: '#112233', down: '#445566' };
  const customBackground = { mode: 'solid' as const, color: '#010203', bottomColor: '#010203' };
  const state = settingsState('chart-1:100:EURUSD', {
    templateId: 'default',
    template: {},
    overrides: {
      canvas: { background: customBackground },
      barStyles: { candles: { body: customCandleBody } },
      scales: { lastPriceColor: '#778899' },
    },
  });

  setThemePreference('light');
  const lightState = rethemeSettings(state);

  expect(lightState).toBeDefined();
  expect(lightState?.template.canvas.background).toEqual({
    mode: 'solid',
    color: lightPalette.overlay,
    bottomColor: lightPalette.overlay,
  });
  expect(lightState?.kept.canvas.background).toEqual(customBackground);
  expect(lightState?.kept.barStyles.candles.body).toEqual(customCandleBody);
  expect(lightState?.kept.canvas.verticalGrid).toEqual({
    visible: true,
    color: lightPalette.borderSubtle,
    style: 'solid',
  });
  expect(lightState?.kept.canvas.scaleText).toEqual({ color: lightPalette.mutedStrong, fontSize: 11 });
  expect(lightState?.kept.scales.bidAsk).toEqual({
    mode: 'lineAndLabel',
    bid: lightPalette.down,
    ask: lightPalette.up,
  });
  expect(lightState?.kept.scales.lastPriceColor).toBe('#778899');
});

test('chartSettingsOverrides against active light template does not bake light defaults into overrides', () => {
  setThemePreference('light');
  const templateSettings = resolveChartSettings([]);
  const edited = withTimeZone(templateSettings, 'UTC');

  expect(chartSettingsOverrides(templateSettings, edited)).toEqual({ timeZone: 'UTC' });
});

test('ChartSettingsEffects rethemes settings, refreshes chart overlays, and keeps overrides clean', () => {
  const workspace = createChartWorkspace();
  const refreshTheme = vi.fn();
  workspace.chart.current = {
    refreshTheme,
    setTimeZone: vi.fn(),
    setBarStyle: vi.fn(),
    setPriceBarsHidden: vi.fn(),
    setChartAppearance: vi.fn(),
    setScalesAppearance: vi.fn(),
    setCandlesFollowLast: vi.fn(),
    statusLine: () => ({ setAppearance: vi.fn() }),
    setTradingDisplayOptions: vi.fn(),
  } as unknown as ChartController;

  const session = createIsolatedBridgeSession({ workspace });
  const record = createChartSettingsRecord('chart-theme-1');
  let latestHandle: SettingsHandle | undefined;
  const captureHandle = (handle: SettingsHandle): void => {
    latestHandle = handle;
  };

  render(
    <ErrorNotificationsProvider>
      <ChartWorkspaceScope workspace={workspace}>
        <BridgeSessionScope session={session}>
          <ChartSettingsScope record={record}>
            <ChartSettingsEffects record={record} />
            <SettingsProbe onReady={captureHandle} />
          </ChartSettingsScope>
        </BridgeSessionScope>
      </ChartWorkspaceScope>
    </ErrorNotificationsProvider>,
  );

  expect(latestHandle).toBeDefined();
  act(() => {
    latestHandle?.keep(withTimeZone(latestHandle.settings, 'UTC'));
  });

  act(() => {
    setThemePreference('light');
  });

  expect(refreshTheme).toHaveBeenCalledTimes(1);
  expect(latestHandle?.settings.timeZone).toBe('UTC');
  expectThemeResolvedSettings(latestHandle!.settings, lightPalette);

  act(() => {
    latestHandle?.keep(withTimeZone(latestHandle.settings, 'America/New_York'));
  });

  expect(record.fieldStore.getState().state?.stored?.overrides).toEqual({ timeZone: 'America/New_York' });
});

test('TRADING_COLORS, barCountdownDefaultOptions, and DEFAULT_LOADER_COLORS read active palette', () => {
  expect(TRADING_COLORS.buy).toBe(darkPalette.buy);
  expect(TRADING_COLORS.sell).toBe(darkPalette.sell);
  expect(TRADING_COLORS.surface).toBe(darkPalette.panel);
  expect(barCountdownDefaultOptions.backColor).toBe(darkPalette.down);
  expect(barCountdownDefaultOptions.textColor).toBe(darkPalette.text);
  expect(DEFAULT_LOADER_COLORS.bid).toBe(darkPalette.down);
  expect(DEFAULT_LOADER_COLORS.ask).toBe(darkPalette.up);
  expect(DEFAULT_LOADER_COLORS.line).toBe(darkPalette.textBright);

  setActivePalette('light');

  expect(TRADING_COLORS.buy).toBe(lightPalette.buy);
  expect(TRADING_COLORS.sell).toBe(lightPalette.sell);
  expect(TRADING_COLORS.surface).toBe(lightPalette.panel);
  expect(barCountdownDefaultOptions.backColor).toBe(lightPalette.down);
  expect(barCountdownDefaultOptions.textColor).toBe(lightPalette.text);
  expect(DEFAULT_LOADER_COLORS.bid).toBe(lightPalette.down);
  expect(DEFAULT_LOADER_COLORS.ask).toBe(lightPalette.up);
  expect(DEFAULT_LOADER_COLORS.line).toBe(lightPalette.textBright);

  setActivePalette('dark');

  expect(TRADING_COLORS.buy).toBe(darkPalette.buy);
  expect(barCountdownDefaultOptions.backColor).toBe(darkPalette.down);
  expect(DEFAULT_LOADER_COLORS.line).toBe(darkPalette.textBright);
});

test('status line background adapts built-in theme colors while preserving custom colors', () => {
  const legacyState = settingsState('chart-1:100:EURUSD', {
    templateId: 'default',
    template: {},
    overrides: {
      statusLine: { background: { visible: true, color: '#131722B3' } },
    },
  });

  setThemePreference('light');
  const lightState = rethemeSettings(legacyState);
  expect(lightState?.kept.statusLine.background).toEqual({ visible: true, color: lightPalette.overlay });
  expect(statusLineAppearanceOf({ background: { visible: true, color: '#131722B3' } }).background).toEqual({
    visible: true,
    color: lightPalette.overlay,
  });

  setThemePreference('dark');
  const darkState = rethemeSettings(lightState);
  expect(darkState?.kept.statusLine.background).toEqual({ visible: true, color: darkPalette.overlay });
  expect(statusLineAppearanceOf({ background: { visible: true, color: lightPalette.overlay } }).background).toEqual({
    visible: true,
    color: darkPalette.overlay,
  });

  const customState = settingsState('chart-1:100:EURUSD', {
    templateId: 'default',
    template: {},
    overrides: {
      statusLine: { background: { visible: true, color: '#123456' } },
    },
  });
  setThemePreference('light');
  const lightCustomState = rethemeSettings(customState);
  expect(lightCustomState?.kept.statusLine.background).toEqual({ visible: true, color: '#123456' });
  expect(statusLineAppearanceOf({ background: { visible: true, color: '#123456' } }).background).toEqual({
    visible: true,
    color: '#123456',
  });
});
