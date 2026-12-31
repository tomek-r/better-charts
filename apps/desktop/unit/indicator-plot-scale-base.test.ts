import { describe, expect, it } from 'vitest';
import type { AutoscaleInfo, AutoscaleInfoProvider, IChartApi } from 'lightweight-charts';
import { addPlotSeries, applyLevelsRange } from '../src/features/chart/engine/indicators/indicatorPlotSeries';
import type { IndicatorPlot } from '../src/features/chart/engine/indicators/indicatorFrame';
import type { IndicatorPlotSeries } from '../src/features/chart/engine/indicators/indicatorPlotStyles';

const LEVEL_MIN_PRICE = 30;
const LEVEL_MAX_PRICE = 70;
const LEVEL_PRICES: readonly number[] = [LEVEL_MIN_PRICE, LEVEL_MAX_PRICE];

const BASE_MIN_PRICE = 40;
const BASE_MAX_PRICE = 60;
const BASE_PRICE_RANGE = { minValue: BASE_MIN_PRICE, maxValue: BASE_MAX_PRICE };

const ZERO_PRICE_FLOOR = 0;

const LEVEL_WIDENED_RANGE = { minValue: LEVEL_MIN_PRICE, maxValue: LEVEL_MAX_PRICE };
const ZERO_FLOORED_LEVEL_RANGE = { minValue: ZERO_PRICE_FLOOR, maxValue: LEVEL_MAX_PRICE };

const PLOT_DEFINITION: IndicatorPlot = {
  title: 'Plot',
  style: 'line',
  color: '#2962ff',
  lineWidth: 1,
};

type PriceRangeBounds = { minValue: number; maxValue: number };

interface FakeSeriesOptions {
  autoscaleInfoProvider?: AutoscaleInfoProvider | null;
}

interface FakePlotSeries {
  options: () => FakeSeriesOptions;
  applyOptions: (changes: FakeSeriesOptions) => void;
  attachPrimitive: () => void;
}

interface PlotSeriesHarness {
  series: IndicatorPlotSeries;
  readInstalledProvider: () => AutoscaleInfoProvider | null | undefined;
}

const floorBaseMinValue: AutoscaleInfoProvider = (baseImplementation) => {
  const baseInfo = baseImplementation();
  const baseRange = baseInfo === null ? null : baseInfo.priceRange;
  if (baseRange === null) {
    return baseInfo;
  }
  return { ...baseInfo, priceRange: { minValue: ZERO_PRICE_FLOOR, maxValue: baseRange.maxValue } };
};

const readBaseAutoscaleInfo = (): AutoscaleInfo => ({ priceRange: BASE_PRICE_RANGE });

const createFakeSeries = (provider: AutoscaleInfoProvider | null | undefined): FakePlotSeries => {
  const seriesOptions: FakeSeriesOptions = {};
  if (provider !== undefined) {
    seriesOptions.autoscaleInfoProvider = provider;
  }
  return {
    options: () => seriesOptions,
    applyOptions: (changes) => {
      Object.assign(seriesOptions, changes);
    },
    attachPrimitive: () => undefined,
  };
};

const createPlotSeriesHarness = (provider: AutoscaleInfoProvider | null | undefined): PlotSeriesHarness => {
  const fakeSeries = createFakeSeries(provider);
  const fakeChart = { addSeries: () => fakeSeries };
  const series = addPlotSeries(fakeChart as unknown as IChartApi, PLOT_DEFINITION, undefined, null, false);
  return { series, readInstalledProvider: () => fakeSeries.options().autoscaleInfoProvider };
};

const applyLevelsAndReadPriceRange = (harness: PlotSeriesHarness): PriceRangeBounds | null => {
  applyLevelsRange(harness.series, LEVEL_PRICES);
  const installedProvider = harness.readInstalledProvider();
  if (installedProvider === null || installedProvider === undefined) {
    throw new Error('applyLevelsRange must install an autoscale provider');
  }
  const autoscaleInfo = installedProvider(readBaseAutoscaleInfo);
  return autoscaleInfo === null ? null : autoscaleInfo.priceRange;
};

describe('indicator plot level range autoscale provider', () => {
  it('widens the range coming from the provider recorded at series creation', () => {
    const harness = createPlotSeriesHarness(floorBaseMinValue);

    expect(applyLevelsAndReadPriceRange(harness)).toEqual(ZERO_FLOORED_LEVEL_RANGE);
  });

  it('widens the base implementation range when the series provider is null', () => {
    const harness = createPlotSeriesHarness(null);

    expect(applyLevelsAndReadPriceRange(harness)).toEqual(LEVEL_WIDENED_RANGE);
  });

  it('widens the base implementation range when the series recorded no provider', () => {
    const harness = createPlotSeriesHarness(undefined);

    expect(applyLevelsAndReadPriceRange(harness)).toEqual(LEVEL_WIDENED_RANGE);
  });
});
