import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';
describe('$strLenBytes query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('strlenbytes'); });
  afterEach(async () => { await f.client.close(); });
  it('counts UTF-8 bytes in projection and $expr', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $strLenBytes: '$description' } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $strLenBytes: '$description' }, 13] } }).toArray();
    expect(projected).toEqual([{ result: 13 }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it('counts multibyte and empty strings', async () => {
    const found = await f.collection.find({
      $expr: { $and: [
        { $eq: [{ $strLenBytes: 'é😀x' }, 7] },
        { $eq: [{ $strLenBytes: '' }, 0] },
      ] },
    }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it.each([null, 4])('rejects non-string input %s', async input => {
    const operation = f.collection.find({ $expr: { $strLenBytes: input } }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 34473, message: expect.stringContaining('requires a string') });
  });
});
