import { describe, expect, it } from 'vitest';
import { BoundedSort } from '../../src/util/sort';

describe('BoundedSort', () => {
  it('retains only the requested number of best documents', () => {
    const bounded = new BoundedSort<{ value: number }>({ value: 1 }, 3);

    for (const value of [8, 3, 7, 2, 9, 1, 6]) {
      bounded.add({ value });
      expect(bounded.size()).toBeLessThanOrEqual(3);
    }

    expect(bounded.toArray().map(document => document.value))
      .toEqual([1, 2, 3]);
  });

  it('preserves source order for equal sort keys', () => {
    const bounded = new BoundedSort<{ id: string, value: number }>(
      { value: 1 },
      3,
    );

    for (const id of ['first', 'second', 'third', 'fourth']) {
      bounded.add({ id, value: 1 });
    }

    expect(bounded.toArray().map(document => document.id))
      .toEqual(['first', 'second', 'third']);
  });

  it('supports descending multi-key sorting', () => {
    const bounded = new BoundedSort<{ group: number, value: number }>(
      { group: -1, value: 1 },
      2,
    );
    const values = [
      { group: 1, value: 1 },
      { group: 2, value: 3 },
      { group: 2, value: 2 },
      { group: 3, value: 4 },
    ];
    values.forEach(value => bounded.add(value));

    expect(bounded.toArray()).toEqual([
      { group: 3, value: 4 },
      { group: 2, value: 2 },
    ]);
  });
});
