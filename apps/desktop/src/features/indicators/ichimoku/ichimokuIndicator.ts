import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type {
  IndicatorFill,
  IndicatorFillEdge,
  IndicatorFrame,
  IndicatorPlot,
} from '../../chart/engine/indicators/indicatorFrame';
import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import { backgroundFill } from '../backgroundFill';
import { BarByBarIndicator } from '../barByBarIndicator';
import { ClosedValueWindow } from '../closedValueWindow';
import { lengthInput } from '../indicatorInputs';
import { linePlotSetting, numberSetting } from '../indicatorSettingValues';
import { ClosedExtremaWindow } from '../rollingExtrema';

/** The stored ids of the inputs naming the three periods the cloud spans and how far its spans are displaced. */
export const CONVERSION_INPUT = 'conversionPeriods';
export const BASE_INPUT = 'basePeriods';
export const LAGGING_SPAN2_INPUT = 'laggingSpan2Periods';
export const DISPLACEMENT_INPUT = 'displacement';

export const DEFAULT_CONVERSION_PERIODS = 9;
export const DEFAULT_BASE_PERIODS = 26;
export const DEFAULT_LAGGING_SPAN2_PERIODS = 52;
export const DEFAULT_DISPLACEMENT = 26;

/** The stored ids of the cloud's four lines and of the fill between its two leading spans. */
export const CONVERSION_STYLE = 'conversionLine';
export const BASE_STYLE = 'baseLine';
export const SPAN_A_STYLE = 'leadingSpanA';
export const SPAN_B_STYLE = 'leadingSpanB';
export const BACKGROUND_STYLE = 'background';

export const CONVERSION_COLOR = '#2962FF';
export const BASE_COLOR = '#B71C1C';
export const SPAN_A_COLOR = '#A5D6A7';
export const SPAN_B_COLOR = '#EF9A9A';
export const BACKGROUND_COLOR = '#A5D6A726';

const PLOT_WIDTH = 1;
const SPAN_A_PLOT_INDEX = 2;
const SPAN_B_PLOT_INDEX = 3;

/** One line of the cloud: the style row it draws with, the title the legend shows and its colour. */
export interface CloudLine {
  readonly id: string;
  readonly title: string;
  readonly color: string;
}

/** The cloud's four lines in plot order: the leading spans last, so their fill sits inside them. */
export const CLOUD_LINES: readonly CloudLine[] = [
  { id: CONVERSION_STYLE, title: 'Conversion Line', color: CONVERSION_COLOR },
  { id: BASE_STYLE, title: 'Base Line', color: BASE_COLOR },
  { id: SPAN_A_STYLE, title: 'Leading Span A', color: SPAN_A_COLOR },
  { id: SPAN_B_STYLE, title: 'Leading Span B', color: SPAN_B_COLOR },
];

/** The four inputs the cloud asks for: the three periods it spans and how far its leading spans are displaced. */
export function ichimokuInputs(): readonly SettingInputDefinition[] {
  return [
    lengthInput(DEFAULT_CONVERSION_PERIODS, { id: CONVERSION_INPUT, title: 'Conversion Line Periods' }),
    lengthInput(DEFAULT_BASE_PERIODS, { id: BASE_INPUT, title: 'Base Line Periods' }),
    lengthInput(DEFAULT_LAGGING_SPAN2_PERIODS, { id: LAGGING_SPAN2_INPUT, title: 'Lagging Span 2 Periods' }),
    lengthInput(DEFAULT_DISPLACEMENT, { id: DISPLACEMENT_INPUT, title: 'Displacement' }),
  ];
}

/** The four lines one bar makes, the two leading spans still undisplaced. */
interface CloudLines {
  readonly conversion: number | null;
  readonly base: number | null;
  readonly spanA: number | null;
  readonly spanB: number | null;
}

/** The periods the cloud spans and how many bars it displaces its leading spans forward by. */
interface CloudPeriods {
  readonly conversion: number;
  readonly base: number;
  readonly laggingSpan2: number;
  readonly displacement: number;
}

function cloudPeriodsOf(settings: SettingValues): CloudPeriods {
  return {
    conversion: numberSetting(settings, CONVERSION_INPUT, DEFAULT_CONVERSION_PERIODS),
    base: numberSetting(settings, BASE_INPUT, DEFAULT_BASE_PERIODS),
    laggingSpan2: numberSetting(settings, LAGGING_SPAN2_INPUT, DEFAULT_LAGGING_SPAN2_PERIODS),
    displacement: numberSetting(settings, DISPLACEMENT_INPUT, DEFAULT_DISPLACEMENT),
  };
}

/** The highest high and the lowest low of a window, whose midpoint is one of the cloud's lines. */
class CloudSpan {
  private readonly highs = new ClosedExtremaWindow();
  private readonly lows = new ClosedExtremaWindow();

  /** Sets the bars the two extrema cover: the one being framed and the closed ones before it. */
  reset(periods: number): void {
    this.highs.reset(periods);
    this.lows.reset(periods);
  }

  /** The midpoint of the window's highest high and lowest low, or nothing while the window is still filling. */
  midpointWith(bar: RenderBar): number | null {
    const highest = this.highs.highestWith(bar.high);
    const lowest = this.lows.lowestWith(bar.low);
    return highest === null || lowest === null ? null : (highest + lowest) / 2;
  }

  /** Moves the extrema of a bar that closed into the window. */
  push(bar: RenderBar): void {
    this.highs.push(bar.high);
    this.lows.push(bar.low);
  }
}

/**
 * A leading span displaced forward over the closed bars: a bar plots the raw span of `shift` bars back.
 * Only raw spans that exist enter the buffer, so the displaced span stays empty until the raw one has
 * existed for `shift` bars — the bars whose raw span fell before the first one plot nothing.
 */
class DisplacedSpan {
  private readonly window = new ClosedValueWindow();
  private shift = 0;

  reset(shift: number): void {
    this.shift = shift;
    this.window.reset(shift);
  }

  /** The span the bar being framed plots: its own while undisplaced, else the one `shift` bars back. */
  valueAt(raw: number | null): number | null {
    if (this.shift === 0) {
      return raw;
    }
    if (!this.window.isFull()) {
      return null;
    }
    return this.window.values()[0];
  }

  /** Moves the span on to a bar that closed, holding its raw span once it has one. */
  commit(raw: number | null): void {
    if (raw !== null) {
      this.window.push(raw);
    }
  }
}

/** One line of the cloud, drawn in the colour and width the settings stored for its style. */
function cloudLine(settings: SettingValues, line: CloudLine): IndicatorPlot {
  return linePlotSetting(settings, line.id, { title: line.title, color: line.color, width: PLOT_WIDTH });
}

/** The four lines the cloud draws, each in the style the settings stored for it. */
function cloudPlots(settings: SettingValues): readonly IndicatorPlot[] {
  return CLOUD_LINES.map((line) => cloudLine(settings, line));
}

/** The fill between the two leading spans, unless the Background style switches it off. */
function cloudFill(settings: SettingValues): readonly IndicatorFill[] {
  const from: IndicatorFillEdge = { kind: 'plot', index: SPAN_A_PLOT_INDEX };
  const to: IndicatorFillEdge = { kind: 'plot', index: SPAN_B_PLOT_INDEX };
  return backgroundFill(settings, BACKGROUND_STYLE, BACKGROUND_COLOR, from, to);
}

/**
 * The Ichimoku cloud: the midpoints of the highest high and lowest low of the conversion, base and second
 * lagging spans, with the two leading spans the cloud fills between. The leading spans are displaced forward
 * over the bars that already closed rather than into future bars the chart has none of, so every bar draws
 * its own value and the cloud never leans on a bar the chart has not seen.
 */
export class IchimokuIndicator extends BarByBarIndicator {
  private readonly conversionSpan = new CloudSpan();
  private readonly baseSpan = new CloudSpan();
  private readonly spanBSpan = new CloudSpan();
  private readonly spanA = new DisplacedSpan();
  private readonly spanB = new DisplacedSpan();

  /** The bars its slowest span needs, plus the bars its leading spans are displaced forward by. */
  warmupBars(settings: SettingValues): number {
    const periods = cloudPeriodsOf(settings);
    return periods.laggingSpan2 + periods.displacement;
  }

  protected reset(settings: SettingValues): void {
    const periods = cloudPeriodsOf(settings);
    this.conversionSpan.reset(periods.conversion);
    this.baseSpan.reset(periods.base);
    this.spanBSpan.reset(periods.laggingSpan2);
    const shift = Math.max(0, periods.displacement - 1);
    this.spanA.reset(shift);
    this.spanB.reset(shift);
  }

  protected valuesAt(bar: RenderBar): readonly (number | null)[] {
    const lines = this.linesOf(bar);
    return [lines.conversion, lines.base, this.spanA.valueAt(lines.spanA), this.spanB.valueAt(lines.spanB)];
  }

  /** A closed bar's lines enter the spans, and its raw leading spans enter the displacement buffers. */
  protected commit(bar: RenderBar): void {
    const lines = this.linesOf(bar);
    this.spanA.commit(lines.spanA);
    this.spanB.commit(lines.spanB);
    this.conversionSpan.push(bar);
    this.baseSpan.push(bar);
    this.spanBSpan.push(bar);
  }

  /** The four lines one bar makes of the extrema of the closed bars before it. */
  private linesOf(bar: RenderBar): CloudLines {
    const conversion = this.conversionSpan.midpointWith(bar);
    const base = this.baseSpan.midpointWith(bar);
    const spanA = conversion === null || base === null ? null : (conversion + base) / 2;
    return { conversion, base, spanA, spanB: this.spanBSpan.midpointWith(bar) };
  }

  protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
    return { plots: cloudPlots(settings), fills: cloudFill(settings) };
  }
}
