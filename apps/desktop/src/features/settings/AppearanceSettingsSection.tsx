import { useId, type CSSProperties } from 'react';
import { useAppTheme, type AppThemePreference, type ResolvedTheme } from '../../shared/theme/appTheme';
import { darkPalette, lightPalette, type ThemePalette } from '../../shared/theme/palette';

interface ThemeOption {
  readonly id: AppThemePreference;
  readonly label: string;
  readonly description: string;
}

const THEME_OPTIONS: readonly ThemeOption[] = [
  { id: 'system', label: 'System', description: 'Matches your operating system setting.' },
  { id: 'dark', label: 'Dark', description: 'Dark slate workspace for low-light trading.' },
  { id: 'light', label: 'Light', description: 'Bright neutral workspace for daylight trading.' },
];

/** Compact workspace preview painted from a concrete theme palette so each option previews its own colours. */
function SwatchPreviewPane({ theme }: { readonly theme: ThemePalette }) {
  const paneStyle: CSSProperties = {
    background: theme.surface,
    borderColor: theme.border,
  };
  const headerStyle: CSSProperties = {
    background: theme.root,
    borderBottomColor: theme.borderSubtle,
  };
  const accentStyle: CSSProperties = {
    background: theme.accent,
  };
  const titleStyle: CSSProperties = {
    background: theme.borderStrong,
  };
  const upStyle: CSSProperties = {
    background: theme.up,
  };
  const downStyle: CSSProperties = {
    background: theme.down,
  };

  return (
    <div className="appearance-theme-swatch-pane" style={paneStyle}>
      <div className="appearance-theme-swatch-header" style={headerStyle}>
        <span className="appearance-theme-swatch-dot" style={accentStyle} />
        <span className="appearance-theme-swatch-title" style={titleStyle} />
      </div>
      <div className="appearance-theme-swatch-canvas">
        <span className="appearance-theme-swatch-bar is-up" style={upStyle} />
        <span className="appearance-theme-swatch-bar is-down" style={downStyle} />
        <span className="appearance-theme-swatch-bar is-up-tall" style={upStyle} />
        <span className="appearance-theme-swatch-accent" style={accentStyle} />
      </div>
    </div>
  );
}

function ThemeSwatch({ optionId }: { readonly optionId: AppThemePreference }) {
  if (optionId === 'system') {
    return (
      <div className="appearance-theme-swatch is-split" aria-hidden="true">
        <SwatchPreviewPane theme={darkPalette} />
        <SwatchPreviewPane theme={lightPalette} />
      </div>
    );
  }
  const theme = optionId === 'light' ? lightPalette : darkPalette;
  return (
    <div className="appearance-theme-swatch" aria-hidden="true">
      <SwatchPreviewPane theme={theme} />
    </div>
  );
}

function SystemResolvedSuffix({
  optionId,
  selected,
  resolved,
}: {
  readonly optionId: AppThemePreference;
  readonly selected: boolean;
  readonly resolved: ResolvedTheme;
}) {
  if (optionId !== 'system' || !selected) {
    return null;
  }
  return <span className="appearance-theme-resolved"> Currently {resolved}.</span>;
}

/** App Settings -> Appearance: immediate System / Dark / Light theme selector. */
export function AppearanceSettingsSection() {
  const { preference, resolved, setPreference } = useAppTheme();
  const baseId = useId();

  return (
    <>
      <h3>Theme</h3>
      <p className="settings-hint">
        Choose how Better Charts looks. System follows your operating system appearance. Chart-specific colour overrides
        are preserved.
      </p>
      <div className="appearance-theme-grid" role="radiogroup" aria-label="Theme">
        {THEME_OPTIONS.map((option) => {
          const selected = preference === option.id;
          const labelId = `${baseId}-${option.id}-label`;
          const descriptionId = `${baseId}-${option.id}-description`;

          return (
            <label key={option.id} className="appearance-theme-option" data-selected={selected ? 'true' : 'false'}>
              <ThemeSwatch optionId={option.id} />
              <div className="appearance-theme-copy">
                <span className="appearance-theme-header">
                  <input
                    className="appearance-theme-radio"
                    type="radio"
                    name="app-theme"
                    value={option.id}
                    checked={selected}
                    onChange={() => setPreference(option.id)}
                    aria-labelledby={labelId}
                    aria-describedby={descriptionId}
                  />
                  <span id={labelId} className="appearance-theme-label">
                    {option.label}
                  </span>
                </span>
                <span id={descriptionId} className="appearance-theme-description">
                  {option.description}
                  <SystemResolvedSuffix optionId={option.id} selected={selected} resolved={resolved} />
                </span>
              </div>
            </label>
          );
        })}
      </div>
    </>
  );
}
