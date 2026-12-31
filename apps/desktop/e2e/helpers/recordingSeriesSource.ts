import type {
  IndicatorSeriesAnswer,
  IndicatorSeriesQuery,
  IndicatorSeriesSource,
} from '../../src/features/chart/engine/indicators/indicatorSeriesSource';

/**
 * The host double the series cases answer reads through: it records every query the app sends and keeps the
 * listener each key subscribed, so a case can answer a read itself.
 */
export abstract class RecordingSeriesSource implements IndicatorSeriesSource {
  readonly queries: IndicatorSeriesQuery[] = [];
  protected readonly listeners = new Map<string, (answer: IndicatorSeriesAnswer) => void>();

  request(query: IndicatorSeriesQuery): void {
    this.queries.push(query);
  }

  /** Keeps `listener` as the one `key` answers, and drops it again once its unsubscribe runs. */
  subscribe(key: string, listener: (answer: IndicatorSeriesAnswer) => void): () => void {
    this.listeners.set(key, listener);
    return () => this.listeners.delete(key);
  }
}
