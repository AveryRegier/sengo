import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';
describe('$toDouble query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('to-double'); });
  afterEach(async () => { await f.client.close(); });
  it('converts numeric values to doubles', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $toDouble: '$pieces' } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $toDouble: '$pieces' }, 12] } }).toArray();
    expect(projected).toEqual([{ result: 12 }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
