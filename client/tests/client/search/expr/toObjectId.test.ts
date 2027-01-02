import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';
describe('$toObjectId query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('to-object-id'); });
  afterEach(async () => { await f.client.close(); });
  it('converts 24-character hexadecimal strings', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $toString: { $toObjectId: '$objectIdText' } } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $toString: { $toObjectId: '$objectIdText' } }, '64b8f12a8a3f123456789abc'] } }).toArray();
    expect(projected).toEqual([{ result: '64b8f12a8a3f123456789abc' }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
