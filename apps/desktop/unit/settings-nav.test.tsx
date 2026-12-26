// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { SettingsNav, settingsNavTabId, type SettingsNavTab } from '../src/shared/ui/settingsNav/SettingsNav';

afterEach(cleanup);

/** The accessible name of the column, as both settings dialogs give it. */
const NAV_LABEL = 'Chart settings';

/** The panel beside a tab column; its rows point at it and name it in their ids. */
const PANEL_ID = 'chart-settings';

/** How the column reports its current row, matching the component's selection prop. */
type NavSelection = { readonly kind: 'page' } | { readonly kind: 'tabs'; readonly panelId: string };

const PAGE_NAV: NavSelection = { kind: 'page' };
const TAB_NAV: NavSelection = { kind: 'tabs', panelId: PANEL_ID };

const GeneralIcon = () => <svg viewBox="0 0 16 16" />;
const ChartIcon = () => <svg viewBox="0 0 16 16" />;

/** The two rows the column draws, in the order both settings dialogs list them. */
const TABS: readonly SettingsNavTab[] = [
  { id: 'general', title: 'General', Icon: GeneralIcon },
  { id: 'chart', title: 'Chart', Icon: ChartIcon },
];

/** Renders the column of pages or tabs, returning the callback its rows report clicks to. */
function renderNav(selection: NavSelection, selectedId: string) {
  const onSelect = vi.fn<(id: string) => void>();
  render(
    <SettingsNav label={NAV_LABEL} selection={selection} tabs={TABS} selectedId={selectedId} onSelect={onSelect} />,
  );
  return onSelect;
}

/** Every attribute one element carries, as name → value, so a case names the whole set it expects. */
function attributesOf(element: Element): Record<string, string> {
  return Object.fromEntries(
    Array.from(element.attributes, (attribute): [string, string] => [attribute.name, attribute.value]),
  );
}

/** The whole attribute set a tab row carries: its role, its panel-scoped id and whether it is open. */
function tabRowAttrs(tabId: string, selected: boolean): Record<string, string> {
  return {
    type: 'button',
    role: 'tab',
    id: `${PANEL_ID}-tab-${tabId}`,
    'aria-controls': PANEL_ID,
    'aria-selected': String(selected),
  };
}

interface NavCase {
  readonly name: string;
  readonly selection: NavSelection;
  readonly role: string;
  /** The attributes of the column itself, `class` included. */
  readonly attrs: Readonly<Record<string, string>>;
}

/** The column each selection draws: a landmark of pages, or the tab list of the panel beside it. */
const NAV_CASES: readonly NavCase[] = [
  {
    name: 'a nav of pages',
    selection: PAGE_NAV,
    role: 'navigation',
    attrs: { class: 'settings-nav', 'aria-label': NAV_LABEL },
  },
  {
    name: 'a nav of tabs',
    selection: TAB_NAV,
    role: 'tablist',
    attrs: {
      class: 'settings-nav',
      role: 'tablist',
      'aria-label': NAV_LABEL,
      'aria-orientation': 'vertical',
    },
  },
];

interface RowCase {
  readonly name: string;
  readonly selection: NavSelection;
  readonly title: string;
  /** The attributes of that row and no other. */
  readonly attrs: Readonly<Record<string, string>>;
}

/** Every row both nav kinds draw: the chosen one and an idle one, each with its attribute set. */
const ROW_CASES: readonly RowCase[] = [
  {
    name: 'the current row of a page nav',
    selection: PAGE_NAV,
    title: 'Chart',
    attrs: { type: 'button', 'aria-current': 'page' },
  },
  {
    name: 'an idle row of a page nav',
    selection: PAGE_NAV,
    title: 'General',
    attrs: { type: 'button' },
  },
  {
    name: 'the current row of a tab nav',
    selection: TAB_NAV,
    title: 'Chart',
    attrs: tabRowAttrs('chart', true),
  },
  {
    name: 'an idle row of a tab nav',
    selection: TAB_NAV,
    title: 'General',
    attrs: tabRowAttrs('general', false),
  },
];

test('a tab row id joins its panel and its tab, as the panel names it back in aria-labelledby', () => {
  expect(settingsNavTabId(PANEL_ID, 'chart')).toBe('chart-settings-tab-chart');
});

for (const navCase of NAV_CASES) {
  test(`${navCase.name} draws one labelled column holding every tab in order`, () => {
    renderNav(navCase.selection, 'chart');

    const nav = screen.getByRole(navCase.role, { name: NAV_LABEL });
    expect(attributesOf(nav)).toEqual(navCase.attrs);
    expect(Array.from(nav.children, (row) => row.textContent)).toEqual(['General', 'Chart']);
  });
}

for (const rowCase of ROW_CASES) {
  test(`${rowCase.name} carries the attributes its nav kind gives and no other`, () => {
    renderNav(rowCase.selection, 'chart');

    const row = screen.getByText(rowCase.title);
    expect(row.tagName).toBe('BUTTON');
    expect(attributesOf(row)).toEqual(rowCase.attrs);
  });
}

test('clicking a row asks to select the tab of that row, once', () => {
  const onSelect = renderNav(PAGE_NAV, 'general');

  fireEvent.click(screen.getByRole('button', { name: 'Chart' }));

  expect(onSelect).toHaveBeenCalledTimes(1);
  expect(onSelect).toHaveBeenCalledWith('chart');
});
