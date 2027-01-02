import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';
describe('$tsIncrement query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('ts-increment'); });
  afterEach(async () => { await f.client.close(); });
  it('gets increment ordinal and null for missing timestamps', async () => {
    const found = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $tsIncrement: '$stamp' } } }).toArray();
    const missing = await f.collection.find({ _id: 'r2' }, { projection: { _id: 0, result: { $tsIncrement: '$stamp' } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $tsIncrement: '$stamp' }, 7] } }).toArray();
    expect(found).toEqual([{ result: 7 }]);
    expect(missing).toEqual([{ result: null }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
