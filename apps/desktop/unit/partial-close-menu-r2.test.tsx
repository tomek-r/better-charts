// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi, type Mock } from 'vitest';
import { PartialCloseMenu } from '../src/features/partial-close/PartialCloseMenu';
import type { PartialCloseLimits } from '../src/shared/trading/partialCloseVolume';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const PRESET_PERCENTS = [25, 50, 75] as const;

const ALL_PRESETS: PartialCloseLimits = { volume: '1', min: '0.1', step: '0.1' };
const PADDED_LIMITS: PartialCloseLimits = { volume: '0.5000', min: '0.1000', step: '0.1000' };
const OMITTED_LIMITS: PartialCloseLimits = { volume: '0.4', min: '0.2', step: '0.1' };
const MINIMUM_LIMITS: PartialCloseLimits = { volume: '1.2', min: '0.3', step: '0.3' };
const NO_PRESET_LIMITS: PartialCloseLimits = { volume: '1', min: '0.9', step: '0.1' };

interface MenuHandlers {
  readonly onClosePart: Mock<(volume: string) => void>;
  readonly onCustomVolume: Mock<() => void>;
}

interface MenuRig extends MenuHandlers {
  readonly view: ReturnType<typeof render>;
}

function renderMenu(limits: PartialCloseLimits): MenuRig {
  const onClosePart = vi.fn<(volume: string) => void>();
  const onCustomVolume = vi.fn<() => void>();
  const view = render(<PartialCloseMenu limits={limits} onClosePart={onClosePart} onCustomVolume={onCustomVolume} />);
  return { onClosePart, onCustomVolume, view };
}

function menuEntries(): HTMLElement[] {
  return screen.getAllByRole('menuitem');
}

interface ExpectedPreset {
  readonly label: string;
  readonly lots: string;
}

function expectedPresets(offered: readonly (string | undefined)[]): ExpectedPreset[] {
  const presets: ExpectedPreset[] = [];
  PRESET_PERCENTS.forEach((percent, index) => {
    const volume = offered[index];
    if (volume !== undefined) {
      presets.push({ label: `Close ${percent}%`, lots: `${volume} units` });
    }
  });
  return presets;
}

function expectMenuEntries(offered: readonly (string | undefined)[]): void {
  const presets = expectedPresets(offered);
  const entries = menuEntries();
  expect(entries).toHaveLength(presets.length + 1);
  presets.forEach((preset, index) => {
    const entry = entries[index];
    expect(entry.tagName).toBe('BUTTON');
    expect(entry.getAttribute('type')).toBe('button');
    expect(entry.className).toBe('ticket-menu-item');
    expect(entry.children).toHaveLength(2);
    expect(entry.children[0].textContent).toBe(preset.label);
    expect(entry.children[1].textContent).toBe(preset.lots);
    expect(entry.children[1].className).toBe('partial-menu-lots');
  });
  const custom = entries[presets.length];
  expect(custom.tagName).toBe('BUTTON');
  expect(custom.getAttribute('type')).toBe('button');
  expect(custom.className).toBe('ticket-menu-item');
  expect(custom.textContent).toBe('Custom volume…');
}

interface PresetScenario {
  readonly name: string;
  readonly limits: PartialCloseLimits;
  readonly offered: readonly (string | undefined)[];
}

const PRESET_SCENARIOS: readonly PresetScenario[] = [
  { name: 'whole lot steps for every percentage', limits: ALL_PRESETS, offered: ['0.2', '0.5', '0.7'] },
  { name: 'limits padded with trailing zeros', limits: PADDED_LIMITS, offered: ['0.1', '0.2', '0.3'] },
  {
    name: 'a preset below the minimum and a remainder below it',
    limits: OMITTED_LIMITS,
    offered: [undefined, '0.2', undefined],
  },
  {
    name: 'a preset at the minimum and a remainder at the minimum',
    limits: MINIMUM_LIMITS,
    offered: ['0.3', '0.6', '0.9'],
  },
  {
    name: 'no preset reaching the minimum',
    limits: NO_PRESET_LIMITS,
    offered: [undefined, undefined, undefined],
  },
];

for (const scenario of PRESET_SCENARIOS) {
  test(`the menu offers exactly the valid presets for ${scenario.name}`, () => {
    renderMenu(scenario.limits);
    expectMenuEntries(scenario.offered);
  });
}

test('the menu labels the close-part panel and separates the custom entry', () => {
  renderMenu(ALL_PRESETS);
  const menu = screen.getByRole('menu', { name: 'Close part of position' });
  expect(menu.tagName).toBe('DIV');
  expect(menu.className).toBe('ticket-menu partial-menu');
  const children = Array.from(menu.children);
  expect(children).toHaveLength(5);
  expect(children.slice(0, 3).map((child) => child.getAttribute('role'))).toEqual(['menuitem', 'menuitem', 'menuitem']);
  expect(children[3].tagName).toBe('DIV');
  expect(children[3].getAttribute('role')).toBe('separator');
  expect(children[3].className).toBe('partial-menu-separator');
  expect(children[4].getAttribute('role')).toBe('menuitem');
});

interface FocusCase {
  readonly name: string;
  readonly limits: PartialCloseLimits;
  readonly focusedText: string;
}

const FOCUS_CASES: readonly FocusCase[] = [
  { name: 'the first preset', limits: ALL_PRESETS, focusedText: 'Close 25%0.2 units' },
  {
    name: 'the first offered preset when an earlier one is omitted',
    limits: OMITTED_LIMITS,
    focusedText: 'Close 50%0.2 units',
  },
  {
    name: 'the custom entry when no preset is offered',
    limits: NO_PRESET_LIMITS,
    focusedText: 'Custom volume…',
  },
];

for (const focusCase of FOCUS_CASES) {
  test(`mount focuses ${focusCase.name}`, () => {
    renderMenu(focusCase.limits);
    const entries = menuEntries();
    expect(document.activeElement).toBe(entries[0]);
    expect(document.activeElement?.textContent).toBe(focusCase.focusedText);
  });
}

const ARROW_WALK: readonly { readonly key: string; readonly focused: number }[] = [
  { key: 'ArrowDown', focused: 1 },
  { key: 'ArrowDown', focused: 2 },
  { key: 'ArrowDown', focused: 3 },
  { key: 'ArrowDown', focused: 0 },
  { key: 'ArrowUp', focused: 3 },
  { key: 'ArrowUp', focused: 2 },
  { key: 'ArrowUp', focused: 1 },
  { key: 'ArrowUp', focused: 0 },
];

test('the arrow keys walk every entry in order and wrap at both ends', () => {
  renderMenu(ALL_PRESETS);
  const menu = screen.getByRole('menu');
  const entries = menuEntries();
  expect(document.activeElement).toBe(entries[0]);
  for (const step of ARROW_WALK) {
    expect(fireEvent.keyDown(menu, { key: step.key, cancelable: true }), step.key).toBe(false);
    expect(document.activeElement, step.key).toBe(entries[step.focused]);
  }
});

const IGNORED_KEYS = ['Enter', 'Tab', 'ArrowLeft', 'ArrowRight', 'arrowdown', ' '] as const;

test('keys other than the two arrow keys leave focus alone and keep the default action', () => {
  renderMenu(ALL_PRESETS);
  const menu = screen.getByRole('menu');
  const entries = menuEntries();
  for (const key of IGNORED_KEYS) {
    expect(fireEvent.keyDown(menu, { key, cancelable: true }), key).toBe(true);
    expect(document.activeElement, key).toBe(entries[0]);
  }
});

test('an arrow key pressed while focus is outside the menu starts from the wrap boundary', () => {
  renderMenu(ALL_PRESETS);
  const menu = screen.getByRole('menu');
  const entries = menuEntries();
  const outside = render(<button type="button">Outside</button>).getByRole('button');
  outside.focus();
  expect(document.activeElement).toBe(outside);
  expect(fireEvent.keyDown(menu, { key: 'ArrowDown', cancelable: true })).toBe(false);
  expect(document.activeElement).toBe(entries[0]);
  outside.focus();
  expect(fireEvent.keyDown(menu, { key: 'ArrowUp', cancelable: true })).toBe(false);
  expect(document.activeElement).toBe(entries[2]);
});

interface PresetClickCase {
  readonly name: string;
  readonly entryIndex: number;
  readonly label: string;
  readonly volume: string;
}

const PRESET_CLICKS: readonly PresetClickCase[] = [
  { name: 'the quarter preset', entryIndex: 0, label: 'Close 25%', volume: '0.2' },
  { name: 'the half preset', entryIndex: 1, label: 'Close 50%', volume: '0.5' },
  { name: 'the three-quarter preset', entryIndex: 2, label: 'Close 75%', volume: '0.7' },
];

for (const preset of PRESET_CLICKS) {
  test(`clicking ${preset.name} closes exactly ${preset.volume} units`, () => {
    const handlers = renderMenu(ALL_PRESETS);
    const entry = menuEntries()[preset.entryIndex];
    expect(entry.children[0].textContent).toBe(preset.label);
    fireEvent.click(entry);
    expect(handlers.onClosePart).toHaveBeenCalledTimes(1);
    expect(handlers.onClosePart).toHaveBeenCalledWith(preset.volume);
    expect(handlers.onCustomVolume).not.toHaveBeenCalled();
  });
}

test('clicking the custom entry opens the custom form without closing a preset', () => {
  const handlers = renderMenu(ALL_PRESETS);
  const custom = screen.getByText('Custom volume…');
  expect(custom.getAttribute('role')).toBe('menuitem');
  fireEvent.click(custom);
  expect(handlers.onCustomVolume).toHaveBeenCalledTimes(1);
  expect(handlers.onClosePart).not.toHaveBeenCalled();
});

test('re-rendering keeps focus on the entry the arrow keys reached', () => {
  const rig = renderMenu(ALL_PRESETS);
  const menu = screen.getByRole('menu');
  fireEvent.keyDown(menu, { key: 'ArrowDown', cancelable: true });
  fireEvent.keyDown(menu, { key: 'ArrowDown', cancelable: true });
  expect(document.activeElement).toBe(menuEntries()[2]);
  rig.view.rerender(
    <PartialCloseMenu limits={ALL_PRESETS} onClosePart={rig.onClosePart} onCustomVolume={rig.onCustomVolume} />,
  );
  expect(document.activeElement).toBe(menuEntries()[2]);
  expect(menuEntries()[2].textContent).toBe('Close 75%0.7 units');
});

test('unmounting the menu detaches it without calling either action', () => {
  const rig = renderMenu(ALL_PRESETS);
  expect(() => rig.view.unmount()).not.toThrow();
  expect(screen.queryByRole('menu')).toBeNull();
  expect(rig.onClosePart).not.toHaveBeenCalled();
  expect(rig.onCustomVolume).not.toHaveBeenCalled();
});

test('the arrow keys move nothing when the menu has no entry left to move to', () => {
  renderMenu(ALL_PRESETS);
  const menu = screen.getByRole('menu');
  const entries = menuEntries();
  for (const entry of entries) {
    entry.removeAttribute('role');
  }
  expect(screen.queryAllByRole('menuitem')).toEqual([]);
  expect(fireEvent.keyDown(menu, { key: 'ArrowDown', cancelable: true })).toBe(false);
  expect(document.activeElement).toBe(entries[0]);
});
