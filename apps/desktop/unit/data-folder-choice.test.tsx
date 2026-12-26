// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { DataFolderChoice } from '../src/features/settings/setup/setup-guide-modal/installation/DataFolderChoice';
import type { InstallTarget } from '../src/features/settings/setup/setup-guide-modal/installation/installTargets';

const TERMINAL_PATH = 'C:\\Program Files\\MetaTrader 5\\terminal64.exe';
const INSTALL_FOLDER = 'C:\\Program Files\\MetaTrader 5';

const PORTABLE_TARGET: InstallTarget = {
  terminalPath: TERMINAL_PATH,
  label: 'MetaTrader 5',
  layout: 'portable',
  mql5Path: 'C:\\Program Files\\MetaTrader 5\\MQL5',
};

const STANDARD_TARGET: InstallTarget = {
  terminalPath: TERMINAL_PATH,
  label: 'MetaTrader 5',
  layout: 'standard',
  mql5Path: 'C:\\Users\\trader\\AppData\\Roaming\\MetaQuotes\\Terminal\\ABC\\MQL5',
};

const TWO_FOLDERS = [PORTABLE_TARGET, STANDARD_TARGET];

const LAYOUT_CASES: readonly {
  readonly name: string;
  readonly selected: InstallTarget;
  readonly optionLabel: string;
}[] = [
  {
    name: 'the portable data folder',
    selected: PORTABLE_TARGET,
    optionLabel: 'MetaTrader 5 — portable data folder',
  },
  {
    name: 'the user data folder',
    selected: STANDARD_TARGET,
    optionLabel: 'MetaTrader 5 — user data folder',
  },
];

afterEach(cleanup);

test('one installation shows only the folder it lives in, with no data folder field', () => {
  render(
    <DataFolderChoice targets={[PORTABLE_TARGET]} selected={PORTABLE_TARGET} disabled={false} onChoose={vi.fn()} />,
  );

  expect(screen.queryByText('MetaTrader 5 data folder')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByText(INSTALL_FOLDER).className).toBe('setup-guide-install-path');
});

for (const layoutCase of LAYOUT_CASES) {
  test(`two installations offer a select naming the chosen option as ${layoutCase.name}`, () => {
    render(
      <DataFolderChoice targets={TWO_FOLDERS} selected={layoutCase.selected} disabled={false} onChoose={vi.fn()} />,
    );

    const label = screen.getByText('MetaTrader 5 data folder');
    const selectButton = screen.getByRole('button');
    expect(label.getAttribute('for')).toBe(selectButton.id);
    expect(selectButton.textContent).toBe(layoutCase.optionLabel);
    expect(screen.getByText(INSTALL_FOLDER).className).toBe('setup-guide-install-path');
  });
}
