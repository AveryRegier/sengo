import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';
describe('$type query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('type-expression'); });
  afterEach(async () => { await f.client.close(); });
  it('returns BSON type names in projection and $expr', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $type: '$name' } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $type: '$name' }, 'string'] } }).toArray();
    expect(projected).toEqual([{ result: 'string' }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it('distinguishes missing, null, array, and object values', async () => {
    const found = await f.collection.find({ $expr: { $and: [
      { $eq: [{ $type: '$missing' }, 'missing'] },
      { $eq: [{ $type: null }, 'null'] },
      { $eq: [{ $type: { $literal: [1, 2] } }, 'array'] },
      { $eq: [{ $type: { $literal: { x: 2 } } }, 'object'] },
    ] } }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });
});
