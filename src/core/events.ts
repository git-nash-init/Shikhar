type Handler<T> = (payload: T) => void;

/** Small typed publish/subscribe bus. Handlers run synchronously in subscription order. */
export class EventBus<M> {
  private handlers = new Map<keyof M, Set<Handler<never>>>();

  /** Subscribes and returns an unsubscribe function. */
  on<K extends keyof M>(type: K, handler: Handler<M[K]>): () => void {
    let set = this.handlers.get(type);
    if (!set) {
      set = new Set();
      this.handlers.set(type, set);
    }
    set.add(handler as Handler<never>);
    return () => this.off(type, handler);
  }

  off<K extends keyof M>(type: K, handler: Handler<M[K]>): void {
    this.handlers.get(type)?.delete(handler as Handler<never>);
  }

  emit<K extends keyof M>(type: K, payload: M[K]): void {
    const set = this.handlers.get(type);
    if (!set) return;
    for (const handler of [...set]) {
      try {
        (handler as Handler<M[K]>)(payload);
      } catch (error) {
        console.error(`[events] handler for "${String(type)}" threw`, error);
      }
    }
  }
}
