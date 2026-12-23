/** The listeners of one event: adding one answers the function that removes it again. */
export class Listeners<Args extends unknown[]> {
  private readonly listeners = new Set<(...args: Args) => void>();

  add(listener: (...args: Args) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(...args: Args): void {
    // A listener may unsubscribe while it runs, so the loop runs over the listeners as they were.
    for (const listener of [...this.listeners]) {
      listener(...args);
    }
  }
}
