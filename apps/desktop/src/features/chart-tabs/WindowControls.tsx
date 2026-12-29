interface WindowControlsProps {
  readonly maximized: boolean;
  onMinimize(): void;
  onToggleMaximize(): void;
  onClose(): void;
}

function MinimizeIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" aria-hidden="true">
      <line x1="1" y1="5" x2="9" y2="5" strokeWidth="1" />
    </svg>
  );
}

function MaximizeIcon({ maximized }: { readonly maximized: boolean }) {
  if (maximized) {
    return (
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" aria-hidden="true">
        <path d="M3 3V1.5h5.5V7H7" strokeWidth="1" />
        <rect x="1.5" y="3" width="5.5" height="5.5" strokeWidth="1" />
      </svg>
    );
  }
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" aria-hidden="true">
      <rect x="1.5" y="1.5" width="7" height="7" strokeWidth="1" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" aria-hidden="true">
      <line x1="1.5" y1="1.5" x2="8.5" y2="8.5" strokeWidth="1" />
      <line x1="8.5" y1="1.5" x2="1.5" y2="8.5" strokeWidth="1" />
    </svg>
  );
}

/** Custom minimize, maximize/restore, and close buttons rendered in the tab bar on Windows and Linux. */
export function WindowControls({ maximized, onMinimize, onToggleMaximize, onClose }: WindowControlsProps) {
  return (
    <div className="window-controls">
      <button type="button" className="window-control-button" aria-label="Minimize window" onClick={onMinimize}>
        <MinimizeIcon />
      </button>
      <button
        type="button"
        className="window-control-button"
        aria-label={maximized ? 'Restore window' : 'Maximize window'}
        onClick={onToggleMaximize}
      >
        <MaximizeIcon maximized={maximized} />
      </button>
      <button
        type="button"
        className="window-control-button window-control-close"
        aria-label="Close window"
        onClick={onClose}
      >
        <CloseIcon />
      </button>
    </div>
  );
}
