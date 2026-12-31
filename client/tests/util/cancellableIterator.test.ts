import { describe, expect, it, vi } from 'vitest';
import {
  CancellableIterator,
  CancellableIteratorError,
  toCancellableIterable,
} from '../../src/util/cancellableIterator';

class ArrayIterator<T> extends CancellableIterator<T> {
  private position = 0;

  constructor(
    private readonly values: T[],
    private readonly cancellation?: (reason: unknown) => Promise<void>,
  ) {
    super();
  }

  protected async readNext(): Promise<IteratorResult<T>> {
    if (this.position >= this.values.length) return { done: true, value: undefined };
    return { done: false, value: this.values[this.position++] };
  }

  protected async onCancel(reason: unknown): Promise<void> {
    await this.cancellation?.(reason);
  }
}

class UpstreamIterator<T> extends CancellableIterator<T> {
  private readonly source: AsyncIterator<T>;

  constructor(source: ArrayIterator<T>) {
    super([source]);
    this.source = this.upstream<T>();
  }

  protected async readNext(): Promise<IteratorResult<T>> {
    return this.source.next();
  }
}

describe('CancellableIterator', () => {
  it('forwards upstream buffered counts', async () => {
    const source = new ArrayIterator([1, 2]);
    (source as any).bufferedCount = () => 2;
    const iterator = new UpstreamIterator(source);

    expect(iterator.bufferedCount()).toBe(2);
  });

  it('iterates in order and cleans up once on natural exhaustion', async () => {
    const cancellation = vi.fn(async () => undefined);
    const iterator = new ArrayIterator([1, 2], cancellation);

    await expect(iterator.next()).resolves.toEqual({ done: false, value: 1 });
    await expect(iterator.next()).resolves.toEqual({ done: false, value: 2 });
    await expect(iterator.next()).resolves.toEqual({ done: true, value: undefined });
    await expect(iterator.next()).resolves.toEqual({ done: true, value: undefined });
    expect(cancellation).toHaveBeenCalledTimes(1);
  });

  it('serializes concurrent next calls', async () => {
    const iterator = new ArrayIterator([1, 2, 3]);

    await expect(Promise.all([
      iterator.next(),
      iterator.next(),
      iterator.next(),
      iterator.next(),
    ])).resolves.toEqual([
      { done: false, value: 1 },
      { done: false, value: 2 },
      { done: false, value: 3 },
      { done: true, value: undefined },
    ]);
  });

  it('makes explicit and repeated cancellation idempotent', async () => {
    const cancellation = vi.fn(async () => undefined);
    const iterator = new ArrayIterator([1], cancellation);

    await Promise.all([
      iterator.cancel('first'),
      iterator.cancel('second'),
      iterator.return(),
    ]);

    expect(cancellation).toHaveBeenCalledTimes(1);
    expect(cancellation).toHaveBeenCalledWith('first');
    await expect(iterator.next()).resolves.toEqual({ done: true, value: undefined });
  });

  it('allows cancellation before iteration starts', async () => {
    const cancellation = vi.fn(async () => undefined);
    const iterator = new ArrayIterator([1], cancellation);

    await iterator.cancel();

    expect(cancellation).toHaveBeenCalledTimes(1);
    await expect(iterator.next()).resolves.toEqual({ done: true, value: undefined });
  });

  it('adapts a synchronous iterable to cancellable async iteration', async () => {
    const closeSource = vi.fn((): IteratorResult<number> =>
      ({ done: true, value: undefined }));
    const source: Iterable<number> = {
      [Symbol.iterator]() {
        let position = 0;
        return {
          next() {
            return position < 2
              ? { done: false as const, value: ++position }
              : { done: true as const, value: undefined };
          },
          return: closeSource,
        };
      },
    };
    const iterator = toCancellableIterable(source);

    await expect(iterator[Symbol.asyncIterator]().next()).resolves.toEqual({
      done: false,
      value: 1,
    });
    await iterator.cancel();

    expect(closeSource).toHaveBeenCalledTimes(1);
  });

  it('cancels through for-await break', async () => {
    const cancellation = vi.fn(async () => undefined);
    const iterator = new ArrayIterator([1, 2, 3], cancellation);
    const values: number[] = [];

    for await (const value of iterator) {
      values.push(value);
      break;
    }

    expect(values).toEqual([1]);
    expect(cancellation).toHaveBeenCalledTimes(1);
  });

  it('discards a value that completes after cancellation', async () => {
    let release!: (value: IteratorResult<number>) => void;
    let startedReading!: () => void;
    const started = new Promise<void>(resolve => {
      startedReading = resolve;
    });
    class DeferredIterator extends CancellableIterator<number> {
      protected async readNext(): Promise<IteratorResult<number>> {
        startedReading();
        return new Promise(resolve => {
          release = resolve;
        });
      }
    }
    const iterator = new DeferredIterator();
    const next = iterator.next();
    await started;
    await Promise.resolve();
    await iterator.cancel();
    release({ done: false, value: 1 });

    await expect(next).resolves.toEqual({ done: true, value: undefined });
  });

  it('finishes an in-flight next as done when cancellation rejects the producer', async () => {
    let reject!: (error: unknown) => void;
    let startedReading!: () => void;
    const started = new Promise<void>(resolve => {
      startedReading = resolve;
    });
    class DeferredIterator extends CancellableIterator<never> {
      protected async readNext(): Promise<IteratorResult<never>> {
        startedReading();
        return new Promise((_resolve, rejectPromise) => {
          reject = rejectPromise;
        });
      }
    }
    const iterator = new DeferredIterator();
    const next = iterator.next();
    await started;
    const cancellation = iterator.cancel('limit');
    reject(new Error('aborted'));

    await cancellation;
    await expect(next).resolves.toEqual({ done: true, value: undefined });
  });

  it('propagates cancellation to upstream iterators', async () => {
    const cancellation = vi.fn(async () => undefined);
    const iterator = new UpstreamIterator(new ArrayIterator([1], cancellation));

    expect(await iterator.next()).toEqual({ done: false, value: 1 });
    await iterator.cancel('limit');

    expect(cancellation).toHaveBeenCalledWith('limit');
  });

  it('falls back to an upstream return method', async () => {
    const returnMethod = vi.fn(
      async (): Promise<IteratorReturnResult<undefined>> =>
        ({ done: true, value: undefined }),
    );
    class PlainSource<T> implements AsyncIterable<T> {
      [Symbol.asyncIterator](): AsyncIterator<T> {
        return {
          next: async () => ({ done: true, value: undefined }),
          return: returnMethod,
        };
      }
    }
    class Consumer extends CancellableIterator<never> {
      constructor() {
        super([new PlainSource<never>()]);
      }
      protected async readNext(): Promise<IteratorResult<never>> {
        return { done: true, value: undefined };
      }
    }

    const iterator = new Consumer();
    await iterator.cancel();

    expect(returnMethod).toHaveBeenCalledTimes(1);
  });

  it('cleans up after producer failure and preserves the producer error', async () => {
    const productionError = new Error('production failed');
    const cancellation = vi.fn(async () => undefined);
    class FailingIterator extends CancellableIterator<never> {
      protected async readNext(): Promise<IteratorResult<never>> {
        throw productionError;
      }
      protected async onCancel(): Promise<void> {
        await cancellation();
      }
    }

    const iterator = new FailingIterator();

    await expect(iterator.next()).rejects.toBe(productionError);
    expect(cancellation).toHaveBeenCalledTimes(1);
  });

  it('reports both producer and cleanup failures', async () => {
    const productionError = new Error('production failed');
    const cleanupError = new Error('cleanup failed');
    class FailingIterator extends CancellableIterator<never> {
      protected async readNext(): Promise<IteratorResult<never>> {
        throw productionError;
      }
      protected async onCancel(): Promise<void> {
        throw cleanupError;
      }
    }

    try {
      await new FailingIterator().next();
      expect.unreachable('expected iterator failure');
    } catch (error) {
      expect(error).toBeInstanceOf(CancellableIteratorError);
      expect(error).toMatchObject({
        cause: productionError,
        cleanupError,
      });
    }
  });

  it('cleans up on throw and rethrows the supplied error', async () => {
    const cancellation = vi.fn(async () => undefined);
    const iterator = new ArrayIterator([1], cancellation);
    const error = new Error('consumer failed');

    await expect(iterator.throw(error)).rejects.toBe(error);
    expect(cancellation).toHaveBeenCalledWith(error);
  });
});
