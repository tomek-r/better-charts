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

const layoutChartCounts = new Set(CHART_LAYOUTS.map((layout) => layout.paneCount));
const LAYOUT_MENU_ROWS = [...layoutChartCounts].map((chartCount) => ({
  chartCount,
  layouts: CHART_LAYOUTS.filter((layout) => layout.paneCount === chartCount),
}));

/** In the order of the group's own sync switches. */
const SYNC_SWITCHES: readonly { readonly name: keyof ChartSync; readonly label: string }[] = [
  { name: 'symbol', label: 'Symbol' },
  { name: 'interval', label: 'Interval' },
  { name: 'crosshair', label: 'Crosshair' },
  { name: 'time', label: 'Time' },
  { name: 'dateRange', label: 'Date range' },
];

function LayoutMenuRow({
  chartCount,
  layouts,
  currentLayoutId,
  onChoose,
}: {
  readonly chartCount: number;
  readonly layouts: readonly ChartLayout[];
  readonly currentLayoutId: string;
  readonly onChoose: (layout: ChartLayout) => void;
}) {
  return (
    <div className="layout-menu-row" data-layout-row={chartCount}>
      <span className="layout-menu-count" aria-hidden="true">
        {chartCount}
      </span>
      {layouts.map((layout) => {
        const label = layoutLabel(layout);
        return (
          <button
            key={layout.id}
            type="button"
            role="menuitemradio"
            aria-checked={layout.id === currentLayoutId}
            aria-label={label}
            title={label}
            className="layout-menu-choice"
            onClick={() => onChoose(layout)}
          >
            <LayoutIcon layout={layout} />
          </button>
        );
      })}
    </div>
  );
}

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
        <button
          key={entry.name}
          type="button"
          role="menuitemcheckbox"
          aria-checked={sync[entry.name]}
          className="layout-menu-switch"
          onClick={() => onToggle(entry.name)}
        >
          <span className="layout-menu-switch-label">{entry.label}</span>
          <MenuSwitch />
        </button>
      ))}
    </>
  );
}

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
    setSync({ ...group.sync, [name]: !group.sync[name] });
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
            <LayoutMenuRow
              key={row.chartCount}
              chartCount={row.chartCount}
              layouts={row.layouts}
              currentLayoutId={currentLayout.id}
              onChoose={choose}
            />
          ))}
          {group === undefined ? null : <SyncMenuSection sync={group.sync} onToggle={toggleSync} />}
        </PopupMenuPanel>
      ) : null}
    </>
  );
}
