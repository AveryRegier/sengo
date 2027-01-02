import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';
describe('$similarityDotProduct query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('dot-similarity'); });
  afterEach(async () => { await f.client.close(); });
  it('returns dot product for matching numeric arrays', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $similarityDotProduct: ['$vectorA', '$vectorB'] } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $similarityDotProduct: ['$vectorA', '$vectorB'] }, 4] } }).toArray();
    expect(projected).toEqual([{ result: 4 }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
