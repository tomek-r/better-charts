import { MenuSwitch } from '../../../shared/ui/popup/MenuSwitch';
import { PopupMenuPanel } from '../../../shared/ui/popup/PopupMenuPanel';
import { useMenuTrigger } from '../../../shared/ui/popup/useMenuTrigger';
import type { ChartSync } from '../../chart-groups/chartGroups';
import { CHART_LAYOUTS, DEFAULT_CHART_LAYOUT, type ChartLayout } from '../../chart/layout/chartLayouts';
import { useChangeLayout, useChartGroup, useSetChartSync } from '../OpenChartsProvider';
import { LayoutIcon } from './LayoutIcon';
import { handleLayoutMenuKey } from './layoutMenuKeys';
import { layoutLabel } from './layoutLabel';
import '../../../shared/ui/popup/menu-switch.css';
import './layout-menu.css';

interface LayoutMenuRow {
  readonly chartCount: number;
  readonly layouts: readonly ChartLayout[];
}

/** One row per chart count the layouts draw, in the order the layouts come in. */
function layoutMenuRows(): readonly LayoutMenuRow[] {
  const chartCounts = new Set(CHART_LAYOUTS.map((layout) => layout.paneCount));
  return [...chartCounts].map((chartCount) => ({
    chartCount,
    layouts: CHART_LAYOUTS.filter((layout) => layout.paneCount === chartCount),
  }));
}

const LAYOUT_MENU_ROWS = layoutMenuRows();

/** The sync switches of the menu, under the layouts, in the order the group's own switches come in. */
const SYNC_SWITCHES: readonly { readonly name: keyof ChartSync; readonly label: string }[] = [
  { name: 'symbol', label: 'Symbol' },
  { name: 'interval', label: 'Interval' },
  { name: 'crosshair', label: 'Crosshair' },
  { name: 'time', label: 'Time' },
  { name: 'dateRange', label: 'Date range' },
];

/** `sync` with the one switch `name` turned the other way, the other four left as they stand. */
function withSwitchToggled(sync: ChartSync, name: keyof ChartSync): ChartSync {
  switch (name) {
    case 'symbol':
      return { ...sync, symbol: !sync.symbol };
    case 'interval':
      return { ...sync, interval: !sync.interval };
    case 'crosshair':
      return { ...sync, crosshair: !sync.crosshair };
    case 'time':
      return { ...sync, time: !sync.time };
    case 'dateRange':
      return { ...sync, dateRange: !sync.dateRange };
  }
}

/** One layout of the menu: its icon, named and ticked when it is the layout the group draws. */
function LayoutChoice({
  layout,
  checked,
  onChoose,
}: {
  readonly layout: ChartLayout;
  readonly checked: boolean;
  readonly onChoose: () => void;
}) {
  const label = layoutLabel(layout);
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      aria-label={label}
      title={label}
      className="layout-menu-choice"
      onClick={onChoose}
    >
      <LayoutIcon layout={layout} />
    </button>
  );
}

/** One chart count row: the count at the left, then the layouts that draw that many charts. */
function LayoutMenuRowView({
  row,
  currentLayoutId,
  onChoose,
}: {
  readonly row: LayoutMenuRow;
  readonly currentLayoutId: string;
  readonly onChoose: (layout: ChartLayout) => void;
}) {
  return (
    <div className="layout-menu-row" data-layout-row={row.chartCount}>
      <span className="layout-menu-count" aria-hidden="true">
        {row.chartCount}
      </span>
      {row.layouts.map((layout) => (
        <LayoutChoice
          key={layout.id}
          layout={layout}
          checked={layout.id === currentLayoutId}
          onChoose={() => onChoose(layout)}
        />
      ))}
    </div>
  );
}

/** One sync switch: a row that turns its switch and leaves the menu open on it. */
function SyncSwitchRow({
  label,
  checked,
  onToggle,
}: {
  readonly label: string;
  readonly checked: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={checked}
      className="layout-menu-switch"
      onClick={onToggle}
    >
      <span className="layout-menu-switch-label">{label}</span>
      <MenuSwitch />
    </button>
  );
}

/** The sync switches under the layouts: their separator, their heading and one row per switch. */
function SyncMenuSection({
  sync,
  onToggle,
}: {
  readonly sync: ChartSync;
  readonly onToggle: (name: keyof ChartSync) => void;
}) {
  return (
    <>
      <div className="layout-menu-separator" role="separator" />
      <div className="layout-menu-heading">Sync in layout</div>
      {SYNC_SWITCHES.map((entry) => (
        <SyncSwitchRow
          key={entry.name}
          label={entry.label}
          checked={sync[entry.name]}
          onToggle={() => onToggle(entry.name)}
        />
      ))}
    </>
  );
}

/**
 * The layout button beside the chart's settings: it shows the icon of the layout the group draws and opens the
 * list of the 26 layouts and the switches the group syncs its charts on. Choosing a layout changes the group's
 * layout; a switch turns its own switch on or off and leaves the menu open.
 */
export function ChartLayoutMenu() {
  const group = useChartGroup();
  const changeLayout = useChangeLayout();
  const setSync = useSetChartSync();
  const { open, triggerRef, close, toggle, dismiss } = useMenuTrigger();
  const currentLayout = group?.layout ?? DEFAULT_CHART_LAYOUT;
  const menuOpen = open && group !== undefined;
  const choose = (layout: ChartLayout) => {
    close();
    changeLayout(layout);
  };
  const toggleSync = (name: keyof ChartSync) => {
    if (group === undefined) {
      return;
    }
    setSync(withSwitchToggled(group.sync, name));
  };
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="chart-header-button chart-header-icon-button layout-menu-trigger"
        aria-label="Chart layout"
        title={layoutLabel(currentLayout)}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        disabled={group === undefined}
        onClick={toggle}
      >
        <LayoutIcon layout={currentLayout} />
      </button>
      {menuOpen ? (
        <PopupMenuPanel
          triggerRef={triggerRef}
          className="layout-menu"
          label="Chart layout"
          onKeyDown={handleLayoutMenuKey}
          onClose={close}
          onDismiss={dismiss}
        >
          {LAYOUT_MENU_ROWS.map((row) => (
            <LayoutMenuRowView key={row.chartCount} row={row} currentLayoutId={currentLayout.id} onChoose={choose} />
          ))}
          {group === undefined ? null : <SyncMenuSection sync={group.sync} onToggle={toggleSync} />}
        </PopupMenuPanel>
      ) : null}
    </>
  );
}
