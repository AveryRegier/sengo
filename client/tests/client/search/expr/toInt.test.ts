import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';
describe('$toInt query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('to-int'); });
  afterEach(async () => { await f.client.close(); });
  it('converts decimal values to integers', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $toInt: '$decimal' } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $toInt: '$decimal' }, 2] } }).toArray();
    expect(projected).toEqual([{ result: 2 }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
