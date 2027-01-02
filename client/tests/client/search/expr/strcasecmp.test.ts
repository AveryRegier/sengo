import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';
describe('$strcasecmp query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('strcasecmp'); });
  afterEach(async () => { await f.client.close(); });
  it('returns -1, 0, or 1 without case sensitivity', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $strcasecmp: ['$name', 'cafe aurora'] } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $strcasecmp: ['$name', 'CAFE AURORA'] }, 0] } }).toArray();
    expect(projected).toEqual([{ result: 0 }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
