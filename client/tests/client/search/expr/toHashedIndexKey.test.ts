import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';

describe('$toHashedIndexKey query expression', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('hashed-index-expression'); });
  afterEach(async () => { await fixture.client.close(); });
  it('returns hashed index key in projection and $expr', async () => {
    const projected = await fixture.collection.find({ _id: 'r1' }, {
      projection: { _id: 0, result: { $toHashedIndexKey: 'Serving Bowl' } },
    }).toArray();
    const filtered = await fixture.collection.find({
      $expr: { $eq: [{ $toHashedIndexKey: '$name' }, 6229254032731591000] },
    }).toArray();
    expect(projected).toEqual([{ result: -8566878483124405000 }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
