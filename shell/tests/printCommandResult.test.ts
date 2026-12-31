import { afterEach, describe, expect, it, vi } from 'vitest';
import { printCommandResult } from '../src/commands/printCommandResult.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve;
  });
  return { promise, resolve };
}

describe('printCommandResult', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('prints cursor documents as next returns them without calling toArray', async () => {
    const first = deferred<{ _id: string } | null>();
    const second = deferred<{ _id: string } | null>();
    const third = deferred<{ _id: string } | null>();
    const next = vi.fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise);
    const close = vi.fn().mockResolvedValue(undefined);
    const toArray = vi.fn().mockRejectedValue(new Error('toArray should not be called'));
    const cursor = { next, close, toArray };
    const output = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const printing = printCommandResult(cursor);
    await vi.waitFor(() => expect(next).toHaveBeenCalledTimes(1));
    expect(output).not.toHaveBeenCalled();

    first.resolve({ _id: 'a' });
    await vi.waitFor(() => {
      expect(output).toHaveBeenCalledWith(JSON.stringify({ _id: 'a' }, null, 2));
      expect(next).toHaveBeenCalledTimes(2);
    });

    second.resolve({ _id: 'b' });
    await vi.waitFor(() => {
      expect(output).toHaveBeenCalledWith(JSON.stringify({ _id: 'b' }, null, 2));
      expect(next).toHaveBeenCalledTimes(3);
    });

    third.resolve(null);
    await printing;

    expect(toArray).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('closes the cursor when output fails', async () => {
    const next = vi.fn()
      .mockResolvedValueOnce({ _id: 'a' })
      .mockResolvedValue(null);
    const close = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(console, 'log').mockImplementation(() => {
      throw new Error('output closed');
    });

    await expect(printCommandResult({ next, close })).rejects.toThrow('output closed');

    expect(next).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
