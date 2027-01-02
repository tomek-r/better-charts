// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import {
  COMPANION_DOCKS,
  DEFAULT_COMPANION_DOCK,
  currentCompanionDock,
  loadCompanionDock,
  setCompanionDock,
  useCompanionDock,
} from '../src/features/side-drawers/companionDock';

const DOCK_KEY = 'better-charts.side-drawer-companion-dock.v1';

afterEach(() => {
  cleanup();
  setCompanionDock(DEFAULT_COMPANION_DOCK);
  localStorage.clear();
});

test('every dock is listed in the order it stands on screen', () => {
  expect(COMPANION_DOCKS).toStrictEqual(['chartLeft', 'tradeLeft', 'tradeRight']);
});

test('nothing stored leaves the companion where the layout has always kept it', () => {
  expect(loadCompanionDock()).toBe('tradeLeft');
  expect(currentCompanionDock()).toBe('tradeLeft');
});

test('a stored dock that is no dock reads as the default one', () => {
  localStorage.setItem(DOCK_KEY, JSON.stringify('underChart'));

  expect(loadCompanionDock()).toBe('tradeLeft');
});

test('stored text that is no dock reads as the default one', () => {
  localStorage.setItem(DOCK_KEY, '{"dock":');

  expect(loadCompanionDock()).toBe('tradeLeft');
});

test('a stored dock reads back as it was stored', () => {
  localStorage.setItem(DOCK_KEY, JSON.stringify('chartLeft'));

  expect(loadCompanionDock()).toBe('chartLeft');
});

test('setting a dock stands the companion there and stores it', () => {
  setCompanionDock('tradeRight');

  expect(currentCompanionDock()).toBe('tradeRight');
  expect(localStorage.getItem(DOCK_KEY)).toBe(JSON.stringify('tradeRight'));
});

test('a consumer of the dock reads the dock the companion stands at', () => {
  const { result } = renderHook(useCompanionDock);

  act(() => setCompanionDock('chartLeft'));

  expect(result.current).toBe('chartLeft');
});

test('the store is seeded from the stored dock at import', async () => {
  localStorage.setItem(DOCK_KEY, JSON.stringify('chartLeft'));
  vi.resetModules();

  const importedDock = await import('../src/features/side-drawers/companionDock');

  expect(importedDock.currentCompanionDock()).toBe('chartLeft');
});
