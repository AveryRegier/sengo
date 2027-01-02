import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';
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

  it.each([
    [[[0, 0], [3, 4]], 5],
    [{ vectors: [[0, 0], [3, 4]], score: true }, 1 / 6],
    [[[1, 2], [1, 2]], 0],
    [[null, [1, 2]], null], [['$missing', [1, 2]], null],
  ])('evaluates vectors %j', async (input, expected) => {
    const found = await f.collection.find({ $expr: { $eq: [{ $similarityEuclidean: input }, expected] } }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it.each([
    [[[1, 2], [1]], 10413202, 'must be the same size'],
    [[[1, 'x'], [1, 2]], 10413203, 'must be numeric or boolean'],
    [['x', [1, 2]], 10413200, 'must be arrays or binData vectors'],
    [[[1, 2]], 10413209, 'requires exactly two vectors'],
    [{ vectors: [[1], [1]], score: 'yes' }, 10413206, 'score must be a boolean'],
  ])('rejects invalid vectors %j', async (input, code, message) => {
    const operation = f.collection.find({ $expr: { $similarityEuclidean: input } }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code, message: expect.stringContaining(message) });
  });
});
