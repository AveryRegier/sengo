import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';

describe('$bottomN query expression', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('bottom-n-expression'); });
  afterEach(async () => { await fixture.client.close(); });

  it('returns the bottom n array values in projection and $expr', async () => {
    const projected = await fixture.collection.find({ _id: 'r1' }, {
      projection: { _id: 0, result: { $bottomN: { input: '$scores', n: 2, sortBy: 1 } } },
    }).toArray();
    const filtered = await fixture.collection.find({
      $expr: { $eq: [{ $bottomN: { input: '$scores', n: 2, sortBy: 1 } }, [91, 95]] },
    }).toArray();

    expect(projected).toEqual([{ result: [91, 95] }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it('returns all values when n exceeds array length', async () => {
    const found = await fixture.collection.find({ _id: 'r2' }, {
      projection: { _id: 0, result: { $bottomN: { input: '$scores', n: 9, sortBy: 1 } } },
    }).toArray();
    expect(found).toEqual([{ result: [40, 50] }]);
  });

  it('respects descending sort, retains duplicates, and handles empty or zero-length selections', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $and: [
          { $eq: [{ $bottomN: { input: '$scores', sortBy: -1, n: 2 } }, [72, 61]] },
          { $eq: [{ $bottomN: { input: [3, null, 3, 1], sortBy: 1, n: 3 } }, [1, 3, 3]] },
          { $eq: [{ $bottomN: { input: [], sortBy: 1, n: 2 } }, []] },
          { $eq: [{ $bottomN: { input: '$scores', sortBy: 1, n: 0 } }, []] },
        ],
      },
    }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1']);
  });
});
