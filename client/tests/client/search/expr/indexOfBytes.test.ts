import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';
describe('$indexOfBytes query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('index-bytes'); });
  afterEach(async () => { await f.client.close(); });
  it('returns UTF-8 byte position and -1 for no match', async () => {
    const found = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, position: { $indexOfBytes: ['$description', 'one'] }, missing: { $indexOfBytes: ['$description', 'absent'] } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $indexOfBytes: ['$description', 'one'] }, 5] } }).toArray();
    expect(found).toEqual([{ position: 5, missing: -1 }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
