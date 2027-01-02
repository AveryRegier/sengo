import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';
describe('$toObject query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('to-object'); });
  afterEach(async () => { await f.client.close(); });
  it('parses valid JSON object strings', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $toObject: '$objectText' } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $getField: { field: 'count', input: { $toObject: '$objectText' } } }, 2] } }).toArray();
    expect(projected).toEqual([{ result: { name: 'Aurora', count: 2 } }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
