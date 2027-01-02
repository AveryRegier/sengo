import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';
describe('$similarityCosine query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('cosine-similarity'); });
  afterEach(async () => { await f.client.close(); });
  it('returns cosine similarity for matching numeric arrays', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $similarityCosine: ['$vectorA', '$vectorB'] } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $gte: [{ $similarityCosine: ['$vectorA', '$vectorB'] }, 0.75] } }).toArray();
    expect(projected[0]?.result).toBeCloseTo(0.7559289460184544, 12);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
