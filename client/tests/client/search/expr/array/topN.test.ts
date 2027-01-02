import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';

describe('$topN query expression', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('top-n-expression'); });
  afterEach(async () => { await fixture.client.close(); });

  it('returns the top n array values in projection and $expr', async () => {
    const projected = await fixture.collection.find({ _id: 'r1' }, {
      projection: { _id: 0, result: { $topN: { input: '$scores', n: 2, sortBy: 1 } } },
    }).toArray();
    const filtered = await fixture.collection.find({
      $expr: { $eq: [{ $topN: { input: '$scores', n: 2, sortBy: 1 } }, [61, 72]] },
    }).toArray();

    expect(projected).toEqual([{ result: [61, 72] }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it('returns all values when n exceeds array length', async () => {
    const found = await fixture.collection.find({ _id: 'r2' }, {
      projection: { _id: 0, result: { $topN: { input: '$scores', n: 9, sortBy: 1 } } },
    }).toArray();
    expect(found).toEqual([{ result: [40, 50] }]);
  });

  it('respects descending sort, retains nulls, and handles empty or zero-length selections', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $and: [
          { $eq: [{ $topN: { input: '$scores', sortBy: -1, n: 2 } }, [95, 91]] },
          { $eq: [{ $topN: { input: [3, null, 3, 1], sortBy: 1, n: 3 } }, [null, 1, 3]] },
          { $eq: [{ $topN: { input: [], sortBy: 1, n: 2 } }, []] },
          { $eq: [{ $topN: { input: '$scores', sortBy: 1, n: 0 } }, []] },
        ],
      },
    }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1']);
  });
});
