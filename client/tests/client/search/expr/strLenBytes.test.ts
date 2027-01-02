import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';
describe('$strLenBytes query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('strlenbytes'); });
  afterEach(async () => { await f.client.close(); });
  it('counts UTF-8 bytes in projection and $expr', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $strLenBytes: '$description' } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $strLenBytes: '$description' }, 13] } }).toArray();
    expect(projected).toEqual([{ result: 13 }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
