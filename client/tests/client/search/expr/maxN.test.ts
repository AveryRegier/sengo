import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';

describe('$maxN query expression', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('max-n-expression'); });
  afterEach(async () => { await fixture.client.close(); });

  it('returns largest n values in projection and $expr', async () => {
    const projected = await fixture.collection.find({ _id: 'r1' }, {
      projection: { _id: 0, result: { $maxN: { input: '$scores', n: 2 } } },
    }).toArray();
    const filtered = await fixture.collection.find({
      $expr: { $eq: [{ $maxN: { input: '$scores', n: 2 } }, [95, 91]] },
    }).toArray();
    expect(projected).toEqual([{ result: [95, 91] }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
