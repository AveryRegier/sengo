import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';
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

  it.each([
    [[[1, 2, 3], [1, 0, 1]], 4],
    [{ vectors: [[1, 2, 3], [1, 0, 1]], score: true }, 2.5],
    [[[], []], 0], [[[true, false], [2, 3]], 2],
    [[null, [1, 2]], null], [['$missing', [1, 2]], null],
  ])('evaluates vectors %j', async (input, expected) => {
    const found = await f.collection.find({ $expr: { $eq: [{ $similarityDotProduct: input }, expected] } }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it.each([
    [[[1, 2], [1]], 10413202, 'must be the same size'],
    [[[1, 'x'], [1, 2]], 10413203, 'must be numeric or boolean'],
    [['x', [1, 2]], 10413200, 'must be arrays or binData vectors'],
    [[[1, 2]], 10413209, 'requires exactly two vectors'],
    [{ vectors: [[1], [1]], score: 'yes' }, 10413206, 'score must be a boolean'],
  ])('rejects invalid vectors %j', async (input, code, message) => {
    const operation = f.collection.find({ $expr: { $similarityDotProduct: input } }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code, message: expect.stringContaining(message) });
  });
});
