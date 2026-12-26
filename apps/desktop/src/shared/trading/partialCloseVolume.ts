// Pure partial-close volume rules. They mirror the Rust domain module exactly
// and use exact decimal arithmetic (BigInt units of the finest decimal place):
// volumes are never converted to floating point.

import { formatVolume, volumeWithUnit } from '../format';

/** Volumes of one position, as decimal strings. `min`/`step` come from the broker symbol. */
export interface PartialCloseLimits {
  volume: string;
  min: string;
  step: string;
}

/** Structural subset of a position the rules need (kept free of bridge types). */
export interface PartialCloseSource {
  volume: string;
  volumeMin?: string | null;
  volumeStep?: string | null;
}

export const PARTIAL_CLOSE_PERCENTS = [25, 50, 75] as const;

export type PartialVolumeIssue = 'unreadable' | 'below-min' | 'above-position' | 'off-step' | 'remainder-below-min';

export type PartialVolumeCheck =
  { ok: true; volume: string; closesAll: boolean } | { ok: false; issue: PartialVolumeIssue };

interface ParsedDecimal {
  units: bigint;
  /** Fraction digits after stripping trailing zeros. */
  places: number;
}

interface ScaledLimits {
  /** Fraction digits the integer units are expressed in (may exceed `displayPlaces` for a long typed value). */
  scale: number;
  /** Fraction digits the exact arithmetic keeps: the finest of volume, min and step, ignoring the EA's trailing zero padding. */
  displayPlaces: number;
  volume: bigint;
  min: bigint;
  step: bigint;
}

const DECIMAL = /^\d+(?:\.\d*)?$/;

function parseDecimal(text: string): ParsedDecimal | undefined {
  const normalized = text.trim().replace(',', '.');
  if (!DECIMAL.test(normalized)) {
    return undefined;
  }
  const [whole, fraction = ''] = normalized.split('.');
  const trimmed = fraction.replace(/0+$/, '');
  return { units: BigInt(whole + trimmed), places: trimmed.length };
}

function unitsAt(decimal: ParsedDecimal, scale: number): bigint {
  return decimal.units * 10n ** BigInt(scale - decimal.places);
}

function ascending(first: bigint, second: bigint): [smaller: bigint, larger: bigint] {
  const pair: [bigint, bigint] = [first, second];
  return pair.sort((left, right) => Number(left - right));
}

function formatUnits(units: bigint, scale: number): string {
  if (scale === 0) {
    return units.toString();
  }
  const digits = units.toString().padStart(scale + 1, '0');
  return `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

/** Renders units with the shared display rule; callers pass step multiples, so the dropped digits are zeros. */
function formatDisplay(units: bigint, scaled: ScaledLimits): string {
  return formatVolume(formatUnits(units / 10n ** BigInt(scaled.scale - scaled.displayPlaces), scaled.displayPlaces));
}

function scaleLimits(limits: PartialCloseLimits, minimumScale = 0): ScaledLimits | undefined {
  const volume = parseDecimal(limits.volume);
  const min = parseDecimal(limits.min);
  const step = parseDecimal(limits.step);
  if (!volume || !min || !step || min.units === 0n || step.units === 0n) {
    return undefined;
  }
  const displayPlaces = Math.max(volume.places, min.places, step.places);
  const scale = Math.max(displayPlaces, minimumScale);
  return { scale, displayPlaces, volume: unitsAt(volume, scale), min: unitsAt(min, scale), step: unitsAt(step, scale) };
}

function readVolume(limits: PartialCloseLimits, text: string): { units: bigint; scaled: ScaledLimits } | undefined {
  const requested = parseDecimal(text);
  if (!requested) {
    return undefined;
  }
  const scaled = scaleLimits(limits, requested.places);
  return scaled && { units: unitsAt(requested, scaled.scale), scaled };
}

/** Splittable: at least two minimum lots, so one valid part and a valid remainder exist. */
function isSplittable(scaled: ScaledLimits): boolean {
  return scaled.volume >= scaled.min * 2n && scaled.volume % scaled.step === 0n;
}

/**
 * Limits for a position, or undefined when partial close must not be offered:
 * capability off, broker min/step unknown, or the position cannot be split.
 */
export function partialCloseLimits(position: PartialCloseSource, capability: boolean): PartialCloseLimits | undefined {
  if (!capability || !position.volumeMin || !position.volumeStep) {
    return undefined;
  }
  const limits = { volume: position.volume, min: position.volumeMin, step: position.volumeStep };
  const scaled = scaleLimits(limits);
  return scaled && isSplittable(scaled) ? limits : undefined;
}

/** Popover title shared by every surface that opens the custom-volume form, e.g. `Close part of EURUSD BUY`. */
export function partialCloseTitle(position: { symbol: string; side: string }): string {
  return `Close part of ${position.symbol} ${position.side.toUpperCase()}`;
}

export function checkPartialVolume(limits: PartialCloseLimits, text: string): PartialVolumeCheck {
  const read = readVolume(limits, text);
  if (!read) {
    return { ok: false, issue: 'unreadable' };
  }
  const { units: value, scaled } = read;
  if (value < scaled.min) {
    return { ok: false, issue: 'below-min' };
  }
  if (value > scaled.volume) {
    return { ok: false, issue: 'above-position' };
  }
  if (value % scaled.step !== 0n) {
    return { ok: false, issue: 'off-step' };
  }
  const remainder = scaled.volume - value;
  if (remainder !== 0n && remainder < scaled.min) {
    return { ok: false, issue: 'remainder-below-min' };
  }
  return { ok: true, volume: formatDisplay(value, scaled), closesAll: remainder === 0n };
}

/** `percent` of the position rounded down to the lot step; undefined when that is not a valid partial volume. */
export function presetVolume(limits: PartialCloseLimits, percent: number): string | undefined {
  const scaled = scaleLimits(limits);
  if (!scaled) {
    return undefined;
  }
  const raw = (scaled.volume * BigInt(percent)) / 100n;
  const rounded = raw - (raw % scaled.step);
  const text = formatDisplay(rounded, scaled);
  const check = checkPartialVolume(limits, text);
  return check.ok && !check.closesAll ? check.volume : undefined;
}

/** Snaps typed text down to the lot step; text that is not a number is returned unchanged. */
export function snapVolumeText(limits: PartialCloseLimits, text: string): string {
  const read = readVolume(limits, text);
  if (!read) {
    return text;
  }
  const { units, scaled } = read;
  return formatDisplay(units - (units % scaled.step), scaled);
}

/** One lot step up or down from the typed value, kept inside [min, position volume]. */
export function stepVolumeText(limits: PartialCloseLimits, text: string, direction: 1 | -1): string {
  const scaled = scaleLimits(limits);
  if (!scaled) {
    return text;
  }
  const requested = parseDecimal(text);
  const current = requested && requested.places <= scaled.scale ? unitsAt(requested, scaled.scale) : scaled.min;
  const floor = current - (current % scaled.step);
  const stepDown = current > floor ? floor : floor - scaled.step;
  const next = direction === 1 ? floor + scaled.step : stepDown;
  const [, atLeastMin] = ascending(next, scaled.min);
  const [withinPosition] = ascending(atLeastMin, scaled.volume);
  return formatDisplay(withinPosition, scaled);
}

/** Volume that stays open after closing `closed` (a value already accepted by checkPartialVolume). */
export function remainingVolume(limits: PartialCloseLimits, closed: string): string {
  const read = readVolume(limits, closed);
  if (!read) {
    return limits.volume;
  }
  return formatDisplay(read.scaled.volume - read.units, read.scaled);
}

/** Slider positions are whole lot steps (volume / step), so they stay exact as JS numbers. */
export interface VolumeSliderScale {
  /** Smallest selectable position: the minimum volume rounded up to a whole step. */
  min: number;
  /** Position of the full volume ("All"). */
  max: number;
}

/**
 * A remainder shorter than the minimum is invalid, so positions strictly between `lastPartial` and `max` are a gap.
 * Beyond the gap only whole-position closes remain, hence it is the highest partial position.
 */
function sliderBounds(scaled: ScaledLimits) {
  const min = (scaled.min + scaled.step - 1n) / scaled.step;
  const max = scaled.volume / scaled.step;
  const [, lastPartial] = ascending(max - min, min);
  return { min, max, lastPartial };
}

export function volumeSliderScale(limits: PartialCloseLimits): VolumeSliderScale | undefined {
  const scaled = scaleLimits(limits);
  if (!scaled) {
    return undefined;
  }
  const { min, max } = sliderBounds(scaled);
  return { min: Number(min), max: Number(max) };
}

/** Slider position of a valid volume text; undefined when the text is not a step multiple inside the range. */
export function volumeSliderPosition(limits: PartialCloseLimits, text: string): number | undefined {
  const check = checkPartialVolume(limits, text);
  const read = check.ok ? readVolume(limits, check.volume) : undefined;
  return read && Number(read.units / read.scaled.step);
}

/** Exact volume text for a slider position (the position is clamped and snapped to a valid one first). */
export function sliderPositionVolume(limits: PartialCloseLimits, position: number): string {
  const scaled = scaleLimits(limits);
  if (!scaled) {
    return limits.volume;
  }
  const snapped = snapSliderPosition(limits, position);
  return formatDisplay(BigInt(snapped) * scaled.step, scaled);
}

/** Nearest valid position: clamped to the range, and a position in the invalid-remainder gap moves to its nearer edge. */
export function snapSliderPosition(limits: PartialCloseLimits, position: number): number {
  const scaled = scaleLimits(limits);
  if (!scaled || !Number.isFinite(position)) {
    return position;
  }
  const { min, max, lastPartial } = sliderBounds(scaled);
  const rounded = BigInt(Math.round(position));
  const [, atLeastMin] = ascending(rounded, min);
  if (atLeastMin <= lastPartial) {
    return Number(atLeastMin);
  }
  // A tie keeps the partial close: it is the more conservative outcome.
  return Number(atLeastMin - lastPartial <= max - atLeastMin ? lastPartial : max);
}

/**
 * Snap after a slider move. Single-step moves (keyboard) continue in their direction across the gap, otherwise
 * nearest-edge snapping would pull the thumb back and the arrow key could never leave the last partial position.
 */
export function snapSliderMove(limits: PartialCloseLimits, from: number, to: number): number {
  const snapped = snapSliderPosition(limits, to);
  const scaled = scaleLimits(limits);
  const move = to - from;
  if (!scaled || Math.abs(move) !== 1) {
    return snapped;
  }
  const { max, lastPartial } = sliderBounds(scaled);
  const inGap = BigInt(to) > lastPartial && BigInt(to) < max;
  if (!inGap) {
    return snapped;
  }
  return Number(move === 1 ? max : lastPartial);
}

export function fullVolume(limits: PartialCloseLimits): string {
  const scaled = scaleLimits(limits);
  return scaled ? formatDisplay(scaled.volume, scaled) : limits.volume;
}

/** Inline error copy; step mismatches stay silent because typed values snap to the step on blur. */
export function partialVolumeMessage(issue: PartialVolumeIssue, limits: PartialCloseLimits): string | undefined {
  switch (issue) {
    case 'unreadable':
    case 'below-min':
      return `Enter at least ${volumeWithUnit(limits.min)}.`;
    case 'above-position':
      return `The position is only ${volumeWithUnit(limits.volume)}.`;
    case 'remainder-below-min':
      return `The amount left would be below the ${volumeWithUnit(limits.min)} minimum. Close all instead.`;
  }
}
