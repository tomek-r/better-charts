import { expect, test } from '@playwright/test';

import {
  chooseTarget,
  installTargets,
  installationFolder,
  targetKey,
  type InstallTarget,
} from '../src/features/settings/setup/setup-guide-modal/installation/installTargets';

const terminalPath = 'C:\\MT5\\terminal64.exe';
const installLabel = 'MetaTrader 5';
const portablePath = 'C:\\MT5\\MQL5';
const standardPath = 'C:\\Users\\trader\\AppData\\Roaming\\MetaQuotes\\Terminal\\9F1A\\MQL5';

function targetInFolder(layout: InstallTarget['layout'], mql5Path: string): InstallTarget {
  return { terminalPath, label: installLabel, layout, mql5Path };
}

const portableTarget = targetInFolder('portable', portablePath);
const standardTarget = targetInFolder('standard', standardPath);
const listedTargets = [portableTarget, standardTarget];
const portableKey = `${terminalPath}\n${portablePath}`;
const standardKey = `${terminalPath}\n${standardPath}`;

type FolderCase = {
  name: string;
  terminalPath: string;
  expected: string;
};

const folderCases: FolderCase[] = [
  { name: 'windows path', terminalPath, expected: 'C:\\MT5' },
  { name: 'posix path', terminalPath: '/opt/mt5/terminal64.exe', expected: '/opt/mt5' },
  { name: 'bare executable name', terminalPath: 'terminal64.exe', expected: 'terminal64.exe' },
];

type ChooseCase = {
  name: string;
  targets: InstallTarget[];
  selectedKey: string | undefined;
  expected: InstallTarget | undefined;
};

const chooseCases: ChooseCase[] = [
  {
    name: 'selected key names the second target',
    targets: listedTargets,
    selectedKey: standardKey,
    expected: standardTarget,
  },
  {
    name: 'selected key names the first target',
    targets: listedTargets,
    selectedKey: portableKey,
    expected: portableTarget,
  },
  {
    name: 'selected key names no target',
    targets: listedTargets,
    selectedKey: `${terminalPath}\nC:\\MT5\\MQL5.old`,
    expected: portableTarget,
  },
  { name: 'nothing selected yet', targets: listedTargets, selectedKey: undefined, expected: portableTarget },
];

test('installTargets pairs the installation with each of its data folders', () => {
  const targets = installTargets([
    {
      terminalPath,
      label: installLabel,
      configured: true,
      dataFolders: [
        { mql5Path: portablePath, layout: 'portable', expertAdvisorInstalled: true },
        { mql5Path: standardPath, layout: 'standard', expertAdvisorInstalled: false },
      ],
    },
  ]);

  expect(targets).toEqual([portableTarget, standardTarget]);
});

test('targetKey joins the terminal path and the MQL5 path with a line break', () => {
  expect(targetKey(portableTarget)).toBe('C:\\MT5\\terminal64.exe\nC:\\MT5\\MQL5');
});

test('installationFolder keeps the folder that holds the executable', () => {
  for (const folderCase of folderCases) {
    expect(installationFolder(folderCase.terminalPath), folderCase.name).toBe(folderCase.expected);
  }
});

test('chooseTarget keeps the selected target and falls back to the first one listed', () => {
  for (const chooseCase of chooseCases) {
    expect(chooseTarget(chooseCase.targets, chooseCase.selectedKey), chooseCase.name).toBe(chooseCase.expected);
  }
});
