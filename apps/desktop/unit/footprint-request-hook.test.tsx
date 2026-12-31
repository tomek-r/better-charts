// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import type { VolumeFootprintAppearance } from '../src/features/chart/engine/barStyle/barStyleAppearance';
import { useFootprintRequest } from '../src/features/footprint/useFootprintRequest';
import type { ChartFootprintRequest } from '../src/shared/bridge/types';

afterEach(cleanup);

/** The row sizes and percents the style ships, which the request is built from. */
const DEFAULT_ATR_LENGTH = 14;
const DEFAULT_VALUE_AREA_PERCENT = 70;
const DEFAULT_IMBALANCE_PERCENT = 300;
/** Other values of each host-read field, so every change asks the host for different footprints. */
const LONGER_ATR_LENGTH = 20;
const MANUAL_TICKS_PER_ROW = 8;
const WIDER_VALUE_AREA_PERCENT = 80;
const WIDER_IMBALANCE_PERCENT = 500;
/** The colour the style draws its sell cells in, which the host never reads. */
const SELL_COLOR = '#ff99a0';
const OTHER_SELL_COLOR = '#5cc4b4';

/** The fields of the appearance the request the host reads is built from: the row size and the two percents. */
interface HostFields {
  readonly rowSize: ChartFootprintRequest['rowSize'];
  readonly valueAreaPercent: number;
  readonly imbalancePercent: number;
}

const DEFAULT_HOST_FIELDS: HostFields = {
  rowSize: { kind: 'auto', atrLength: DEFAULT_ATR_LENGTH },
  valueAreaPercent: DEFAULT_VALUE_AREA_PERCENT,
  imbalancePercent: DEFAULT_IMBALANCE_PERCENT,
};

/** The request the host is asked for while the appearance holds the style's own settings. */
const DEFAULT_REQUEST: ChartFootprintRequest = {
  rowSize: DEFAULT_HOST_FIELDS.rowSize,
  vaPercent: DEFAULT_VALUE_AREA_PERCENT,
  imbalancePercent: DEFAULT_IMBALANCE_PERCENT,
};

/**
 * A footprint appearance holding `fields` over the style's defaults. The colour stands for every field the host
 * never reads, which a colour edit or a theme switch rewrites along with the rest of the appearance.
 */
function footprintAppearance(fields: Partial<HostFields> & { readonly sellColor?: string }): VolumeFootprintAppearance {
  return { ...DEFAULT_HOST_FIELDS, sellColor: SELL_COLOR, ...fields } as unknown as VolumeFootprintAppearance;
}

interface AppearanceProps {
  readonly shown: VolumeFootprintAppearance | null;
}

/** Renders the request hook over the style's default appearance, which the test swaps through `rerender`. */
function renderFootprintRequest() {
  const initialProps: AppearanceProps = { shown: footprintAppearance({}) };
  return renderHook(({ shown }: AppearanceProps) => useFootprintRequest(shown), { initialProps });
}

test('an appearance that differs only in a colour keeps the very same request', () => {
  const hook = renderFootprintRequest();
  const asked = hook.result.current;
  expect(asked).toEqual(DEFAULT_REQUEST);

  hook.rerender({ shown: footprintAppearance({ sellColor: OTHER_SELL_COLOR }) });

  expect(hook.result.current).toBe(asked);
});

/** One host-read field changed, with the request the host must then be asked for. */
interface ChangedField {
  readonly changed: string;
  readonly appearance: Partial<HostFields>;
  readonly request: ChartFootprintRequest;
}

const CHANGED_FIELDS: readonly ChangedField[] = [
  {
    changed: 'the auto row length',
    appearance: { rowSize: { kind: 'auto', atrLength: LONGER_ATR_LENGTH } },
    request: { ...DEFAULT_REQUEST, rowSize: { kind: 'auto', atrLength: LONGER_ATR_LENGTH } },
  },
  {
    changed: 'the manual row width',
    appearance: { rowSize: { kind: 'manual', ticksPerRow: MANUAL_TICKS_PER_ROW } },
    request: { ...DEFAULT_REQUEST, rowSize: { kind: 'manual', ticksPerRow: MANUAL_TICKS_PER_ROW } },
  },
  {
    // The number is the one the auto row size carried, so only the kind asks for other rows.
    changed: 'the kind of row size',
    appearance: { rowSize: { kind: 'manual', ticksPerRow: DEFAULT_ATR_LENGTH } },
    request: { ...DEFAULT_REQUEST, rowSize: { kind: 'manual', ticksPerRow: DEFAULT_ATR_LENGTH } },
  },
  {
    changed: 'the value area',
    appearance: { valueAreaPercent: WIDER_VALUE_AREA_PERCENT },
    request: { ...DEFAULT_REQUEST, vaPercent: WIDER_VALUE_AREA_PERCENT },
  },
  {
    changed: 'the imbalance',
    appearance: { imbalancePercent: WIDER_IMBALANCE_PERCENT },
    request: { ...DEFAULT_REQUEST, imbalancePercent: WIDER_IMBALANCE_PERCENT },
  },
];

for (const change of CHANGED_FIELDS) {
  test(`changing ${change.changed} asks the host for the new value in another request`, () => {
    const hook = renderFootprintRequest();
    const before = hook.result.current;

    hook.rerender({ shown: footprintAppearance(change.appearance) });

    const asked = hook.result.current;
    expect(asked).toEqual(change.request);
    expect(asked).not.toBe(before);
    // The renders that follow hold the very object the change handed out, however often the appearance is rebuilt.
    hook.rerender({ shown: footprintAppearance(change.appearance) });
    expect(hook.result.current).toBe(asked);
  });
}

test('no appearance asks for no request, and the next appearance asks again', () => {
  const hook = renderFootprintRequest();

  hook.rerender({ shown: null });
  expect(hook.result.current).toBeNull();
  hook.rerender({ shown: null });
  expect(hook.result.current).toBeNull();

  hook.rerender({ shown: footprintAppearance({}) });
  expect(hook.result.current).toEqual(DEFAULT_REQUEST);
});
