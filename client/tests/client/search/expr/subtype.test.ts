import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';
describe('$subtype query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('subtype-expression'); });
  afterEach(async () => { await f.client.close(); });
  it('returns BinData subtype in projection and $expr', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $subtype: '$binary' } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $subtype: '$binary' }, 0] } }).toArray();
    expect(projected).toEqual([{ result: 0 }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
