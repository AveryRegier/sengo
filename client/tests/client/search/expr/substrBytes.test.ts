import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';
describe('$substrBytes query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('substrbytes'); });
  afterEach(async () => { await f.client.close(); });
  it('returns substring by UTF-8 byte offset', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $substrBytes: ['$name', 0, 4] } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $substrBytes: ['$name', 5, 6] }, 'Aurora'] } }).toArray();
    expect(projected).toEqual([{ result: 'Cafe' }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
