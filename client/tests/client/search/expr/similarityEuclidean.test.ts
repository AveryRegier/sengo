import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';
describe('$similarityEuclidean query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('euclidean-similarity'); });
  afterEach(async () => { await f.client.close(); });
  it('returns Euclidean similarity for matching numeric arrays', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $similarityEuclidean: ['$vectorA', '$vectorB'] } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $similarityEuclidean: ['$vectorA', '$vectorB'] }, Math.sqrt(8)] } }).toArray();
    expect(projected[0]?.result).toBeCloseTo(2.8284271247461903, 12);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
