import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';
describe('$isNumber query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('is-number'); });
  afterEach(async () => { await f.client.close(); });
  it('distinguishes numeric and string values', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $isNumber: '$pieces' } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $isNumber: '$pieces' } }).toArray();
    expect(projected).toEqual([{ result: true }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it('returns false for strings, null, missing fields, and arrays', async () => {
    const found = await f.collection.find({ $expr: { $and: [
      { $eq: [{ $isNumber: '12' }, false] },
      { $eq: [{ $isNumber: null }, false] },
      { $eq: [{ $isNumber: '$missing' }, false] },
      { $eq: [{ $isNumber: { $literal: [1, 2] } }, false] },
    ] } }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });
});
