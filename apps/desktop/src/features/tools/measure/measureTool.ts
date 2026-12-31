import { PRICE_PANE, type DrawingPaneId } from '../../chart/engine/drawings/drawingPaneStore';
import type { ChartDrawingAnchor } from '../../chart/engine/drawings/toolDrawings';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import { settingStyleKey } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawTarget, ChartPointerUpOutcome, ChartToolHost } from '../../chart/engine/tools/toolContract';
import { contrastTextColor } from '../../../shared/theme/contrastText';
import { withOpacityPercent } from '../../../shared/theme/hexColor';
import { palette } from '../../../shared/theme/palette';
import { fractionalSlotOf, magnetAnchorFromPointer, slotToTimeMs, type GeometricAnchor } from '../geometry/anchorPoint';
import type { FillDrawStyle, LineDrawStyle } from '../geometry/lineSettingsSchemas';
import { paintsPlotOf } from '../geometry/paintsPlotOf';
import type { GeometricDrawingContext } from '../geometry/pointDrawingTool';
import type { CornerAnchors } from '../geometry/twoCornerGesture';
import { TwoCornerTool } from '../geometry/twoCornerTool';
import { paintRange } from '../measurers/rangePluginFactory';
import {
  showBarsRange,
  showDateTimeRange,
  showPercentRange,
  showPriceRange,
  showTicksRange,
  showVolume,
} from '../measurers/rangeMeasures';
import { RANGE_BACKGROUND_STYLE_ID, RANGE_LINE_STYLE_ID } from '../measurers/rangeSettings';

/**
 * The tool behind Measure: a temporary measurement between two corners. Two clicks place one and so does a
 * press dragged and released; from the first corner on the measurement follows the pointer to its second.
 * Both corners sit on bars, their prices snapped by the drawing magnet, and the measurement reads the prices
 * and the dates of the area they span. Once the second corner is placed the measurement is fixed: nothing is
 * being drawn any more, the measurement stays painted, and the chart returns to the pointer. A fixed one goes
 * on a press on the pane, a cancel, a reset, and the bars of another timeframe than it was measured on.
 */

/** The opacity a measurement's box is filled at, in percent: faint enough to read the bars through it. */
const MEASURE_FILL_OPACITY_PERCENT = 20;

/** The width a measurement's arrows are drawn at, in pane CSS px. */
const MEASURE_ARROW_WIDTH_PX = 1;

/** The style row of the card behind a measurement's measures, which the range settings own and read. */
const LABEL_BACKGROUND_STYLE_ID = 'labelBackground';

/** The style row of the outline a both-axis range may draw around its box, which a measurement keeps off. */
const BORDER_STYLE_ID = 'border';

/** The width the Border row of a range is drawn at, in pane CSS px. */
const MEASURE_BORDER_WIDTH_PX = 1;

/** The input row a range reads the colour of its measures in. */
const LABEL_COLOR_INPUT_ID = 'labelColor';

/** The input row a range reads the size of its measures at. */
const LABEL_FONT_SIZE_INPUT_ID = 'labelFontSize';

/** The size a range writes its measures at by default, in pane CSS px. */
const MEASURE_LABEL_FONT_SIZE_PX = 12;

/** The timeframe a measurement was taken on, which the bars it reads must still be drawn at. */
type BarTimeframe = ChartToolHost['barSeries']['timeframe'];

/** One measurement on the pane: its two corners, in the order they were placed, and the pane they sit on. */
interface MeasuredArea {
  readonly anchors: CornerAnchors;
  readonly pane: DrawingPaneId;
}

/** A measurement fixed on the chart after its second corner, with the timeframe it was measured on. */
interface HeldMeasurement extends MeasuredArea {
  readonly timeframe: BarTimeframe;
}

export class MeasureTool extends TwoCornerTool {
  /** The fixed measurement, painted until a press, a cancel, a reset or another timeframe drops it. */
  private held: HeldMeasurement | null = null;

  constructor(host: ChartToolHost) {
    super(host, measureAnchorFromPointer);
  }

  /** The fixed measurement stays painted while no gesture runs. */
  holdsResult(): boolean {
    return this.held !== null;
  }

  /** A press anywhere on the chart takes the fixed measurement with it, so the press starts it afresh. */
  pressStarting(): void {
    this.dropHeld();
  }

  /** A release fixes the corners it frames; a cancel mid-press drops the measurement being drawn. */
  pointerUp(outcome: ChartPointerUpOutcome): boolean {
    if (outcome === 'cancelled') {
      return this.gesture.cancel();
    }
    return this.endPress();
  }

  /** Drops the measurement being drawn and the fixed one with it: Escape leaves none of it behind. */
  cancelGesture(): void {
    this.clear();
  }

  /** The bars changed: a measurement taken on another timeframe no longer reads those bars. */
  barsChanged(): void {
    if (this.held !== null && this.held.timeframe !== this.host.barSeries.timeframe) {
      this.dropHeld();
    }
  }

  /** The instrument, session or connection went away: no measurement outlives it. */
  reset(): void {
    this.clear();
  }

  draw(target: ChartDrawTarget): void {
    const area = this.paintedArea();
    if (area === null || !paintsPlotOf(target, area.pane)) {
      return;
    }
    paintRange(target, measureContext(this.host, area), 'both');
  }

  /** The area this pass paints: the fixed measurement, or the corners the gesture holds while drawing. */
  private paintedArea(): MeasuredArea | null {
    if (this.held !== null) {
      return this.held;
    }
    const anchors = this.gesture.anchors();
    return anchors === null ? null : { anchors, pane: this.gesture.paneId };
  }

  /** What a release leaves: a framed area is fixed, a lone corner keeps waiting, an ignored press is refused. */
  private endPress(): boolean {
    const answer = this.gesture.release();
    if (answer === 'framed') {
      this.fixMeasurement();
    }
    return answer !== 'ignored';
  }

  /** Moves the framed corners into the fixed measurement and hands the chart back to the pointer. */
  private fixMeasurement(): void {
    const anchors = this.gesture.anchors();
    if (anchors === null) {
      return;
    }
    this.held = { anchors, pane: this.gesture.paneId, timeframe: this.host.barSeries.timeframe };
    this.gesture.drop();
    this.host.returnToPointer?.();
  }

  /** Forgets the fixed measurement, repainting the pane it painted on. */
  private dropHeld(): void {
    if (this.held === null) {
      return;
    }
    this.held = null;
    this.host.requestRepaint();
  }

  /** Drops the measurement being drawn and the fixed one, repainting the pane they painted on. */
  private clear(): void {
    this.gesture.drop();
    this.dropHeld();
  }
}

/**
 * The corner anchor a measurement hands its gesture: the magnet's anchor, its time on the nearest bar
 * slot, so a corner pressed between two bars still measures whole bars. The nearest slot may lie past the
 * last loaded bar; the bar grid still places it.
 */
function measureAnchorFromPointer(
  host: ChartToolHost,
  x: number,
  y: number,
  kind: ChartDrawingAnchor,
): GeometricAnchor | null {
  const anchor = magnetAnchorFromPointer(host, x, y, kind, 'loadedBars');
  if (anchor === null || !('timeMs' in anchor)) {
    return anchor;
  }
  const nearestSlot = Math.round(fractionalSlotOf(host.barSeries, anchor.timeMs));
  const timeMs = slotToTimeMs(host.barSeries, nearestSlot);
  if (!Number.isFinite(timeMs)) {
    return anchor;
  }
  return 'price' in anchor ? { ...anchor, timeMs } : { timeMs };
}

/** The paint context one measurement hands the range painter: its corners, its pane's look and its measures. */
function measureContext(host: ChartToolHost, area: MeasuredArea): GeometricDrawingContext {
  return {
    host,
    drawingId: null,
    anchors: [area.anchors.from, area.anchors.to],
    settings: measureSettingsOf(area),
    selected: false,
    hovered: false,
    isPreview: false,
  };
}

/**
 * The settings one measurement paints its range with: the arrows, the box and the card in the colour its
 * corners read in, the range's own border off, its label at the range's defaults, and every measure its
 * pane can show. Every row is a flat key, as the range's readers read it.
 */
function measureSettingsOf(area: MeasuredArea): SettingValues {
  const color = measureColorOf(area.anchors);
  return {
    ...lineStyleSettings(RANGE_LINE_STYLE_ID, measureLineStyle(color)),
    ...fillStyleSettings(
      RANGE_BACKGROUND_STYLE_ID,
      measureFillStyle(withOpacityPercent(color, MEASURE_FILL_OPACITY_PERCENT)),
    ),
    ...fillStyleSettings(LABEL_BACKGROUND_STYLE_ID, measureFillStyle(color)),
    ...lineStyleSettings(BORDER_STYLE_ID, measureBorderStyle()),
    ...measureLabelSettings(color),
    ...measureSwitchesOf(area.pane),
  };
}

/** The colour a measurement reads in: the selection colour while its second price is at or above its first. */
function measureColorOf(anchors: CornerAnchors): string {
  return anchors.to.price >= anchors.from.price ? palette.selection : palette.sell;
}

/** The arrows of a measurement: one solid pane pixel wide, in the colour it reads in. */
function measureLineStyle(color: string): LineDrawStyle {
  return { visible: true, color, width: MEASURE_ARROW_WIDTH_PX, style: 'solid' };
}

/** A visible fill of a measurement: its box faint enough to read the bars through, its card solid. */
function measureFillStyle(color: string): FillDrawStyle {
  return { visible: true, color };
}

/** The Border row of a measurement: off, in the range's own outline colour and width. */
function measureBorderStyle(): LineDrawStyle {
  return { ...measureLineStyle(palette.selection), visible: false, width: MEASURE_BORDER_WIDTH_PX };
}

/** The label rows a range reads its card's text through: the ink readable on the card's fill, at the range's size. */
function measureLabelSettings(color: string): SettingValues {
  return {
    [LABEL_COLOR_INPUT_ID]: contrastTextColor(color),
    [LABEL_FONT_SIZE_INPUT_ID]: MEASURE_LABEL_FONT_SIZE_PX,
  };
}

/** The flat keys a line style row reads: whether it paints, its colour, its width and its dash. */
function lineStyleSettings(id: string, style: LineDrawStyle): SettingValues {
  return {
    ...fillStyleSettings(id, style),
    [settingStyleKey(id, 'width')]: style.width,
    [settingStyleKey(id, 'style')]: style.style,
  };
}

/** The flat keys a fill style row reads: whether it paints and the colour it paints in. */
function fillStyleSettings(id: string, style: FillDrawStyle): SettingValues {
  return {
    [settingStyleKey(id, 'visible')]: style.visible,
    [settingStyleKey(id, 'color')]: style.color,
  };
}

/** Every measure a measurement lists, but for the ticks and the volume an indicator's own pane cannot read. */
function measureSwitchesOf(pane: DrawingPaneId): SettingValues {
  const onPricePane = pane === PRICE_PANE;
  return {
    [showPriceRange]: true,
    [showPercentRange]: true,
    [showTicksRange]: onPricePane,
    [showBarsRange]: true,
    [showDateTimeRange]: true,
    [showVolume]: onPricePane,
  };
}
