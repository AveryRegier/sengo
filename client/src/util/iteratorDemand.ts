export type IteratorDemandEvent = {
  accepted: number;
  skipped: number;
  remaining: number;
};

export interface Skippable<T> {
  get(): T;
  accept(): Promise<void>;
  skip(): void;
}

type DemandListener = (event: IteratorDemandEvent) => void;

export class IteratorDemand<T> {
  private accepted = 0;
  private skipped = 0;
  private readonly listeners = new Set<DemandListener>();
  private cancellation?: Promise<void>;

  constructor(
    private readonly source: CancellableAsyncIterable<unknown>,
    private readonly limit?: number,
  ) {
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 0)) {
      throw new TypeError('Iterator demand limit must be a non-negative integer');
    }
  }

  public get enabled(): boolean {
    return this.limit !== undefined;
  }

  public get remaining(): number | undefined {
    return this.limit === undefined
      ? undefined
      : Math.max(0, this.limit - this.accepted);
  }

  public subscribe(listener: DemandListener): () => void {
    if (!this.enabled) return () => undefined;
    this.listeners.add(listener);
    listener(this.event());
    return () => this.listeners.delete(listener);
  }

  public item(value: T): T | Skippable<T> {
    if (!this.enabled) return value;
    let settled = false;
    return {
      get: () => value,
      accept: async () => {
        if (settled) return;
        settled = true;
        this.accepted++;
        await this.publish();
      },
      skip: () => {
        if (settled) return;
        settled = true;
        this.skipped++;
        void this.publish();
      },
    };
  }

  private async publish(): Promise<void> {
    const remaining = this.remaining;
    if (remaining === undefined) return;
    const event = this.event();
    for (const listener of [...this.listeners]) listener(event);
    if (remaining === 0) {
      this.cancellation ??= this.source.cancel('iterator demand exhausted');
      await this.cancellation;
    }
  }

  private event(): IteratorDemandEvent {
    return {
      accepted: this.accepted,
      skipped: this.skipped,
      remaining: this.remaining ?? 0,
    };
  }
}
import type { CancellableAsyncIterable } from './cancellableIterator';

