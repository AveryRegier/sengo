import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';
describe('$substr query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('substr'); });
  afterEach(async () => { await f.client.close(); });
  it('returns substring by code-point offset in projection and $expr', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $substr: ['$name', 0, 4] } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $substr: ['$name', 5, 6] }, 'Aurora'] } }).toArray();
    expect(projected).toEqual([{ result: 'Cafe' }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
