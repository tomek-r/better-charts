import { AccountBadge } from '../account-badge/AccountBadge';
import { isSimulatedEnvironment } from '../account-badge/accountEnvironment';
import { useAccountEnvironment } from '../account-badge/useAccountEnvironment';
import { useBridgeMarketSelector, useSavedBarsShown, useSavedChartNamed } from '../bridge/bridgeSelectors';
import { useChartDrawn } from '../chart/useChartDrawn';
import { BrandMark, PanelIcon, SearchIcon, SettingsIcon } from './topbarIcons';

/**
 * What the strip says, in reading order. The sentences are spaced, never separated by a glyph, so the
 * text carries no punctuation the reader has to interpret.
 */
const NOTICE_SENTENCES = [
  'Demo account. No real money is involved.',
  "Orders here use your broker's demo funds.",
  'Switch to a real account in MT5 to trade live.',
];

/**
 * Static notice along the bottom edge of the top bar while the connected account is a demo (or
 * contest) account. It states which environment the account runs in, so the kind comes from the same
 * source as the top-bar badge and the two can never disagree. A real account, and a bridge without
 * an account (disconnected), show nothing.
 */
function DemoAccountNotice() {
  const environment = useAccountEnvironment();
  if (!isSimulatedEnvironment(environment?.kind)) {
    return null;
  }
  // The strip is absolutely positioned against the bar (demo-notice.css), so arriving with the first
  // account snapshot moves neither the bar's own items nor the chart below it.
  return (
    <div className="demo-notice">
      {/* Assistive tech reads the sentences once; the visible copy beside it is decoration. The
          `demo-notice-readable` class names this copy for the demo-notice test, which reads its text. */}
      <span className="demo-notice-readable visually-hidden">{NOTICE_SENTENCES.join(' ')}</span>
      <span className="demo-notice-text" aria-hidden="true">
        {NOTICE_SENTENCES.map((sentence) => (
          <span key={sentence} className="demo-notice-sentence">
            {sentence}
          </span>
        ))}
      </span>
    </div>
  );
}

export function TopBar({
  panelOpen,
  onTogglePanel,
  searchShortcut,
  onOpenSearch,
  onOpenSettings,
}: {
  panelOpen: boolean;
  /** Shortcut hint on the search button; absent until the platform is known. */
  searchShortcut: string | undefined;
  onTogglePanel: () => void;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
}) {
  const chartDrawn = useChartDrawn();
  const savedChartNamed = useSavedChartNamed();
  const savedBarsShown = useSavedBarsShown();
  const chartError = useBridgeMarketSelector((market) => market.chartError);
  const actionsClassName = chartDrawn || savedBarsShown ? 'topbar-actions' : 'topbar-actions topbar-actions-waiting';
  // The bar keeps its search button in reach while saved bars are shown, the notice names the saved chart, or
  // an empty chart ended in an error, so another symbol can be picked.
  const searchClassName =
    savedBarsShown || savedChartNamed || chartError !== undefined
      ? 'search-trigger search-trigger-reachable'
      : 'search-trigger';
  return (
    <header className="topbar">
      <div className="brand">
        <BrandMark />
        <span>Better Charts</span>
        <small>v{__APP_VERSION__}</small>
      </div>
      <div className={actionsClassName}>
        <AccountBadge />
        <button className={searchClassName} onClick={onOpenSearch} aria-label="Search symbols">
          <span className="search-trigger-label">
            <SearchIcon />
            Search symbols
          </span>
          {searchShortcut && <kbd>{searchShortcut}</kbd>}
        </button>
        <button
          className="panel-toggle"
          aria-label="Toggle trade panel"
          aria-expanded={panelOpen}
          disabled={savedBarsShown && !chartDrawn}
          onClick={onTogglePanel}
        >
          <PanelIcon />
          <span>Trade</span>
        </button>
        <button className="settings-trigger" aria-label="App settings" onClick={onOpenSettings}>
          <SettingsIcon />
        </button>
      </div>
      <DemoAccountNotice />
    </header>
  );
}
