import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';
describe('$substr query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('substr'); });
  afterEach(async () => { await f.client.close(); });
  it('returns substring by byte offset in projection and $expr', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $substr: ['$name', 0, 4] } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $substr: ['$name', 5, 6] }, 'Aurora'] } }).toArray();
    expect(projected).toEqual([{ result: 'Cafe' }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it('returns the remainder for negative length and empty string for null', async () => {
    const found = await f.collection.find({
      $expr: { $and: [
        { $eq: [{ $substr: ['kitten', 2, -1] }, 'tten'] },
        { $eq: [{ $substr: [null, 0, 2] }, ''] },
      ] },
    }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it('rejects a negative starting byte', async () => {
    const operation = f.collection.find({ $expr: { $substr: ['kitten', -1, 2] } }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 50752, message: expect.stringContaining('non-negative') });
  });
});
