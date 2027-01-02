import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Long } from 'bson';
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
      $expr: { $eq: [{ $toHashedIndexKey: '$name' }, { $literal: Long.fromString('6229254032731590272') }] },
    }).toArray();
    expect(projected).toEqual([{ result: Long.fromString('-8566878483124405133') }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it.each([null, '$missing'])('hashes %j to an exact 64-bit value', async input => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [{ $toHashedIndexKey: input }, { $literal: Long.fromString('2338878944348059895') }],
      },
    }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });
});
