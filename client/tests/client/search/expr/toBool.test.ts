import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';
describe('$toBool query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('to-bool'); });
  afterEach(async () => { await f.client.close(); });
  it('converts values to booleans', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $toBool: '$pieces' } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $toBool: '$pieces' }, true] } }).toArray();
    expect(projected).toEqual([{ result: true }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });
});
