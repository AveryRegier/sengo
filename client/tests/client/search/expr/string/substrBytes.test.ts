import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';
describe('$substrBytes query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('substrbytes'); });
  afterEach(async () => { await f.client.close(); });
  it('returns substring by UTF-8 byte offset', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $substrBytes: ['$name', 0, 4] } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $substrBytes: ['$name', 5, 6] }, 'Aurora'] } }).toArray();
    expect(projected).toEqual([{ result: 'Cafe' }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it('handles multibyte boundaries, missing input, and out-of-range indices', async () => {
    const found = await f.collection.find({
      $expr: { $and: [
        { $eq: [{ $substrBytes: ['café time', 3, 2] }, 'é'] },
        { $eq: [{ $substrBytes: ['café', 99, 2] }, ''] },
        { $eq: [{ $substrBytes: [null, 0, 2] }, ''] },
      ] },
    }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it.each([
    [[ 'café', 4, 1 ], 28656, 'UTF-8 continuation'],
    [[ 'café', 0, 4 ], 28657, 'middle of a UTF-8'],
  ] as const)('rejects offsets inside UTF-8 characters', async (args, code, message) => {
    const operation = f.collection.find({ $expr: { $substrBytes: args } }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code, message: expect.stringContaining(message) });
  });
});
