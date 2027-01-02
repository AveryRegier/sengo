import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';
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

  it.each([
    [[[1, 0], [1, 0]], 1], [[[1, 0], [-1, 0]], -1],
    [[[1, 0], [0, 1]], 0], [[[0, 0], [1, 0]], 0],
    [{ vectors: [[1, 0], [-1, 0]], score: true }, 0],
    [{ vectors: [[1, 0], [0, 1]], score: true }, 0.5],
    [[null, [1, 2]], null], [['$missing', [1, 2]], null],
  ])('evaluates vectors %j', async (input, expected) => {
    const found = await f.collection.find({ $expr: { $eq: [{ $similarityCosine: input }, expected] } }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it.each([
    [[[1, 2], [1]], 10413202, 'must be the same size'],
    [[[1, 'x'], [1, 2]], 10413203, 'must be numeric or boolean'],
    [['x', [1, 2]], 10413200, 'must be arrays or binData vectors'],
    [[[1, 2]], 10413209, 'requires exactly two vectors'],
    [{ vectors: [[1], [1]], score: 'yes' }, 10413206, 'score must be a boolean'],
  ])('rejects invalid vectors %j', async (input, code, message) => {
    const operation = f.collection.find({ $expr: { $similarityCosine: input } }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code, message: expect.stringContaining(message) });
  });
});
