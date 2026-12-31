export interface CancellableAsyncIterable<T> extends AsyncIterable<T> {
  cancel(reason?: unknown): Promise<void>;
  bufferedCount?(): number;
  documentsLoaded?(): number | undefined;
  candidatePlanMetadata?(): unknown;
}

type TrackedUpstream = {
  iterator: AsyncIterator<unknown>;
  bufferedCount?: () => number;
  documentsLoaded?: () => number | undefined;
  candidatePlanMetadata?: () => unknown;
  cancel(reason: unknown): Promise<void>;
};

export class CancellableIteratorError extends Error {
  constructor(
    message: string,
    public readonly cause: unknown,
    public readonly cleanupError?: unknown,
  ) {
    super(message);
    this.name = 'CancellableIteratorError';
  }
}

export abstract class CancellableIterator<T>
  implements AsyncIterableIterator<T>, CancellableAsyncIterable<T> {
  private state: 'active' | 'closing' | 'closed' = 'active';
  private completion?: Promise<void>;
  private nextSequence: Promise<void> = Promise.resolve();
  private readonly upstreams: TrackedUpstream[] = [];

  public constructor(upstreams: AsyncIterable<unknown>[] = []) {
    for (const upstream of upstreams) {
      const iterator = upstream[Symbol.asyncIterator]();
      const cancellable = upstream as Partial<CancellableAsyncIterable<unknown>>;
      this.upstreams.push({
        iterator,
        bufferedCount: cancellable.bufferedCount?.bind(cancellable),
        documentsLoaded: cancellable.documentsLoaded?.bind(cancellable),
        candidatePlanMetadata:
          cancellable.candidatePlanMetadata?.bind(cancellable),
        cancel: async reason => {
          if (typeof cancellable.cancel === 'function') {
            await cancellable.cancel(reason);
          } else {
            await iterator.return?.();
          }
        },
      });
    }
  }

  public [Symbol.asyncIterator](): AsyncIterableIterator<T> {
    return this;
  }

  public bufferedCount(): number {
    return this.upstreams.reduce(
      (count, upstream) => count + (upstream.bufferedCount?.() ?? 0),
      0,
    );
  }

  public documentsLoaded(): number | undefined {
    const counts = this.upstreams.flatMap(upstream => {
      const count = upstream.documentsLoaded?.();
      return typeof count === 'number' ? [count] : [];
    });
    return counts.length > 0
      ? counts.reduce((total, count) => total + count, 0)
      : undefined;
  }

  public candidatePlanMetadata(): unknown {
    for (const upstream of this.upstreams) {
      const metadata = upstream.candidatePlanMetadata?.();
      if (metadata !== undefined) return metadata;
    }
    return undefined;
  }

  public next(...args: [] | [unknown]): Promise<IteratorResult<T>> {
    const result = this.nextSequence.then(() => this.nextOnce());
    this.nextSequence = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  public async return(value?: unknown): Promise<IteratorResult<T>> {
    await this.cancel();
    return { done: true, value };
  }

  public async throw(error: unknown): Promise<IteratorResult<T>> {
    await this.cancel(error);
    throw error;
  }

  public cancel(reason?: unknown): Promise<void> {
    if (!this.completion) {
      this.state = 'closing';
      this.completion = this.dispose(reason).then(
        () => {
          this.state = 'closed';
        },
        error => {
          this.state = 'closed';
          throw error;
        },
      );
    }
    return this.completion;
  }

  protected abstract readNext(): Promise<IteratorResult<T>>;

  protected upstream<TSource>(index = 0): AsyncIterator<TSource> {
    const tracked = this.upstreams[index];
    if (!tracked) throw new Error(`Missing upstream iterator at index ${index}`);
    return tracked.iterator as AsyncIterator<TSource>;
  }

  protected async onCancel(_reason: unknown): Promise<void> {
    return;
  }

  private async nextOnce(): Promise<IteratorResult<T>> {
    if (this.state !== 'active') return { done: true, value: undefined };

    try {
      const result = await this.readNext();
      if (this.state !== 'active') return { done: true, value: undefined };
      if (result.done) await this.cancel();
      return result;
    } catch (error) {
      if (this.completion) {
        await this.completion;
        return { done: true, value: undefined };
      }
      try {
        await this.cancel(error);
      } catch (cleanupError) {
        throw new CancellableIteratorError(
          'Iterator production and cleanup both failed',
          error,
          cleanupError,
        );
      }
      throw error;
    }
  }

  private async dispose(reason: unknown): Promise<void> {
    const errors: unknown[] = [];
    try {
      await this.onCancel(reason);
    } catch (error) {
      errors.push(error);
    }

    for (const tracked of [...this.upstreams].reverse()) {
      try {
        await tracked.cancel(reason);
      } catch (error) {
        errors.push(error);
      }
    }

    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) {
      throw new CancellableIteratorError(
        `Iterator cleanup failed at ${errors.length} stages`,
        errors[0],
        errors,
      );
    }
  }
}

class CancellableIterableIterator<T> extends CancellableIterator<T> {
  private readonly source: Iterator<T>;

  constructor(source: Iterable<T>) {
    super();
    this.source = source[Symbol.iterator]();
  }

  protected async readNext(): Promise<IteratorResult<T>> {
    return this.source.next();
  }

  protected async onCancel(): Promise<void> {
    this.source.return?.();
  }
}

export function toCancellableIterable<T>(
  source: Iterable<T>,
): CancellableAsyncIterable<T> {
  return new CancellableIterableIterator(source);
}

class CancellableAsyncIterableIterator<T> extends CancellableIterator<T> {
  private readonly source: AsyncIterator<T>;

  constructor(source: AsyncIterable<T>) {
    super([source]);
    this.source = this.upstream<T>();
  }

  protected async readNext(): Promise<IteratorResult<T>> {
    return this.source.next();
  }
}

export function toCancellableAsyncIterable<T>(
  source: AsyncIterable<T>,
): CancellableAsyncIterable<T> {
  return new CancellableAsyncIterableIterator(source);
}
