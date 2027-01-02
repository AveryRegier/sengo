import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';
describe('$tsSecond query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('ts-second'); });
  afterEach(async () => { await f.client.close(); });
  it('gets timestamp seconds and null for missing timestamps', async () => {
    const found = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $tsSecond: '$stamp' } } }).toArray();
    const missing = await f.collection.find({ _id: 'r2' }, { projection: { _id: 0, result: { $tsSecond: '$stamp' } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $tsSecond: '$stamp' }, 1700000000] } }).toArray();
    expect(found).toEqual([{ result: 1700000000 }]);
    expect(missing).toEqual([{ result: null }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
