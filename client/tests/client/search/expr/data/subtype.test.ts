import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';
describe('$subtype query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('subtype-expression'); });
  afterEach(async () => { await f.client.close(); });
  it('returns BinData subtype in projection and $expr', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $subtype: '$binary' } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $subtype: '$binary' }, 0] } }).toArray();
    expect(projected).toEqual([{ result: 0 }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it('returns null for null and missing input', async () => {
    const found = await f.collection.find({ $expr: { $and: [
      { $eq: [{ $subtype: null }, null] },
      { $eq: [{ $subtype: '$missing' }, null] },
    ] } }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it('rejects values without a subtype', async () => {
    const operation = f.collection.find({ $expr: { $subtype: 'text' } }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 10389300, message: expect.stringContaining('does not have a subtype') });
  });
});
