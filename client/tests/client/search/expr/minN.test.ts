import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';

describe('$minN query expression', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('min-n-expression'); });
  afterEach(async () => { await fixture.client.close(); });

  it('returns smallest n values in projection and $expr', async () => {
    const projected = await fixture.collection.find({ _id: 'r1' }, {
      projection: { _id: 0, result: { $minN: { input: '$scores', n: 2 } } },
    }).toArray();
    const filtered = await fixture.collection.find({
      $expr: { $eq: [{ $minN: { input: '$scores', n: 2 } }, [61, 72]] },
    }).toArray();
    expect(projected).toEqual([{ result: [61, 72] }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
