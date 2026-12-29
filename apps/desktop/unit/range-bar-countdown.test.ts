import { describe, expect, it } from 'vitest';
import { rangeLeftText } from '../src/features/chart/engine/barCountdown/barCountdownPrimitive';

/** The ticks of price an R40 and an R10 range bar span, as their MT5 codes read them. */
const FORTY_TICK_RANGE = 40;
const TEN_TICK_RANGE = 10;

/** EURUSD's tick size in price units; its five decimals are where a span's float noise shows. */
const EURUSD_TICK_SIZE = 0.00001;

/** A coarse tick size, so a span measured in it reads in whole numbers. */
const TENTH_TICK_SIZE = 0.1;

describe('rangeLeftText', () => {
  it('counts the ticks of price the newest bar still needs to span its range', () => {
    expect(rangeLeftText(FORTY_TICK_RANGE, 2.0, TENTH_TICK_SIZE)).toBe('20R');
  });

  it('asks for the whole range while the newest bar spans no price at all', () => {
    expect(rangeLeftText(FORTY_TICK_RANGE, 0, TENTH_TICK_SIZE)).toBe('40R');
  });

  it('reads a span of ten ticks that float noise leaves just under the tenth as whole', () => {
    expect(rangeLeftText(TEN_TICK_RANGE, 1.0851 - 1.085, EURUSD_TICK_SIZE)).toBe('0R');
  });

  it('rounds a five-decimal span of three ticks to the ticks it covers', () => {
    expect(rangeLeftText(TEN_TICK_RANGE, 1.08513 - 1.0851, EURUSD_TICK_SIZE)).toBe('7R');
  });

  it('asks for no more ticks once the newest bar spans past its range', () => {
    expect(rangeLeftText(FORTY_TICK_RANGE, 5.0, TENTH_TICK_SIZE)).toBe('0R');
  });

  it('draws no tag when the span or the tick size cannot measure it', () => {
    expect(rangeLeftText(FORTY_TICK_RANGE, undefined, TENTH_TICK_SIZE)).toBe('');
    expect(rangeLeftText(FORTY_TICK_RANGE, 2.0, undefined)).toBe('');
    expect(rangeLeftText(FORTY_TICK_RANGE, -0.2, TENTH_TICK_SIZE)).toBe('');
    expect(rangeLeftText(FORTY_TICK_RANGE, Number.NaN, TENTH_TICK_SIZE)).toBe('');
    expect(rangeLeftText(FORTY_TICK_RANGE, Number.POSITIVE_INFINITY, TENTH_TICK_SIZE)).toBe('');
    expect(rangeLeftText(FORTY_TICK_RANGE, 2.0, 0)).toBe('');
    expect(rangeLeftText(FORTY_TICK_RANGE, 2.0, -TENTH_TICK_SIZE)).toBe('');
    expect(rangeLeftText(FORTY_TICK_RANGE, 2.0, Number.NaN)).toBe('');
    expect(rangeLeftText(FORTY_TICK_RANGE, 2.0, Number.POSITIVE_INFINITY)).toBe('');
  });
});
