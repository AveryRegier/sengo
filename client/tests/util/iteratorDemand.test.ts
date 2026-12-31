import { describe, expect, it, vi } from 'vitest';
import { IteratorDemand } from '../../src/util/iteratorDemand';

function source() {
  const cancel = vi.fn(async () => undefined);
  return { cancel, [Symbol.asyncIterator]: () => ({
    next: async () => ({ done: true as const, value: undefined }),
  }) };
}

describe('IteratorDemand', () => {
  it('does not subscribe or signal for unlimited iteration', () => {
    const demand = new IteratorDemand(source());
    const listener = vi.fn();
    const unsubscribe = demand.subscribe(listener);
    const item = demand.item('value');

    expect(demand.enabled).toBe(false);
    expect(demand.remaining).toBeUndefined();
    expect(item).toBe('value');
    unsubscribe();
    expect(listener).not.toHaveBeenCalled();
  });

  it('reports remaining demand after skip and accept decisions', () => {
    const demand = new IteratorDemand<string>(source(), 2);
    const events: number[] = [];
    demand.subscribe(event => events.push(event.remaining));
    const first = demand.item('first');
    const second = demand.item('second');
    const third = demand.item('third');

    if (typeof first !== 'string') {
      expect(first.get()).toBe('first');
      first.skip();
    }
    if (typeof second !== 'string') void second.accept();
    if (typeof third !== 'string') void third.accept();

    expect(events).toEqual([2, 2, 1, 0]);
    expect(demand.remaining).toBe(0);
  });

  it('settles each demand item only once', () => {
    const demand = new IteratorDemand<string>(source(), 1);
    const listener = vi.fn();
    demand.subscribe(listener);
    const item = demand.item('value');

    if (typeof item !== 'string') {
      void item.accept();
      void item.accept();
      item.skip();
    }

    expect(listener).toHaveBeenCalledTimes(2);
    expect(demand.remaining).toBe(0);
  });

  it('allows demand listeners to unsubscribe', () => {
    const demand = new IteratorDemand<string>(source(), 1);
    const listener = vi.fn();
    const unsubscribe = demand.subscribe(listener);
    unsubscribe();
    const item = demand.item('value');

    if (typeof item !== 'string') void item.accept();

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('validates finite non-negative limits', () => {
    expect(() => new IteratorDemand(source(), -1)).toThrow(/non-negative integer/);
    expect(() => new IteratorDemand(source(), 1.5)).toThrow(/non-negative integer/);
  });

  it('cancels the source exactly once when demand is exhausted', async () => {
    const target = source();
    const demand = new IteratorDemand<string>(target, 1);
    const item = demand.item('value');

    if (typeof item !== 'string') {
      await item.accept();
      await item.accept();
    }

    expect(target.cancel).toHaveBeenCalledTimes(1);
    expect(target.cancel).toHaveBeenCalledWith('iterator demand exhausted');
  });
});
